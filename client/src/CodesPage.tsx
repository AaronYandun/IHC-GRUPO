import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type CodeGuest, type EventItem, type GuestPage, type ZipJob } from "./api";
import { POLL_MS, triggerDownload } from "./download";
import { formatBytes } from "./format";
import { useErrorHandler } from "./hooks";

interface Props {
  onSessionExpired: () => void;
}

const PAGE_SIZE = 20;
const QR_IMAGE_SIZE = 320; // pixeles pedidos al servidor; se muestra más chico para verse nítido

/** Códigos y QR de un evento (HU-08, HU-09): generar en lote, ver y regenerar el QR de uno. */
export function CodesPage({ onSessionExpired }: Props) {
  const { id } = useParams();
  const handle = useErrorHandler(onSessionExpired);

  const [event, setEvent] = useState<EventItem | null>(null);
  const [data, setData] = useState<GuestPage | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [regenerating, setRegenerating] = useState<string | null>(null);
  // Invitados marcados para descargar (se conservan al cambiar de página)
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Descarga de ZIP en segundo plano
  const [job, setJob] = useState<ZipJob | null>(null);
  const [startingZip, setStartingZip] = useState(false);
  const [content, setContent] = useState<"qr" | "credential">("qr");
  const downloadedJob = useRef<string | null>(null);

  // Mientras el ZIP se arma, se consulta su avance; al terminar empieza la descarga sola
  const jobId = job?.id;
  const jobRunning = job?.status === "running";
  useEffect(() => {
    if (!jobId || !jobRunning) return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const { job: next } = await api<{ job: ZipJob }>(`/qr-zip/${jobId}`);
        if (active) setJob(next);
      } catch (err) {
        if (!active) return;
        setJob(null);
        setError(handle(err) || null);
      }
    }, POLL_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [jobId, jobRunning, handle]);

  useEffect(() => {
    if (job?.status === "done" && downloadedJob.current !== job.id) {
      downloadedJob.current = job.id;
      triggerDownload(`/api/qr-zip/${job.id}/download`);
    }
  }, [job]);

  useEffect(() => {
    let active = true;
    api<{ event: EventItem }>(`/events/${id}`)
      .then(({ event }) => active && setEvent(event))
      .catch((err) => active && setError(handle(err) || null));
    return () => {
      active = false;
    };
  }, [id, handle]);

  const load = useCallback(async () => {
    try {
      setData(await api<GuestPage>(`/events/${id}/guests?page=${page}&pageSize=${PAGE_SIZE}`));
    } catch (err) {
      setError(handle(err) || null);
    }
  }, [id, page, handle]);

  useEffect(() => {
    void load();
  }, [load]);

  async function generateAll() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const r = await api<{ codesAssigned: number; qrGenerated: number }>(`/events/${id}/generate`, { method: "POST" });
      setNotice(`Se asignaron ${r.codesAssigned} ${r.codesAssigned === 1 ? "código" : "códigos"} y se generaron ${r.qrGenerated} QR.`);
      await load();
    } catch (err) {
      setError(handle(err) || null);
    } finally {
      setBusy(false);
    }
  }

  /** Pide un ZIP con los QR elegidos, o con todos los del evento si `ids` es null. */
  async function startZip(ids: string[] | null) {
    if (startingZip || jobRunning) return;
    setStartingZip(true);
    setError(null);
    setNotice(null);
    setJob(null);
    try {
      const res = await api<{ job: ZipJob }>(`/events/${id}/qr-zip`, { method: "POST", body: { ...(ids ? { guestIds: ids } : {}), ...(content === "credential" ? { content } : {}) } });
      setJob(res.job);
    } catch (err) {
      setError(handle(err) || null);
    } finally {
      setStartingZip(false);
    }
  }

  function toggle(guestId: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(guestId)) next.delete(guestId);
      else next.add(guestId);
      return next;
    });
  }

  async function regenerate(g: CodeGuest) {
    if (regenerating) return;
    setRegenerating(g.id);
    setError(null);
    setNotice(null);
    try {
      await api(`/guests/${g.id}/qr/regenerate`, { method: "POST" });
      setNotice(`Se regeneró el QR de ${g.firstName} ${g.lastName}. Su código no cambió.`);
      await load();
    } catch (err) {
      setError(handle(err) || null);
    } finally {
      setRegenerating(null);
    }
  }

  // Si no se pudo cargar el evento o la lista, se dice por qué (no se queda en "Cargando…")
  if ((!event || !data) && error) {
    return (
      <>
        <h1>Códigos y QR</h1>
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </>
    );
  }
  if (!event || !data) return <p>Cargando…</p>;

  const { summary } = data;
  const pending = summary.total - summary.withQr; // sin QR (y, por tanto, quizá sin código)
  const archived = event.status === "ARCHIVED";
  const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
  const downloadable = data.guests.filter((g) => g.code && g.qrGeneratedAt); // los de esta página con QR
  const allPageSelected = downloadable.length > 0 && downloadable.every((g) => selected.has(g.id));
  const zipBusy = startingZip || jobRunning;
  const percent = job && job.total > 0 ? Math.round((job.done / job.total) * 100) : 0;

  function togglePage() {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const g of downloadable) {
        if (allPageSelected) next.delete(g.id);
        else next.add(g.id);
      }
      return next;
    });
  }

  return (
    <>
      <h1>Códigos y QR</h1>
      <p className="subtitle">Evento: {event.name}</p>

      {error && (
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
      )}
      {notice && (
        <p className="alert alert--ok" role="status">
          <span aria-hidden="true">✔</span> {notice}
        </p>
      )}

      {summary.total === 0 ? (
        <>
          <p className="alert alert--info" role="status">
            <span aria-hidden="true">i</span> Este evento todavía no tiene invitados. Importa una lista para generar sus códigos y QR.
          </p>
          <Link to={`/eventos/${event.id}/importar`} className="btn btn--primary">
            Importar invitados
          </Link>
        </>
      ) : (
        <>
          <ul className="summary" aria-label="Resumen de códigos y QR">
            <li>
              <strong>{summary.total}</strong>
              <span>{summary.total === 1 ? "invitado" : "invitados"}</span>
            </li>
            <li className={summary.withCode === summary.total ? "summary__ok" : undefined}>
              <strong>{summary.withCode === summary.total ? "✔ " : ""}{summary.withCode}</strong>
              <span>con código</span>
            </li>
            <li className={summary.withQr === summary.total ? "summary__ok" : "summary__bad"}>
              <strong>{summary.withQr === summary.total ? "✔ " : "✖ "}{summary.withQr}</strong>
              <span>con QR</span>
            </li>
          </ul>

          <div className="generate">
            {pending > 0 ? (
              <button type="button" className="btn btn--primary" onClick={generateAll} disabled={busy || archived}>
                {busy ? "Generando…" : `Generar códigos y QR (${pending} ${pending === 1 ? "pendiente" : "pendientes"})`}
              </button>
            ) : (
              <p className="alert alert--ok" role="status">
                <span aria-hidden="true">✔</span> Todos los invitados tienen código y QR.
              </p>
            )}
            {archived && <p className="muted">El evento está archivado: restáuralo para generar códigos.</p>}
          </div>

          {summary.withQr > 0 && (
            <section className="card toolbar" aria-labelledby="download-title">
              <h2 id="download-title">Descargar QR</h2>
              <p className="muted">Cada archivo se llama código_apellido_nombre.png y es de alta resolución (1024 × 1024 px) con margen blanco.</p>
              <label className="check">
                <input type="checkbox" checked={content === "credential"} onChange={(e) => setContent(e.target.checked ? "credential" : "qr")} />
                En el ZIP, incluir la credencial completa (no solo el QR)
              </label>
              <label className="check">
                <input type="checkbox" checked={allPageSelected} onChange={togglePage} disabled={downloadable.length === 0} />
                Seleccionar los de esta página
              </label>
              <div className="form__actions">
                <button type="button" className="btn btn--primary" onClick={() => startZip([...selected])} disabled={selected.size === 0 || zipBusy}>
                  Descargar seleccionados ({selected.size})
                </button>
                <button type="button" className="btn btn--primary" onClick={() => startZip(null)} disabled={zipBusy}>
                  Descargar todos ({summary.withQr})
                </button>
                {selected.size > 0 && (
                  <button type="button" className="btn btn--secondary" onClick={() => setSelected(new Set())}>
                    Quitar selección
                  </button>
                )}
              </div>

              {job?.status === "running" && (
                <div role="status" className="progress" aria-live="polite">
                  <p>
                    Preparando el ZIP: {job.done} de {job.total} QR ({percent} %)
                  </p>
                  <progress max={job.total} value={job.done} aria-label="Avance del ZIP" />
                  <p className="muted">Puedes seguir usando la página; la descarga empezará sola.</p>
                </div>
              )}
              {job?.status === "done" && (
                <div className="alert alert--ok" role="status">
                  <span aria-hidden="true">✔</span>
                  <div>
                    <p className="alert__title">
                      ZIP listo: {job.total} QR{job.size ? ` (${formatBytes(job.size)})` : ""}.
                    </p>
                    {job.skipped > 0 && <p>Se omitieron {job.skipped} invitados sin QR generado.</p>}
                    <p>
                      Si la descarga no empezó,{" "}
                      <a href={`/api/qr-zip/${job.id}/download`} download>
                        Descargar ZIP
                      </a>
                      .
                    </p>
                  </div>
                </div>
              )}
              {job?.status === "failed" && (
                <p className="alert alert--error" role="alert">
                  <span aria-hidden="true">✖</span> {job.error ?? "No se pudo generar el ZIP. Inténtalo de nuevo."}
                </p>
              )}
            </section>
          )}

          <ul className="qr-grid">
            {data.guests.map((g) => (
              <li key={g.id} className="card qr-card">
                <div className="qr-card__img">
                  {g.code && g.qrGeneratedAt ? (
                    <img
                      src={`/api/guests/${g.id}/qr.png?size=${QR_IMAGE_SIZE}&v=${encodeURIComponent(g.qrGeneratedAt)}`}
                      alt={`Código QR de ${g.firstName} ${g.lastName}`}
                      width={160}
                      height={160}
                      loading="lazy"
                    />
                  ) : (
                    <div className="qr-card__empty">✖ Sin QR</div>
                  )}
                </div>
                <div className="qr-card__info">
                  <strong className="qr-card__name">
                    {g.lastName}, {g.firstName}
                  </strong>
                  {g.code ? (
                    <p className="code">
                      <span className="visually-hidden">Código: </span>
                      {g.code}
                    </p>
                  ) : (
                    <p className="muted">✖ Sin código</p>
                  )}
                  <p className="muted">
                    {g.totalPasses} {g.totalPasses === 1 ? "pase" : "pases"}
                  </p>
                  {g.code && g.qrGeneratedAt && (
                    <>
                      <label className="check">
                        <input type="checkbox" checked={selected.has(g.id)} onChange={() => toggle(g.id)} aria-label={`Seleccionar a ${g.firstName} ${g.lastName}`} />
                        Seleccionar
                      </label>
                      <a href={`/api/guests/${g.id}/qr/download`} download className="btn btn--secondary" aria-label={`Descargar PNG de ${g.firstName} ${g.lastName}`}>
                        Descargar PNG
                      </a>
                      <a href={`/api/guests/${g.id}/credential.png?download=1`} download className="btn btn--secondary" aria-label={`Descargar credencial de ${g.firstName} ${g.lastName}`}>
                        Credencial PNG
                      </a>
                    </>
                  )}
                  {g.code && !archived && (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={() => regenerate(g)}
                      disabled={regenerating !== null}
                      aria-label={`Regenerar QR de ${g.firstName} ${g.lastName}`}
                    >
                      {regenerating === g.id ? "Regenerando…" : "Regenerar QR"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {lastPage > 1 && (
            <nav className="pager" aria-label="Páginas de invitados">
              <button type="button" className="btn btn--secondary" onClick={() => setPage((p) => p - 1)} disabled={data.page <= 1}>
                Anterior
              </button>
              <span>
                Página {data.page} de {lastPage}
              </span>
              <button type="button" className="btn btn--secondary" onClick={() => setPage((p) => p + 1)} disabled={data.page >= lastPage}>
                Siguiente
              </button>
            </nav>
          )}
        </>
      )}

      <p>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </p>
    </>
  );
}
