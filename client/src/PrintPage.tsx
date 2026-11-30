import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { api, type EventItem, type GuestItem, type GuestList, type ZipJob } from "./api";
import { POLL_MS, printFile } from "./download";
import { formatBytes } from "./format";
import { useErrorHandler } from "./hooks";

interface Props {
  onSessionExpired: () => void;
}

type Design = "full" | "grid8" | "card";
const DESIGNS: { value: Design; label: string }[] = [
  { value: "grid8", label: "8 por hoja A4" },
  { value: "full", label: "Una por hoja A4" },
  { value: "card", label: "Tarjeta de 85 × 54 mm" },
];
const PREVIEW = 4;

/** Qué se va a imprimir: invitados elegidos, o los que cumplen una búsqueda y un filtro. */
interface Selection {
  guestIds?: string[];
  q?: string;
  status?: string;
}

/** Impresión de credenciales (HU-31, HU-10b): diseño, vista previa, PDF e impresión. */
export function PrintPage({ onSessionExpired }: Props) {
  const { id } = useParams();
  const selection = (useLocation().state as Selection | null) ?? {};
  const selectionKey = JSON.stringify(selection);
  const handle = useErrorHandler(onSessionExpired);

  const [event, setEvent] = useState<EventItem | null>(null);
  const [sample, setSample] = useState<{ guests: GuestItem[]; total: number } | null>(null);
  const [design, setDesign] = useState<Design>("grid8");
  const [job, setJob] = useState<ZipJob | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const chosen = JSON.parse(selectionKey) as Selection;
    const loadSample = async () => {
      if (chosen.guestIds) {
        const guests = await Promise.all(chosen.guestIds.slice(0, PREVIEW).map(async (g) => (await api<{ guest: GuestItem }>(`/guests/${g}`)).guest));
        return { guests, total: chosen.guestIds.length };
      }
      const params = new URLSearchParams({ page: "1", pageSize: String(PREVIEW) });
      if (chosen.q) params.set("q", chosen.q);
      if (chosen.status && chosen.status !== "all") params.set("status", chosen.status);
      const list = await api<GuestList>(`/events/${id}/guests?${params}`);
      return { guests: list.guests, total: list.total };
    };
    Promise.all([api<{ event: EventItem }>(`/events/${id}`), loadSample()])
      .then(([e, s]) => {
        if (!active) return;
        setEvent(e.event);
        setSample(s);
      })
      .catch((err) => active && setError(handle(err) || null));
    return () => {
      active = false;
    };
  }, [id, selectionKey, handle]);

  const running = job?.status === "running";
  useEffect(() => {
    if (!job || job.status !== "running") return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await api<{ job: ZipJob }>(`/jobs/${job.id}`);
        if (active) setJob({ ...res.job });
      } catch (err) {
        if (!active) return;
        setJob(null);
        setError(handle(err) || null);
      }
    }, POLL_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [job, handle]);

  async function generate() {
    if (starting || running) return;
    setStarting(true);
    setError(null);
    setNotice(null);
    setJob(null);
    try {
      const res = await api<{ job: ZipJob }>(`/events/${id}/credentials`, { method: "POST", body: { design, ...selection } });
      setJob(res.job);
    } catch (err) {
      setError(handle(err) || null);
    } finally {
      setStarting(false);
    }
  }

  async function print() {
    if (!job) return;
    setError(null);
    try {
      const { recorded } = await api<{ recorded: number }>(`/jobs/${job.id}/printed`, { method: "POST" });
      setNotice(`Se registró la impresión de ${recorded} ${recorded === 1 ? "credencial" : "credenciales"}.`);
      printFile(`/api/jobs/${job.id}/download?inline=1`);
    } catch (err) {
      setError(handle(err) || null);
    }
  }

  const back = (
    <Link to={`/eventos/${id}/invitados`} className="btn btn--secondary">
      Volver a invitados
    </Link>
  );
  if ((!event || !sample) && error) {
    return (
      <>
        <h1>Imprimir credenciales</h1>
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
        {back}
      </>
    );
  }
  if (!event || !sample) return <p>Cargando…</p>;

  return (
    <>
      <h1>Imprimir credenciales</h1>
      <p className="subtitle">Evento: {event.name}</p>
      <p>
        <strong>{sample.total}</strong> {sample.total === 1 ? "invitado seleccionado" : "invitados seleccionados"}. Los desactivados o sin código no se imprimen.
      </p>

      <section className="card step" aria-labelledby="design-title">
        <h2 id="design-title">1. Elige el diseño</h2>
        <fieldset className="designs">
          <legend className="visually-hidden">Diseño de la credencial</legend>
          {DESIGNS.map((d) => (
            <label key={d.value} className="check">
              <input
                type="radio"
                name="design"
                checked={design === d.value}
                onChange={() => {
                  setDesign(d.value);
                  setJob(null);
                  setNotice(null);
                }}
              />
              {d.label}
            </label>
          ))}
        </fieldset>
      </section>

      <section className="card step" aria-labelledby="preview-title">
        <h2 id="preview-title">2. Vista previa</h2>
        <ul className="preview">
          {sample.guests
            .filter((g) => g.code && g.active)
            .map((g) => (
              <li key={g.id}>
                <img src={`/api/guests/${g.id}/credential.png?design=${design}`} alt={`Vista previa de la credencial de ${g.firstName} ${g.lastName}`} />
              </li>
            ))}
        </ul>
        {sample.total > sample.guests.length && <p className="muted">Se muestran {sample.guests.length} de {sample.total}.</p>}
      </section>

      <section className="card step" aria-labelledby="pdf-title">
        <h2 id="pdf-title">3. Genera e imprime</h2>
        <button type="button" className="btn btn--primary" onClick={generate} disabled={starting || running || sample.total === 0}>
          Generar PDF
        </button>
        {running && job && (
          <div role="status" className="progress">
            <p>
              Preparando el PDF: {job.done} de {job.total} credenciales
            </p>
            <progress max={job.total} value={job.done} aria-label="Avance del PDF" />
          </div>
        )}
        {job?.status === "done" && (
          <>
            <p className="alert alert--ok" role="status">
              <span aria-hidden="true">✔</span> PDF listo: {job.total} {job.total === 1 ? "credencial" : "credenciales"}
              {job.size ? ` (${formatBytes(job.size)})` : ""}.{job.skipped > 0 ? ` Se omitieron ${job.skipped}.` : ""}
            </p>
            <div className="form__actions">
              <button type="button" className="btn btn--primary" onClick={print}>
                Imprimir
              </button>
              <a href={`/api/jobs/${job.id}/download`} download className="btn btn--secondary">
                Guardar como PDF
              </a>
              <a href={`/api/jobs/${job.id}/download?inline=1`} target="_blank" rel="noopener" className="btn btn--secondary">
                Abrir PDF
              </a>
            </div>
            <p className="muted">Imprime al 100 % (sin «ajustar a la página») para respetar las medidas. «Imprimir» queda registrado.</p>
          </>
        )}
        {job?.status === "failed" && (
          <p className="alert alert--error" role="alert">
            <span aria-hidden="true">✖</span> {job.error}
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
      </section>
      <p>{back}</p>
    </>
  );
}
