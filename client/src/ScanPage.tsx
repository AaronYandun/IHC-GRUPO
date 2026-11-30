import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, type ScanEvent, type ScanOutcome, type ScanResultKind } from "./api";
import { formatEventDate } from "./format";
import { loadPref, savePref, signal, type Tone } from "./feedback";
import { useErrorHandler } from "./hooks";
import { Icon } from "./Icon";
import { QrScanner, type CameraErrorKind } from "./QrScanner";

interface Props {
  onSessionExpired: () => void;
}

const EVENT_KEY = "qr.scan.eventId";
const SOUND_KEY = "qr.scan.sound";
const GROUP_KEY = "qr.scan.group";
// Tras cerrar un resultado se ignora el mismo QR un instante, por si sigue frente a la cámara
const SAME_CODE_COOLDOWN_MS = 2500;

/** Cómo se ve cada resultado. El color NUNCA va solo: siempre lleva icono y texto. */
const LOOK: Record<ScanResultKind | "ERROR", { tone: Tone; icon: string }> = {
  VALID: { tone: "ok", icon: "✔" },
  NO_PASSES: { tone: "bad", icon: "✖" },
  NOT_FOUND: { tone: "bad", icon: "✖" },
  INVALID: { tone: "bad", icon: "✖" },
  WRONG_EVENT: { tone: "bad", icon: "✖" },
  REVOKED: { tone: "bad", icon: "✖" },
  DUPLICATE: { tone: "warn", icon: "!" },
  ERROR: { tone: "bad", icon: "✖" },
};

const CAMERA_HELP: Record<CameraErrorKind, string> = {
  denied:
    "No se permitió el acceso a la cámara. Para usarla, toca el candado junto a la dirección del sitio, permite la cámara y pulsa «Reintentar». Mientras tanto puedes digitar el código.",
  notfound: "No se encontró ninguna cámara en este dispositivo. Digita el código a mano.",
  busy: "La cámara está en uso por otra aplicación. Ciérrala y pulsa «Reintentar», o digita el código.",
  insecure:
    "La cámara solo funciona en una conexión segura (HTTPS) o en localhost. Mientras tanto puedes digitar el código.",
  other: "No se pudo iniciar la cámara. Pulsa «Reintentar» o digita el código.",
};

/** Lo que se muestra a pantalla completa tras validar un código. */
type Shown = (ScanOutcome & { code: string }) | { result: "ERROR"; message: string; code: string };

/** Verificación en el ingreso: elegir evento, escanear el QR o digitar el código, ver el resultado. */
export function ScanPage({ onSessionExpired }: Props) {
  const handle = useErrorHandler(onSessionExpired);
  const [events, setEvents] = useState<ScanEvent[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [eventId, setEventId] = useState<string | null>(() => loadPref(EVENT_KEY));

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const { events } = await api<{ events: ScanEvent[] }>("/scan/events");
      setEvents(events);
      // Si el evento recordado ya no está activo, se pide elegir otro
      setEventId((current) => (current && events.some((e) => e.id === current) ? current : null));
    } catch (err) {
      setLoadError(handle(err) || null);
    }
  }, [handle]);

  useEffect(() => {
    void load();
  }, [load]);

  function choose(id: string | null) {
    savePref(EVENT_KEY, id);
    setEventId(id);
  }

  const event = events?.find((e) => e.id === eventId) ?? null;

  return (
    <>
      <h1>Verificación de ingreso</h1>
      {loadError && (
        <>
          <p className="alert alert--error" role="alert">
            <span aria-hidden="true">✖</span> {loadError}
          </p>
          <button type="button" className="btn btn--secondary" onClick={load}>
            Reintentar
          </button>
        </>
      )}
      {!events && !loadError && <p>Cargando eventos…</p>}
      {events && !event && <EventChooser events={events} onChoose={(id) => choose(id)} />}
      {events && event && <Scanner event={event} onChangeEvent={() => choose(null)} onSessionExpired={onSessionExpired} />}
    </>
  );
}

function EventChooser({ events, onChoose }: { events: ScanEvent[]; onChoose: (id: string) => void }) {
  if (events.length === 0) {
    return (
      <p className="alert alert--warn" role="status">
        <span aria-hidden="true">!</span> No hay eventos activos. Pide al administrador que active el evento al que vas a dar ingreso.
      </p>
    );
  }
  return (
    <section aria-labelledby="choose-title">
      <h2 id="choose-title">¿A qué evento das ingreso?</h2>
      <ul className="choose-list">
        {events.map((e) => (
          <li key={e.id}>
            <button type="button" className="choose" data-event-id={e.id} onClick={() => onChoose(e.id)}>
              <strong>{e.name}</strong>
              <span>{formatEventDate(e.date)}</span>
              <span>{e.venue}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Scanner({ event, onChangeEvent, onSessionExpired }: { event: ScanEvent; onChangeEvent: () => void; onSessionExpired: () => void }) {
  const handle = useErrorHandler(onSessionExpired);
  const [cameraError, setCameraError] = useState<CameraErrorKind | null>(null);
  const [cameraKey, setCameraKey] = useState(0); // cambia para reiniciar la cámara
  const [digits, setDigits] = useState("");
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [sound, setSound] = useState(() => loadPref(SOUND_KEY) !== "off");
  // "Preguntar cuántas personas": se consulta primero y se confirma la cantidad
  const [group, setGroup] = useState(() => loadPref(GROUP_KEY) === "on");

  const online = useOnline();

  // Referencias para que la cámara no dispare dos validaciones del mismo QR a la vez
  const busyRef = useRef(false);
  const shownRef = useRef(false);
  const lastCode = useRef<{ code: string; at: number }>({ code: "", at: 0 });

  const validate = useCallback(
    async (code: string, confirmDuplicate = false, persons?: number) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      let next: Shown;
      try {
        const body = {
          eventId: event.id,
          code,
          confirmDuplicate,
          ...(persons !== undefined ? { persons } : group ? { preview: true } : {}),
        };
        const outcome = await api<ScanOutcome>("/scan", { method: "POST", body });
        next = { ...outcome, code };
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          onSessionExpired();
          return;
        }
        // Sin red u otro fallo: no se sabe si se registró, así que se dice con claridad
        const message = err instanceof ApiError && err.status === 0 ? "Sin conexión: no se registró el ingreso. Intenta de nuevo." : handle(err) || "No se pudo validar. Intenta de nuevo.";
        next = { result: "ERROR", message, code };
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
      shownRef.current = true;
      setShown(next);
      signal("preview" in next && next.preview ? "warn" : LOOK[next.result].tone, sound);
    },
    [event.id, handle, onSessionExpired, sound, group],
  );

  // Cada QR leído por la cámara
  const onCameraCode = useCallback(
    (text: string) => {
      if (busyRef.current || shownRef.current || !navigator.onLine) return;
      const last = lastCode.current;
      if (text === last.code && Date.now() - last.at < SAME_CODE_COOLDOWN_MS) return;
      void validate(text);
    },
    [validate],
  );

  function close() {
    lastCode.current = { code: shown?.code ?? "", at: Date.now() };
    shownRef.current = false;
    setShown(null);
    setDigits("");
  }

  function submitManual(e: FormEvent) {
    e.preventDefault();
    if (digits.length === 10 && !shownRef.current) void validate(digits);
  }

  /** El Staff confirma que quiere registrar otro ingreso del mismo código. */
  function validateAgain(code: string) {
    shownRef.current = false;
    setShown(null);
    return validate(code, true);
  }

  /** Registra el ingreso del grupo ya confirmado. */
  function confirmGroup(persons: number) {
    if (!shown) return;
    const warned = "secondsAgo" in shown && shown.secondsAgo !== undefined;
    const code = shown.code;
    shownRef.current = false;
    setShown(null);
    void validate(code, warned, persons);
  }

  function toggleSound(on: boolean) {
    setSound(on);
    savePref(SOUND_KEY, on ? "on" : "off");
  }

  return (
    <section className="scanner" aria-label="Escaneo de códigos">
      <div className="scanner__head">
        <div>
          <p className="muted">Evento activo</p>
          <strong className="scanner__event">{event.name}</strong>
        </div>
        <button type="button" className="btn btn--secondary" onClick={onChangeEvent}>
          <Icon name="swap" />
          Cambiar evento
        </button>
      </div>

      {!online && (
        <p className="alert alert--error alert--offline" role="alert">
          <span aria-hidden="true">✖</span> Sin conexión a internet. No se puede validar ningún ingreso hasta recuperar la red.
        </p>
      )}

      {cameraError ? (
        <div className="alert alert--warn" role="alert">
          <span aria-hidden="true">!</span>
          <div>
            <p className="alert__title">La cámara no está disponible</p>
            <p>{CAMERA_HELP[cameraError]}</p>
            {cameraError !== "insecure" && cameraError !== "notfound" && (
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => {
                  setCameraError(null);
                  setCameraKey((k) => k + 1);
                }}
              >
                Reintentar
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="camera-box">
          <QrScanner key={cameraKey} onCode={onCameraCode} onError={setCameraError} />
          <p className="muted">Apunta la cámara al código QR del invitado.</p>
        </div>
      )}

      <form onSubmit={submitManual} className="manual" aria-labelledby="manual-title">
        <h2 id="manual-title">O digita el código</h2>
        <label htmlFor="manual-code">Código de 10 dígitos</label>
        <input
          id="manual-code"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          pattern="[0-9]{10}"
          maxLength={10}
          value={digits}
          // Solo dígitos: se descartan letras, espacios y guiones (también al pegar)
          onChange={(e) => setDigits(e.target.value.replace(/\D/g, "").slice(0, 10))}
          aria-describedby="manual-help"
        />
        <small id="manual-help" aria-live="polite">
          {digits.length === 10 ? "Listo para validar" : `${digits.length} de 10 dígitos`}
        </small>
        <button type="submit" className="btn btn--primary btn--xl" disabled={digits.length !== 10 || busy || shown !== null || !online}>
          <Icon name="check" />
          {busy ? "Validando…" : "Validar código"}
        </button>
      </form>

      <label className="check">
        <input
          type="checkbox"
          checked={group}
          onChange={(e) => {
            setGroup(e.target.checked);
            savePref(GROUP_KEY, e.target.checked ? "on" : "off");
          }}
        />
        Preguntar cuántas personas ingresan (grupos)
      </label>

      <label className="check">
        <input type="checkbox" checked={sound} onChange={(e) => toggleSound(e.target.checked)} />
        Sonido y vibración
      </label>

      {busy && (
        <p className="scanner__busy" role="status">
          Validando…
        </p>
      )}
      {shown &&
        ("preview" in shown && shown.preview ? (
          <GroupPanel shown={shown} onCancel={close} onConfirm={confirmGroup} />
        ) : (
          <ResultPanel shown={shown} onNext={close} onConfirm={() => void validateAgain(shown.code)} />
        ))}
    </section>
  );
}

function ResultPanel({ shown, onNext, onConfirm }: { shown: Shown; onNext: () => void; onConfirm: () => void }) {
  const look = LOOK[shown.result];
  const guest = "guest" in shown ? shown.guest : undefined;
  const nextRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    nextRef.current?.focus();
  }, []);

  return (
    <div className={`result result--${look.tone}`} role="alertdialog" aria-live="assertive" aria-labelledby="result-title">
      <div className="result__icon" aria-hidden="true">
        {look.icon}
      </div>
      <h2 id="result-title" className="result__title">
        {shown.message}
      </h2>
      {guest && (
        <>
          <p className="result__name">
            {guest.firstName} {guest.lastName}
          </p>
          <p className="result__passes">
            <Icon name={look.tone === "bad" ? "ban" : "ticket"} />
            Pases restantes: {guest.passesRemaining} de {guest.passesTotal}
          </p>
        </>
      )}
      {shown.result === "DUPLICATE" && (
        <p className="result__detail">
          Se registró un ingreso con este código hace {"secondsAgo" in shown && shown.secondsAgo !== undefined ? shown.secondsAgo : 0} s. No se descontó ningún pase todavía.
        </p>
      )}

      {shown.result === "DUPLICATE" ? (
        <div className="result__actions">
          <button type="button" className="btn btn--xl result__btn" onClick={onConfirm}>
            Registrar otro ingreso
          </button>
          <button ref={nextRef} type="button" className="btn btn--xl result__btn" onClick={onNext}>
            Cancelar
          </button>
        </div>
      ) : (
        <button ref={nextRef} type="button" className="btn btn--xl result__btn" onClick={onNext}>
          Siguiente
          <Icon name="arrow" />
        </button>
      )}
    </div>
  );
}

/** Confirmación del ingreso de un grupo (HU-19): cuántas personas, sin pasar de los pases. */
function GroupPanel({ shown, onCancel, onConfirm }: { shown: Shown; onCancel: () => void; onConfirm: (persons: number) => void }) {
  const guest = "guest" in shown ? shown.guest! : undefined;
  const secondsAgo = "secondsAgo" in shown ? shown.secondsAgo : undefined;
  const [persons, setPersons] = useState(1);
  const max = guest?.passesRemaining ?? 1;
  return (
    <div className="result result--warn" role="alertdialog" aria-labelledby="group-title">
      <h2 id="group-title" className="result__title">
        {shown.message}
      </h2>
      <p className="result__name">
        {guest?.firstName} {guest?.lastName}
      </p>
      <p className="result__passes">
        Pases disponibles: {max} de {guest?.passesTotal}
      </p>
      {secondsAgo !== undefined && <p className="result__detail">! Atención: ya se registró un ingreso hace {secondsAgo} s.</p>}
      <div className="stepper" role="group" aria-label="Personas que ingresan">
        <button type="button" className="btn btn--xl result__btn" onClick={() => setPersons((p) => p - 1)} disabled={persons <= 1} aria-label="Una persona menos">
          −
        </button>
        <output aria-live="polite">{persons}</output>
        <button type="button" className="btn btn--xl result__btn" onClick={() => setPersons((p) => p + 1)} disabled={persons >= max} aria-label="Una persona más">
          +
        </button>
      </div>
      <div className="result__actions">
        <button type="button" className="btn btn--xl result__btn" onClick={() => onConfirm(persons)}>
          Confirmar ingreso de {persons}
        </button>
        <button type="button" className="btn btn--xl result__btn" onClick={onCancel}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

/** true mientras el dispositivo tiene red; se actualiza solo. */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}
