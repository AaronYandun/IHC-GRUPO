import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type ScanRecord } from "./api";
import { fromDateTimeInput } from "./format";
import { useErrorHandler } from "./hooks";
import { RESULT_TEXT, ScanTable } from "./ScanTable";

interface History {
  scans: ScanRecord[];
  page: number;
  pageSize: number;
  total: number;
  staff: { id: string; username: string }[];
}

const PAGE_SIZE = 50;

/** Historial de escaneos con filtros (HU-23) y reversión de ingresos (HU-21). */
export function HistoryPage({ onSessionExpired }: { onSessionExpired: () => void }) {
  const { id } = useParams();
  const handle = useErrorHandler(onSessionExpired);
  const [data, setData] = useState<History | null>(null);
  const [filter, setFilter] = useState({ result: "", staffId: "", from: "", to: "" });
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reverting, setReverting] = useState<ScanRecord | null>(null);
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (filter.result) params.set("result", filter.result);
    if (filter.staffId) params.set("staffId", filter.staffId);
    const from = fromDateTimeInput(filter.from);
    const to = fromDateTimeInput(filter.to);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    try {
      setData(await api<History>(`/events/${id}/scans?${params}`));
      setError(null);
    } catch (err) {
      setError(handle(err) || null);
    }
  }, [id, page, filter, handle]);

  useEffect(() => {
    void load();
  }, [load]);

  const change = (key: keyof typeof filter, value: string) => {
    setFilter((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  async function revert(e: FormEvent) {
    e.preventDefault();
    if (!reverting) return;
    setError(null);
    setNotice(null);
    try {
      await api(`/scans/${reverting.id}/revert`, { method: "POST", body: { reason } });
      setNotice(`Ingreso revertido: se devolvieron ${reverting.persons} ${reverting.persons === 1 ? "pase" : "pases"}.`);
      setReverting(null);
      setReason("");
      await load();
    } catch (err) {
      setError(handle(err) || null);
    }
  }

  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <h1>Historial de escaneos</h1>
      <div className="filters">
        <label htmlFor="f-result">Resultado</label>
        <select id="f-result" value={filter.result} onChange={(e) => change("result", e.target.value)}>
          <option value="">Todos</option>
          {Object.entries(RESULT_TEXT).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <label htmlFor="f-staff">Staff</label>
        <select id="f-staff" value={filter.staffId} onChange={(e) => change("staffId", e.target.value)}>
          <option value="">Todos</option>
          {data?.staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.username}
            </option>
          ))}
        </select>
        <label htmlFor="f-from">Desde</label>
        <input id="f-from" type="datetime-local" value={filter.from} onChange={(e) => change("from", e.target.value)} />
        <label htmlFor="f-to">Hasta</label>
        <input id="f-to" type="datetime-local" value={filter.to} onChange={(e) => change("to", e.target.value)} />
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

      {reverting && (
        <form onSubmit={revert} className="form card" aria-label="Revertir ingreso">
          <p className="alert alert--warn">
            <span aria-hidden="true">!</span> Revertir el ingreso de {reverting.guestName} ({reverting.persons} {reverting.persons === 1 ? "persona" : "personas"}).
          </p>
          <label htmlFor="reason">Motivo</label>
          <input id="reason" type="text" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
          <div className="form__actions">
            <button type="submit" className="btn btn--danger" disabled={reason.trim().length < 3}>
              Confirmar reversión
            </button>
            <button type="button" className="btn btn--secondary" onClick={() => setReverting(null)}>
              Cancelar
            </button>
          </div>
        </form>
      )}

      {!data && !error && <p>Cargando…</p>}
      {data && (
        <>
          <p className="muted" aria-live="polite">
            {data.total} {data.total === 1 ? "escaneo" : "escaneos"}
          </p>
          {data.scans.length > 0 && (
            <ScanTable
              scans={data.scans}
              action={(s) =>
                s.result === "VALID" && !s.revertedAt ? (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    aria-label={`Revertir ingreso de ${s.guestName}`}
                    onClick={() => {
                      setReverting(s);
                      setReason("");
                      setNotice(null);
                    }}
                  >
                    Revertir
                  </button>
                ) : null
              }
            />
          )}
          {lastPage > 1 && (
            <nav className="pager" aria-label="Páginas del historial">
              <button type="button" className="btn btn--secondary" onClick={() => setPage((p) => p - 1)} disabled={page <= 1}>
                Anterior
              </button>
              <span>
                Página {page} de {lastPage}
              </span>
              <button type="button" className="btn btn--secondary" onClick={() => setPage((p) => p + 1)} disabled={page >= lastPage}>
                Siguiente
              </button>
            </nav>
          )}
        </>
      )}
      <p>
        <Link to={`/eventos/${id}/panel`} className="btn btn--secondary">
          Volver al panel
        </Link>
      </p>
    </>
  );
}
