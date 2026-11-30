import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, type EmailJob, type EventItem, type GuestItem, type GuestList } from "./api";
import { POLL_MS } from "./download";
import { formatDateTime } from "./format";
import { useErrorHandler } from "./hooks";

interface Props {
  onSessionExpired: () => void;
}

const PAGE_SIZE = 20;
const SEARCH_DELAY_MS = 300; // se espera a que la persona deje de escribir

type Filter = "all" | "entered" | "not_entered" | "inactive" | "unprinted";

const fullName = (g: GuestItem) => `${g.firstName} ${g.lastName}`;

/** Invitados de un evento (HU-07) y exportación a Excel (HU-11). */
export function GuestsPage({ onSessionExpired }: Props) {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const handle = useErrorHandler(onSessionExpired);

  const [event, setEvent] = useState<EventItem | null>(null);
  const [data, setData] = useState<GuestList | null>(null);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState({ q: "", status: "all" as Filter, page: 1 });
  const [error, setError] = useState<string | null>(null);
  // Mensaje que dejó el formulario (por ejemplo, "Invitado agregado")
  const [notice, setNotice] = useState<string | null>((location.state as { notice?: string } | null)?.notice ?? null);
  const [confirming, setConfirming] = useState<string | null>(null); // invitado que se va a eliminar
  const [busy, setBusy] = useState(false);
  // Invitados marcados para imprimir (se conservan al cambiar de página)
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const request = useRef(0); // para ignorar respuestas de búsquedas anteriores
  const [reissuing, setReissuing] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [mailJob, setMailJob] = useState<EmailJob | null>(null);

  useEffect(() => {
    if (location.state) navigate(location.pathname, { replace: true, state: null });
  }, [location.state, location.pathname, navigate]);

  useEffect(() => {
    let active = true;
    api<{ event: EventItem }>(`/events/${id}`)
      .then(({ event }) => active && setEvent(event))
      .catch((err) => active && setError(handle(err) || null));
    return () => {
      active = false;
    };
  }, [id, handle]);

  // La búsqueda se aplica un momento después de dejar de escribir y vuelve a la página 1
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery((prev) => (prev.q === search.trim() ? prev : { ...prev, q: search.trim(), page: 1 }));
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const load = useCallback(async () => {
    const turn = ++request.current;
    const params = new URLSearchParams({ page: String(query.page), pageSize: String(PAGE_SIZE) });
    if (query.q) params.set("q", query.q);
    if (query.status !== "all") params.set("status", query.status);
    try {
      const list = await api<GuestList>(`/events/${id}/guests?${params}`);
      if (turn !== request.current) return;
      // Si la página quedó vacía (por ejemplo, al eliminar el último), se retrocede
      if (list.guests.length === 0 && list.page > 1) setQuery((prev) => ({ ...prev, page: prev.page - 1 }));
      else setData(list);
    } catch (err) {
      if (turn === request.current) setError(handle(err) || null);
    }
  }, [id, query, handle]);

  useEffect(() => {
    void load();
  }, [load]);

  // Avance del envío de correos
  useEffect(() => {
    if (!mailJob || mailJob.status !== "running") return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const { job } = await api<{ job: EmailJob }>(`/email-jobs/${mailJob.id}`);
        if (!active) return;
        setMailJob({ ...job });
        if (job.status === "done") await load();
      } catch (err) {
        if (!active) return;
        setMailJob(null);
        setError(handle(err) || null);
      }
    }, POLL_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [mailJob, handle, load]);

  async function sendMail(body: { guestIds?: string[]; onlyPending?: boolean }) {
    setError(null);
    setNotice(null);
    setMailJob(null);
    try {
      const { job } = await api<{ job: EmailJob }>(`/events/${id}/emails`, { method: "POST", body });
      setMailJob(job);
    } catch (err) {
      setError(handle(err) || null);
    }
  }

  async function reissue(g: GuestItem) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { guest } = await api<{ guest: GuestItem }>(`/guests/${g.id}/reissue`, { method: "POST", body: { reason } });
      setNotice(`Código reemitido para ${fullName(g)}. El nuevo es ${guest.code}; el anterior ya no es válido. Imprime o envía la credencial nueva.`);
      setReissuing(null);
      setReason("");
      await load();
    } catch (err) {
      setError(handle(err) || null);
    } finally {
      setBusy(false);
    }
  }

  /** Ejecuta un cambio sobre un invitado, informa y recarga. */
  async function change(work: () => Promise<unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await work();
      setNotice(done);
      await load();
    } catch (err) {
      setError(handle(err) || null);
      await load(); // por si el invitado cambió mientras tanto (p. ej. acaba de ingresar)
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  }

  const print = (state: object) => navigate(`/eventos/${id}/imprimir`, { state });
  const toggle = (guestId: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(guestId)) next.add(guestId);
      return next;
    });

  const setActive = (g: GuestItem, active: boolean) =>
    change(
      () => api(`/guests/${g.id}`, { method: "PATCH", body: { active } }),
      active ? `Se activó a ${fullName(g)}.` : `Se desactivó a ${fullName(g)}: su código ya no permite ingresar.`,
    );

  const remove = (g: GuestItem) => change(() => api(`/guests/${g.id}`, { method: "DELETE" }), `Se eliminó a ${fullName(g)}.`);

  // Si no se pudo cargar el evento o la lista, se dice por qué (no se queda en "Cargando…")
  if ((!event || !data) && error) {
    return (
      <>
        <h1>Invitados</h1>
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

  const archived = event.status === "ARCHIVED";
  const { summary } = data;
  const lastPage = Math.max(1, Math.ceil(data.total / data.pageSize));
  const filtering = query.q !== "" || query.status !== "all";

  return (
    <>
      <h1>Invitados</h1>
      <p className="subtitle">Evento: {event.name}</p>

      {archived && (
        <p className="alert alert--warn" role="status">
          <span aria-hidden="true">!</span> El evento está archivado: puedes consultar y exportar, pero no modificar.
        </p>
      )}

      <div className="form__actions">
        {!archived && (
          <Link to={`/eventos/${event.id}/invitados/nuevo`} className="btn btn--primary">
            Agregar invitado
          </Link>
        )}
        <a href={`/api/events/${event.id}/export.xlsx`} download className="btn btn--secondary">
          Exportar a Excel
        </a>
        {!archived && (
          <>
            <Link to={`/eventos/${event.id}/importar`} className="btn btn--secondary">
              Importar lista
            </Link>
            <Link to={`/eventos/${event.id}/codigos`} className="btn btn--secondary">
              Códigos y QR
            </Link>
          </>
        )}
      </div>

      <ul className="summary" aria-label="Resumen de invitados">
        <li>
          <strong>{summary.total}</strong>
          <span>{summary.total === 1 ? "invitado" : "invitados"}</span>
        </li>
        <li>
          <strong>{summary.entered}</strong>
          <span>ya ingresaron</span>
        </li>
        <li>
          <strong>{summary.total - summary.entered}</strong>
          <span>sin ingresar</span>
        </li>
        <li>
          <strong>{summary.inactive}</strong>
          <span>{summary.inactive === 1 ? "inactivo" : "inactivos"}</span>
        </li>
      </ul>

      <div className="filters" role="search">
        <label htmlFor="guest-search">Buscar por nombre, correo, teléfono o código</label>
        <input id="guest-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={100} />
        <label htmlFor="guest-filter">Mostrar</label>
        <select id="guest-filter" value={query.status} onChange={(e) => setQuery((prev) => ({ ...prev, status: e.target.value as Filter, page: 1 }))}>
          <option value="all">Todos</option>
          <option value="entered">Ya ingresaron</option>
          <option value="not_entered">No han ingresado</option>
          <option value="inactive">Inactivos</option>
          <option value="unprinted">Pendientes de imprimir</option>
        </select>
      </div>

      {summary.total > 0 && (
        <div className="form__actions" role="group" aria-label="Imprimir credenciales">
          <button type="button" className="btn btn--secondary" disabled={selected.size === 0} onClick={() => print({ guestIds: [...selected] })}>
            Imprimir seleccionados ({selected.size})
          </button>
          <button type="button" className="btn btn--secondary" disabled={data.total === 0} onClick={() => print({ q: query.q, status: query.status })}>
            {filtering ? "Imprimir los del filtro" : "Imprimir todos"} ({data.total})
          </button>
        </div>
      )}

      {summary.total > 0 && !archived && (
        <div className="form__actions" role="group" aria-label="Enviar por correo">
          <button type="button" className="btn btn--secondary" disabled={selected.size === 0 || mailJob?.status === "running"} onClick={() => sendMail({ guestIds: [...selected] })}>
            Enviar correo a seleccionados ({selected.size})
          </button>
          <button type="button" className="btn btn--secondary" disabled={mailJob?.status === "running"} onClick={() => sendMail({ onlyPending: true })}>
            Enviar correo a los pendientes
          </button>
        </div>
      )}
      {mailJob?.status === "running" && (
        <div role="status" className="progress">
          <p>
            Enviando correos: {mailJob.done} de {mailJob.total}
          </p>
          <progress max={mailJob.total} value={mailJob.done} aria-label="Avance del envío" />
        </div>
      )}
      {mailJob?.status === "done" && (
        <p className={mailJob.failed > 0 ? "alert alert--warn" : "alert alert--ok"} role="status">
          <span aria-hidden="true">{mailJob.failed > 0 ? "!" : "✔"}</span> Correos enviados: {mailJob.sent}. Fallidos: {mailJob.failed}. Omitidos: {mailJob.skipped}.
        </p>
      )}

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

      <p className="muted" aria-live="polite">
        {filtering ? `${data.total} ${data.total === 1 ? "resultado" : "resultados"}` : ""}
      </p>

      {data.total === 0 && (
        <p className="alert alert--info" role="status">
          <span aria-hidden="true">i</span>{" "}
          {filtering ? "Ningún invitado coincide con la búsqueda." : "Este evento todavía no tiene invitados. Agrega uno o importa una lista."}
        </p>
      )}

      <ul className="guest-list">
        {data.guests.map((g) => (
          <li key={g.id} className="card guest">
            <div className="guest__info">
              <strong className="guest__name">
                {g.lastName}, {g.firstName}
              </strong>
              {g.code && (
                <p className="code">
                  <span className="visually-hidden">Código: </span>
                  {g.code}
                </p>
              )}
              {(g.email || g.phone) && <p className="muted">{[g.email, g.phone].filter(Boolean).join(" · ")}</p>}
              <p>
                Pases disponibles: <strong>{g.remainingPasses}</strong> de {g.totalPasses}
              </p>
              <p className="guest__tags">
                <span className={g.active ? "tag tag--ok" : "tag tag--off"}>{g.active ? "✔ Activo" : "✖ Inactivo"}</span>
                <span className={g.entered ? "tag tag--ok" : "tag tag--warn"}>{g.entered ? "✔ Ya ingresó" : "○ Sin ingresar"}</span>
              </p>
              <p className="muted">
                {g.pendingPrint
                  ? "Pendiente de imprimir"
                  : `Impresa ${g.printCount} ${g.printCount === 1 ? "vez" : "veces"}${g.lastPrintedAt ? ` · última: ${formatDateTime(g.lastPrintedAt)} por ${g.lastPrintedBy}` : ""}`}
              </p>
              {g.email && (
                <p className="muted">
                  {g.emailStatus === "SENT" ? "✔ Correo enviado" : g.emailStatus === "FAILED" ? "✖ Falló el envío del correo" : "Correo sin enviar"}
                  {g.lastEmailAt ? ` (${formatDateTime(g.lastEmailAt)})` : ""}
                </p>
              )}
              {!archived && g.code && (
                <div className="guest__actions">
                  {g.email && g.active && (
                    <button type="button" className="btn btn--secondary" onClick={() => sendMail({ guestIds: [g.id] })} disabled={mailJob?.status === "running"} aria-label={`Enviar correo a ${fullName(g)}`}>
                      {g.emailStatus ? "Reenviar correo" : "Enviar correo"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => {
                      setReissuing(g.id);
                      setReason("");
                      setNotice(null);
                    }}
                    aria-label={`Reemitir código de ${fullName(g)}`}
                  >
                    Reemitir código
                  </button>
                </div>
              )}
              {reissuing === g.id && (
                <form
                  className="form"
                  aria-label={`Reemitir el código de ${fullName(g)}`}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void reissue(g);
                  }}
                >
                  <p className="alert alert--warn">
                    <span aria-hidden="true">!</span> El código actual dejará de servir de inmediato.
                  </p>
                  <label htmlFor={`reason-${g.id}`}>Motivo</label>
                  <input id={`reason-${g.id}`} type="text" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
                  <div className="form__actions">
                    <button type="submit" className="btn btn--danger" disabled={busy || reason.trim().length < 3}>
                      Confirmar nuevo código
                    </button>
                    <button type="button" className="btn btn--secondary" onClick={() => setReissuing(null)}>
                      Cancelar
                    </button>
                  </div>
                </form>
              )}
              {g.code && g.active && (
                <div className="guest__actions">
                  <label className="check">
                    <input type="checkbox" checked={selected.has(g.id)} onChange={() => toggle(g.id)} aria-label={`Seleccionar a ${fullName(g)}`} />
                    Seleccionar
                  </label>
                  <button type="button" className="btn btn--secondary" onClick={() => print({ guestIds: [g.id] })} aria-label={`Credencial de ${fullName(g)}`}>
                    Credencial
                  </button>
                </div>
              )}
            </div>

            {!archived &&
              (confirming === g.id ? (
                <div className="guest__confirm" role="alertdialog" aria-label={`Confirmar eliminación de ${fullName(g)}`}>
                  <p className="alert alert--warn">
                    <span aria-hidden="true">!</span> ¿Eliminar a {fullName(g)}? Esta acción no se puede deshacer.
                  </p>
                  <div className="form__actions">
                    <button type="button" className="btn btn--danger" onClick={() => remove(g)} disabled={busy}>
                      Sí, eliminar
                    </button>
                    <button type="button" className="btn btn--secondary" onClick={() => setConfirming(null)} disabled={busy}>
                      Cancelar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="guest__actions">
                  <Link to={`/eventos/${event.id}/invitados/${g.id}/editar`} className="btn btn--secondary" aria-label={`Editar a ${fullName(g)}`}>
                    Editar
                  </Link>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => setActive(g, !g.active)}
                    disabled={busy}
                    aria-label={`${g.active ? "Desactivar" : "Activar"} a ${fullName(g)}`}
                  >
                    {g.active ? "Desactivar" : "Activar"}
                  </button>
                  {g.entered ? (
                    <span className="muted">Ya ingresó: no se puede eliminar.</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      onClick={() => {
                        setNotice(null);
                        setError(null);
                        setConfirming(g.id);
                      }}
                      disabled={busy}
                      aria-label={`Eliminar a ${fullName(g)}`}
                    >
                      Eliminar
                    </button>
                  )}
                </div>
              ))}
          </li>
        ))}
      </ul>

      {lastPage > 1 && (
        <nav className="pager" aria-label="Páginas de invitados">
          <button type="button" className="btn btn--secondary" onClick={() => setQuery((p) => ({ ...p, page: p.page - 1 }))} disabled={data.page <= 1}>
            Anterior
          </button>
          <span>
            Página {data.page} de {lastPage}
          </span>
          <button type="button" className="btn btn--secondary" onClick={() => setQuery((p) => ({ ...p, page: p.page + 1 }))} disabled={data.page >= lastPage}>
            Siguiente
          </button>
        </nav>
      )}

      <p>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </p>
    </>
  );
}
