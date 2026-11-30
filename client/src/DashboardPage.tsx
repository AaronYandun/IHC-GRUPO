import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type EventItem, type EventStats, type ScanRecord } from "./api";
import { formatDateTime } from "./format";
import { useErrorHandler } from "./hooks";
import { ScanTable } from "./ScanTable";

export const REFRESH_MS = 5000;

interface Dashboard {
  stats: EventStats;
  recent: ScanRecord[];
  generatedAt: string;
}

/** Panel en tiempo real (HU-22): se actualiza solo cada pocos segundos. */
export function DashboardPage({ onSessionExpired, refreshMs = REFRESH_MS }: { onSessionExpired: () => void; refreshMs?: number }) {
  const { id } = useParams();
  const handle = useErrorHandler(onSessionExpired);
  const [event, setEvent] = useState<EventItem | null>(null);
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const [e, d] = await Promise.all([api<{ event: EventItem }>(`/events/${id}`), api<Dashboard>(`/events/${id}/dashboard`)]);
        if (!active) return;
        setEvent(e.event);
        setData(d);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(handle(err) || null);
      }
      if (active) timer = setTimeout(load, refreshMs);
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, handle, refreshMs]);

  if (!event || !data) {
    return error ? (
      <>
        <h1>Panel</h1>
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </>
    ) : (
      <p>Cargando…</p>
    );
  }
  const s = data.stats;
  const cards: [string, string | number][] = [
    ["Pases totales", s.passes],
    ["Consumidos", s.consumed],
    ["Pendientes", s.pending],
    ["Asistencia", `${s.attendance.toLocaleString("es-EC")} %`],
    ["Invitados que ingresaron", `${s.guestsEntered} de ${s.guests}`],
    ["Intentos rechazados", s.rejected],
  ];

  return (
    <>
      <h1>Panel en vivo</h1>
      <p className="subtitle">Evento: {event.name}</p>
      {error && (
        <p className="alert alert--warn" role="alert">
          <span aria-hidden="true">!</span> No se pudo actualizar: {error}
        </p>
      )}
      <ul className="summary summary--stats" aria-label="Cifras del evento">
        {cards.map(([label, value]) => (
          <li key={label}>
            <strong>{value}</strong>
            <span>{label}</span>
          </li>
        ))}
      </ul>
      <div className="progress">
        <p>
          Aforo: {s.consumed} de {s.passes} pases usados
        </p>
        <progress max={Math.max(1, s.passes)} value={s.consumed} aria-label="Pases consumidos" />
      </div>
      <p className="muted">Actualizado: {formatDateTime(data.generatedAt)} (se actualiza cada {Math.round(refreshMs / 1000) || 1} s)</p>
      <div className="form__actions">
        <Link to={`/eventos/${event.id}/historial`} className="btn btn--primary">
          Historial de escaneos
        </Link>
        <Link to={`/eventos/${event.id}/reportes`} className="btn btn--secondary">
          Reportes e impresión
        </Link>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </div>
      <h2>Últimos escaneos</h2>
      {data.recent.length === 0 ? <p>Todavía no hay escaneos.</p> : <ScanTable scans={data.recent} />}
    </>
  );
}
