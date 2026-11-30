// Modo tutorial: una guía que resalta la pantalla, avanza cuando la persona hace la acción
// y muestra qué historia de usuario se está cumpliendo. Sigue activo al cambiar de perfil.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { SessionUser } from "../api";
import { loadPref, savePref } from "../feedback";
import { TourContext } from "./context";
import { exists, find, hasText } from "./dom";
import { firstStepOfChapter, STEPS, stepForStory, type Chapter, type Env, type Step, type TourData, type TourSecrets } from "./steps";
import { COVERAGE_LABEL, huLabel, STORIES } from "./stories";
import "./tour.css";

export const SEEN_KEY = "qr.tour.seen";
export const STATE_KEY = "qr.tour";
const TICK_MS = 250;
const ADVANCE_MS = 1200;
const ROLE_NAME = { ADMIN: "Administrador", STAFF: "Staff" } as const;

interface Saved {
  open: boolean;
  stepId: string;
  data: TourData;
  /** Pasos ya cumplidos. */
  completed: string[];
}

const FRESH: Saved = { open: false, stepId: STEPS[0]!.id, data: { codes: {} }, completed: [] };

function load(): Saved {
  try {
    const raw = JSON.parse(loadPref(STATE_KEY) ?? "null") as Partial<Saved> | null;
    if (!raw) return FRESH;
    return { ...FRESH, ...raw, data: { ...raw.data, codes: raw.data?.codes ?? {} }, completed: raw.completed ?? [] };
  } catch {
    return FRESH;
  }
}

interface Props {
  user: SessionUser | null;
  /** false mientras se averigua si hay una sesión abierta. */
  ready: boolean;
  children: ReactNode;
}

export function TourProvider({ user, ready, children }: Props) {
  const [saved, setSaved] = useState<Saved>(load);
  const [welcome, setWelcome] = useState(() => loadPref(SEEN_KEY) === null);
  const secrets = useRef<TourSecrets>({});

  useEffect(() => savePref(STATE_KEY, JSON.stringify(saved)), [saved]);

  const dismissWelcome = useCallback(() => {
    savePref(SEEN_KEY, "1");
    setWelcome(false);
  }, []);

  const role = user?.role;
  const open = useCallback(() => {
    dismissWelcome();
    // Un Staff que lo abre por primera vez empieza directamente en su parte
    setSaved((s) => ({ ...s, open: true, stepId: s.stepId === FRESH.stepId && role === "STAFF" ? STEPS[firstStepOfChapter("Staff")]!.id : s.stepId }));
  }, [dismissWelcome, role]);

  const api = useMemo(() => ({ open }), [open]);

  return (
    <TourContext.Provider value={api}>
      {children}
      {ready && welcome && !saved.open && (
        <div className="tour-welcome" role="dialog" aria-modal="true" aria-labelledby="tour-welcome-title">
          <div className="tour-welcome__card">
            <h2 id="tour-welcome-title">¿Primera vez aquí?</h2>
            <p>Te enseño cómo funciona QR Eventos paso a paso, haciendo las acciones de verdad.</p>
            <div className="tour__actions">
              <button type="button" className="btn btn--primary" onClick={open}>
                Empezar tutorial
              </button>
              <button type="button" className="btn btn--secondary" onClick={dismissWelcome}>
                Ahora no
              </button>
            </div>
            <p className="muted">Puedes abrirlo cuando quieras con el botón «Tutorial».</p>
          </div>
        </div>
      )}
      {ready && saved.open && <TourPanel saved={saved} setSaved={setSaved} secrets={secrets.current} user={user} />}
    </TourContext.Provider>
  );
}

interface View {
  done: boolean;
  /** Hay un resultado de escaneo a pantalla completa. */
  result: boolean;
  box: { top: number; left: number; width: number; height: number } | null;
}

interface PanelProps {
  saved: Saved;
  setSaved: (update: (s: Saved) => Saved) => void;
  secrets: TourSecrets;
  user: SessionUser | null;
}

function TourPanel({ saved, setSaved, secrets, user }: PanelProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const index = Math.max(0, STEPS.findIndex((s) => s.id === saved.stepId));
  const step = STEPS[index]!;
  const [view, setView] = useState<View>({ done: false, result: false, box: null });
  const [message, setMessage] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [showIndex, setShowIndex] = useState(false);
  const pendingName = useRef<string>("");

  const roleOk = !step.role || user?.role === step.role;
  const wanted = step.path ? step.path(saved.data) : undefined;
  const needsEvent = roleOk && wanted === null;
  const offPage = roleOk && typeof wanted === "string" && location.pathname !== wanted;
  const informative = !step.done;

  const goTo = useCallback(
    (i: number, completedId?: string) => {
      const next = STEPS[Math.min(STEPS.length - 1, Math.max(0, i))]!;
      setMessage(null);
      setSaved((s) => ({ ...s, stepId: next.id, completed: completedId && !s.completed.includes(completedId) ? [...s.completed, completedId] : s.completed }));
    },
    [setSaved],
  );

  // Aviso de que la página debe dejar espacio para la guía
  useEffect(() => {
    document.body.classList.add("tour-open");
    return () => document.body.classList.remove("tour-open");
  }, []);

  // Se vigila la pantalla: datos de la demostración, avance del paso y qué resaltar
  const latest = useRef({ data: saved.data, path: location.pathname, user, roleOk, offPage });
  latest.current = { data: saved.data, path: location.pathname, user, roleOk, offPage };

  useEffect(() => {
    const clicked = new Set<string>();
    const seen = new Set<string>();
    let wasPending = false;
    let scrolled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setView({ done: false, result: false, box: null });

    const onClick = (event: Event) => {
      const el = event.target as Element | null;
      for (const selector of step.clicks ?? []) if (el?.closest(selector)) clicked.add(selector);
    };
    document.addEventListener("click", onClick, true);
    // El nombre del evento nuevo se anota al escribirlo y al enviar: no depende del reloj
    const noteName = () => rememberEventName(latest.current.path, pendingName);
    document.addEventListener("input", noteName, true);
    document.addEventListener("submit", noteName, true);

    const tick = () => {
      const now = latest.current;
      const patch = collect(now.data, now.path, pendingName);
      if (patch) setSaved((s) => ({ ...s, data: { ...s.data, ...patch } }));

      for (const selector of step.watch ?? []) if (exists(selector)) seen.add(selector);
      const env: Env = {
        data: now.data,
        user: now.user,
        path: now.path,
        exists,
        hasText,
        clicked: (s) => clicked.has(s),
        seen: (s) => seen.has(s),
      };
      let done = false;
      if (step.done && now.roleOk) {
        done = step.done(env);
        if (!done) wasPending = true;
        // Solo avanza solo si la acción se hizo durante este paso
        else if (wasPending && !timer) {
          timer = setTimeout(() => goTo(STEPS.indexOf(step) + 1, step.id), ADVANCE_MS);
        }
      }

      const result = exists(".result");
      let box: View["box"] = null;
      const selectors = !now.roleOk ? ['[data-tour="logout"]'] : now.offPage ? [] : (step.target?.(now.data) ?? []);
      const target = result ? null : find(selectors);
      if (target) {
        if (!scrolled) {
          scrolled = true;
          target.scrollIntoView?.({ block: "center", behavior: "smooth" });
        }
        const r = target.getBoundingClientRect();
        box = { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) };
      }
      setView((v) => (v.done === done && v.result === result && JSON.stringify(v.box) === JSON.stringify(box) ? v : { done, result, box }));
    };

    tick();
    const interval = setInterval(tick, TICK_MS);
    return () => {
      clearInterval(interval);
      clearTimeout(timer);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("input", noteName, true);
      document.removeEventListener("submit", noteName, true);
    };
  }, [step, goTo, setSaved]);

  const close = () => setSaved((s) => ({ ...s, open: false }));

  if (minimized) {
    return (
      <button type="button" className="btn btn--primary tour-pill" onClick={() => setMinimized(false)}>
        Ver tutorial ({index + 1}/{STEPS.length})
      </button>
    );
  }

  // La guía se coloca arriba cuando lo resaltado está en la mitad inferior
  const low = view.box !== null && view.box.top + view.box.height / 2 > window.innerHeight * 0.55 && view.box.height < window.innerHeight * 0.6;
  const classes = ["tour", view.result || low ? "tour--top" : "", view.result ? "tour--compact" : ""].join(" ").trim();
  const stories = step.stories.map((id) => STORIES.find((s) => s.id === id)!);
  const last = index === STEPS.length - 1;
  const finished = informative || view.done;

  return (
    <>
      {view.box && <div className="tour-spot" aria-hidden="true" style={{ top: view.box.top - 6, left: view.box.left - 6, width: view.box.width + 12, height: view.box.height + 12 }} />}
      <section className={classes} aria-label="Tutorial">
        <div className="tour__bar">
          <span className="tour__count">
            {step.chapter} · Paso {index + 1} de {STEPS.length}
          </span>
          <button type="button" className="tour__tool" onClick={() => setShowIndex(true)}>
            Índice
          </button>
          <button type="button" className="tour__tool" onClick={() => setMinimized(true)}>
            Ocultar
          </button>
          <button type="button" className="tour__tool" onClick={close}>
            Salir
          </button>
        </div>
        <progress className="tour__progress" max={STEPS.length} value={index + 1} aria-label="Avance del tutorial" />

        {stories.length > 0 && (
          <ul className="tour__stories" aria-label="Historias de usuario de este paso">
            {stories.map((s) => (
              <li key={s.id} className={`tour__story tour__story--${s.coverage}`}>
                <strong>{huLabel(s.id)}</strong> {s.title} <span>{COVERAGE_LABEL[s.coverage]}</span>
              </li>
            ))}
          </ul>
        )}

        <h2 className="tour__title">{step.title}</h2>
        <div className="tour__body" aria-live="polite">
          <p>{step.text}</p>
          {stories.map((s) => (s.note ? <p key={s.id} className="tour__note">{s.note}</p> : null))}
          {!roleOk && (
            <p className="tour__warn">
              Este paso es del perfil {ROLE_NAME[step.role!]}. {user ? "Cierra sesión y entra con ese perfil." : "Inicia sesión con ese perfil."}
            </p>
          )}
          {needsEvent && <p className="tour__warn">Primero crea el evento de demostración (HU-03) o abre cualquiera de tus eventos.</p>}
          {message && <p className="tour__note">{message}</p>}
          {view.done && <p className="tour__done">✔ ¡Hecho!</p>}
        </div>

        <div className="tour__actions">
          <button type="button" className="btn btn--secondary" onClick={() => goTo(index - 1)} disabled={index === 0}>
            Atrás
          </button>
          {(offPage || needsEvent) && (
            <button type="button" className="btn btn--primary" onClick={() => navigate(wanted ?? "/eventos")}>
              Llévame allí
            </button>
          )}
          {step.fill && roleOk && !offPage && !needsEvent && !view.result && (
            <button
              type="button"
              className="btn btn--secondary"
              onClick={() => {
                const reply = step.fill!.run({
                  data: saved.data,
                  secrets,
                  update: (patch) => setSaved((s) => ({ ...s, data: { ...s.data, ...patch } })),
                });
                setMessage(reply || null);
              }}
            >
              {step.fill.label}
            </button>
          )}
          {last ? (
            <button type="button" className="btn btn--primary" onClick={close}>
              Terminar
            </button>
          ) : (
            <button type="button" className={finished ? "btn btn--primary" : "btn btn--secondary"} onClick={() => goTo(index + 1, finished && roleOk ? step.id : undefined)}>
              {finished ? "Siguiente" : "Saltar paso"}
            </button>
          )}
        </div>
      </section>

      {showIndex && (
        <TourIndex
          completed={saved.completed}
          current={step}
          onClose={() => setShowIndex(false)}
          onGo={(i) => {
            setShowIndex(false);
            goTo(i);
          }}
          onRestart={() => {
            setShowIndex(false);
            setMessage(null);
            setSaved(() => ({ ...FRESH, open: true }));
          }}
        />
      )}
    </>
  );
}

function TourIndex({ completed, current, onGo, onClose, onRestart }: { completed: string[]; current: Step; onGo: (i: number) => void; onClose: () => void; onRestart: () => void }) {
  const chapters: Chapter[] = ["Inicio", "Administrador", "Staff", "Control y cierre"];
  const isDone = (story: number) => {
    const steps = STEPS.filter((s) => s.stories.includes(story));
    return steps.some((s) => completed.includes(s.id));
  };
  return (
    <div className="tour-welcome" role="dialog" aria-modal="true" aria-labelledby="tour-index-title">
      <div className="tour-welcome__card tour-index">
        <div className="tour__bar">
          <h2 id="tour-index-title">Historias de usuario</h2>
          <button type="button" className="tour__tool" onClick={onClose}>
            Cerrar índice
          </button>
        </div>
        <p className="muted">
          {STORIES.filter((s) => isDone(s.id)).length} de {STORIES.length} recorridas. Toca una para ir a ella.
        </p>
        <div className="tour__actions" role="group" aria-label="Partes del recorrido">
          {chapters.map((c) => (
            <button key={c} type="button" className="btn btn--secondary" onClick={() => onGo(firstStepOfChapter(c))}>
              {c}
            </button>
          ))}
        </div>
        <ol className="tour-index__list">
          {STORIES.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onGo(stepForStory(s.id))} aria-current={current.stories.includes(s.id) ? "step" : undefined}>
                <span className="tour-index__check" aria-hidden="true">
                  {isDone(s.id) ? "✔" : "○"}
                </span>
                <span>
                  <strong>{huLabel(s.id)}</strong> {s.title}
                  {isDone(s.id) && <span className="visually-hidden"> (recorrida)</span>}
                </span>
                <span className={`tour__story--${s.coverage} tour-index__tag`}>{COVERAGE_LABEL[s.coverage]}</span>
              </button>
            </li>
          ))}
        </ol>
        <button type="button" className="btn btn--secondary" onClick={onRestart}>
          Empezar de nuevo
        </button>
      </div>
    </div>
  );
}

const EVENT_PATH = /^\/eventos\/([0-9a-f]{8}-[0-9a-f-]{27})(\/|$)/i;
const plain = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

function rememberEventName(path: string, pendingName: { current: string }) {
  const typed = document.querySelector<HTMLInputElement>("#event-name");
  if (path === "/eventos/nuevo" && typed) pendingName.current = typed.value.trim();
}

/**
 * Recuerda de la pantalla el evento de la demostración y los códigos de sus invitados,
 * para poder rellenarlos después en el perfil Staff. Devuelve solo lo que cambió.
 */
export function collect(data: TourData, path: string, pendingName: { current: string }): Partial<TourData> | null {
  rememberEventName(path, pendingName);

  if (path === "/eventos" && pendingName.current && hasText(".alert--ok", "Evento creado")) {
    const card = [...document.querySelectorAll<HTMLElement>("[data-event-id]")].find((el) => el.dataset.eventName === pendingName.current);
    if (card) {
      pendingName.current = "";
      return { eventId: card.dataset.eventId, eventName: card.dataset.eventName, codes: {}, revokedCode: undefined };
    }
  }

  const eventId = EVENT_PATH.exec(path)?.[1];
  if (!eventId) return null;
  if (!data.eventId) return { eventId };
  if (eventId !== data.eventId) return null;

  const codes = { ...data.codes };
  let revokedCode = data.revokedCode;
  for (const card of document.querySelectorAll(".qr-card, .guest")) {
    const name = card.querySelector(".qr-card__name, .guest__name")?.textContent ?? "";
    const [last, first] = name.split(",").map(plain);
    const code = card.querySelector(".code")?.textContent?.match(/\d{10}/)?.[0];
    if (last !== "demo" || !first || !code) continue;
    if (card.querySelector("form")) revokedCode = code; // se está reemitiendo: este es el que dejará de servir
    codes[first] = code;
  }
  const changed = revokedCode !== data.revokedCode || JSON.stringify(codes) !== JSON.stringify(data.codes);
  return changed ? { codes, revokedCode } : null;
}
