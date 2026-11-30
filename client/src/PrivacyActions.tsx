import { useState, type FormEvent } from "react";
import { api, type EventItem } from "./api";

interface Props {
  event: EventItem;
  onDone: (message: string) => Promise<void>;
  onError: (err: unknown) => void;
}

type Action = "anonymize" | "purge";

const TEXT: Record<Action, { button: string; warning: string }> = {
  anonymize: { button: "Anonimizar datos", warning: "Se borrarán nombres, correos y teléfonos de los invitados; las cifras se conservan. No se puede deshacer." },
  purge: { button: "Eliminar definitivamente", warning: "Se eliminará el evento con sus invitados e historial. No se puede deshacer." },
};

/** Protección de datos personales de un evento archivado (HU-29). */
export function PrivacyActions({ event, onDone, onError }: Props) {
  const [action, setAction] = useState<Action | null>(null);
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!action || busy) return;
    setBusy(true);
    try {
      await api(`/events/${event.id}/${action}`, { method: "POST", body: { confirm } });
      setAction(null);
      await onDone(action === "purge" ? `Se eliminó el evento "${event.name}" y sus datos.` : `Se anonimizaron los datos de "${event.name}".`);
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  }

  if (!action) {
    return (
      <>
        {(Object.keys(TEXT) as Action[]).map((a) => (
          <button
            key={a}
            type="button"
            className="btn btn--secondary"
            aria-label={`${TEXT[a].button} de ${event.name}`}
            onClick={() => {
              setAction(a);
              setConfirm("");
            }}
          >
            {TEXT[a].button}
          </button>
        ))}
      </>
    );
  }
  return (
    <form className="form" onSubmit={submit} aria-label={TEXT[action].button}>
      <p className="alert alert--warn">
        <span aria-hidden="true">!</span> {TEXT[action].warning}
      </p>
      <label htmlFor={`confirm-${event.id}`}>Escribe el nombre del evento para confirmar</label>
      <input id={`confirm-${event.id}`} type="text" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
      <div className="form__actions">
        <button type="submit" className="btn btn--danger" disabled={busy || confirm.trim() !== event.name}>
          {TEXT[action].button}
        </button>
        <button type="button" className="btn btn--secondary" onClick={() => setAction(null)}>
          Cancelar
        </button>
      </div>
    </form>
  );
}
