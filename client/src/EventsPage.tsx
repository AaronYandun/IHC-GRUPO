import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, type EventItem, type EventStatus } from "./api";
import { formatEventDate } from "./format";
import { useErrorHandler } from "./hooks";
import { Icon } from "./Icon";
import { PrivacyActions } from "./PrivacyActions";

interface Props {
  onSessionExpired: () => void;
}

// Texto + icono + color: el estado nunca depende solo del color
const STATUS: Record<EventStatus, { label: string; className: string }> = {
  ACTIVE: { label: "✔ Activo", className: "tag tag--ok" },
  INACTIVE: { label: "⏸ Inactivo", className: "tag tag--warn" },
  ARCHIVED: { label: "▣ Archivado", className: "tag tag--off" },
};

export function EventsPage({ onSessionExpired }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const handle = useErrorHandler(onSessionExpired);

  const [showArchived, setShowArchived] = useState(false);
  const [events, setEvents] = useState<EventItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Mensaje que dejó la pantalla anterior (por ejemplo, "Evento creado")
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);

  useEffect(() => {
    // Se limpia el estado del historial para que el aviso no reaparezca al recargar
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);

  const load = useCallback(async () => {
    setEvents(null);
    try {
      const query = showArchived ? "?status=ARCHIVED" : "";
      const { events } = await api<{ events: EventItem[] }>(`/events${query}`);
      setEvents(events);
      setError(null);
    } catch (err) {
      setError(handle(err) || null);
    }
  }, [showArchived, handle]);

  useEffect(() => {
    void load();
  }, [load]);

  async function changeStatus(ev: EventItem, status: EventStatus, done: string) {
    setError(null);
    setNotice(null);
    try {
      await api(`/events/${ev.id}`, { method: "PATCH", body: { status } });
      setNotice(`${done}: "${ev.name}".`);
      await load();
    } catch (err) {
      setError(handle(err) || null);
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Eventos</h1>
        <Link to="/eventos/nuevo" className="btn btn--primary">
          Nuevo evento
        </Link>
      </div>

      <div className="segmented" role="group" aria-label="Filtro de eventos">
        <button type="button" aria-pressed={!showArchived} onClick={() => setShowArchived(false)}>
          <Icon name="calendar" />
          Activos e inactivos
        </button>
        <button type="button" aria-pressed={showArchived} onClick={() => setShowArchived(true)} data-tour="tab-archived">
          <Icon name="archive" />
          Archivados
        </button>
      </div>

      {notice && (
        <p className="alert alert--ok" role="status">
          <span aria-hidden="true">✔</span> {notice}
        </p>
      )}
      {error && (
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
      )}

      {!events && !error && <p>Cargando eventos…</p>}
      {events && events.length === 0 && (
        <p className="alert alert--info" role="status">
          <span aria-hidden="true">i</span>{" "}
          {showArchived ? "No hay eventos archivados." : "Todavía no hay eventos. Crea el primero con «Nuevo evento»."}
        </p>
      )}

      <ul className="event-list">
        {events?.map((ev) => (
          <li key={ev.id} className="card event" data-event-id={ev.id} data-event-name={ev.name}>
            <div className="event__info">
              <div className="event__head">
                <h2 className="event__name">{ev.name}</h2>
                <span className={STATUS[ev.status].className}>{STATUS[ev.status].label}</span>
              </div>
              <p className="event__meta">
                <Icon name="calendar" />
                {formatEventDate(ev.date)}
              </p>
              <p className="event__meta">
                <Icon name="pin" />
                {ev.venue}
              </p>
              <p className="event__meta">
                <Icon name="users" />
                {ev.guestCount ?? 0} {ev.guestCount === 1 ? "invitado" : "invitados"}
              </p>
            </div>
            <div className="event__main">
              {ev.status !== "ARCHIVED" && (
                <Link to={`/eventos/${ev.id}/importar`} className="btn btn--primary" aria-label={`Importar invitados a ${ev.name}`}>
                  <Icon name="upload" />
                  Importar invitados
                </Link>
              )}
              {ev.status !== "ARCHIVED" && (
                <Link to={`/eventos/${ev.id}/codigos`} className="btn btn--secondary" aria-label={`Códigos y QR de ${ev.name}`}>
                  <Icon name="qr" />
                  Códigos y QR
                </Link>
              )}
              {/* También en archivados: se pueden consultar y exportar */}
              <Link to={`/eventos/${ev.id}/panel`} className="btn btn--secondary" aria-label={`Panel de ${ev.name}`}>
                <Icon name="chart" />
                Panel
              </Link>
              <Link to={`/eventos/${ev.id}/invitados`} className="btn btn--secondary" aria-label={`Invitados de ${ev.name}`}>
                <Icon name="users" />
                Invitados
              </Link>
            </div>
            <div className="event__actions">
              {ev.status !== "ARCHIVED" && (
                <Link to={`/eventos/${ev.id}/editar`} className="btn btn--secondary" aria-label={`Editar ${ev.name}`}>
                  <Icon name="edit" />
                  Editar
                </Link>
              )}
              {ev.status === "ACTIVE" && (
                <button
                  type="button"
                  className="btn btn--secondary"
                  aria-label={`Desactivar ${ev.name}`}
                  onClick={() => changeStatus(ev, "INACTIVE", "Evento desactivado")}
                >
                  <Icon name="pause" />
                  Desactivar
                </button>
              )}
              {ev.status === "INACTIVE" && (
                <button
                  type="button"
                  className="btn btn--secondary"
                  aria-label={`Activar ${ev.name}`}
                  onClick={() => changeStatus(ev, "ACTIVE", "Evento activado")}
                >
                  <Icon name="play" />
                  Activar
                </button>
              )}
              {ev.status !== "ARCHIVED" ? (
                <button
                  type="button"
                  className="btn btn--secondary"
                  aria-label={`Archivar ${ev.name}`}
                  data-tour="archive"
                  onClick={() => changeStatus(ev, "ARCHIVED", "Evento archivado")}
                >
                  <Icon name="archive" />
                  Archivar
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--secondary"
                  aria-label={`Restaurar ${ev.name}`}
                  onClick={() => changeStatus(ev, "INACTIVE", "Evento restaurado como inactivo")}
                >
                  <Icon name="restore" />
                  Restaurar
                </button>
              )}
              {ev.status === "ARCHIVED" && (
                <PrivacyActions
                  event={ev}
                  onDone={async (message) => {
                    setNotice(message);
                    await load();
                  }}
                  onError={(err) => setError(handle(err) || null)}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
