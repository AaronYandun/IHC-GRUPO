import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type EventItem } from "./api";
import { fromDateTimeInput, toDateTimeInput } from "./format";
import { useErrorHandler } from "./hooks";

interface Props {
  onSessionExpired: () => void;
}

/** Crear (/eventos/nuevo) o editar (/eventos/:id/editar) un evento. */
export function EventFormPage({ onSessionExpired }: Props) {
  const { id } = useParams();
  const editing = id !== undefined;
  const navigate = useNavigate();
  const handle = useErrorHandler(onSessionExpired);

  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [venue, setVenue] = useState("");
  const [loading, setLoading] = useState(editing);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!editing) return;
    let active = true;
    api<{ event: EventItem }>(`/events/${id}`)
      .then(({ event }) => {
        if (!active) return;
        setName(event.name);
        setDate(toDateTimeInput(event.date));
        setVenue(event.venue);
        setArchived(event.status === "ARCHIVED");
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(handle(err) || null);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editing, id, handle]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);

    const iso = fromDateTimeInput(date);
    if (!iso) {
      setError("Ingresa la fecha y hora del evento");
      return;
    }

    setBusy(true);
    try {
      const body = { name, date: iso, venue };
      if (editing) await api(`/events/${id}`, { method: "PATCH", body });
      else await api("/events", { method: "POST", body });
      navigate("/eventos", { state: { notice: editing ? "Evento actualizado." : "Evento creado." } });
    } catch (err) {
      setError(handle(err) || null);
      setBusy(false);
    }
  }

  if (loading) return <p>Cargando evento…</p>;

  if (archived) {
    return (
      <>
        <h1>Editar evento</h1>
        <p className="alert alert--warn" role="status">
          <span aria-hidden="true">!</span> Este evento está archivado. Restáuralo desde la lista para poder editarlo.
        </p>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </>
    );
  }

  // Si no se pudo cargar el evento a editar, solo se muestra el error
  if (editing && error && !name) {
    return (
      <>
        <h1>Editar evento</h1>
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </>
    );
  }

  return (
    <>
      <h1>{editing ? "Editar evento" : "Nuevo evento"}</h1>
      <form onSubmit={submit} className="form" noValidate>
        <label htmlFor="event-name">Nombre del evento</label>
        <input
          id="event-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          autoComplete="off"
        />

        <label htmlFor="event-date">Fecha y hora</label>
        <input id="event-date" type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />

        <label htmlFor="event-venue">Lugar</label>
        <input
          id="event-venue"
          type="text"
          value={venue}
          onChange={(e) => setVenue(e.target.value)}
          maxLength={160}
          autoComplete="off"
        />

        {error && (
          <p className="alert alert--error" role="alert">
            <span aria-hidden="true">✖</span> {error}
          </p>
        )}

        <div className="form__actions">
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {busy ? "Guardando…" : editing ? "Guardar cambios" : "Crear evento"}
          </button>
          <Link to="/eventos" className="btn btn--secondary">
            Cancelar
          </Link>
        </div>
      </form>
    </>
  );
}
