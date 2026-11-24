import { useEffect, useState, type ChangeEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type EventItem, type ImportReport } from "./api";
import { useErrorHandler } from "./hooks";

interface Props {
  onSessionExpired: () => void;
}

const MAX_BYTES = 5 * 1024 * 1024;
const PREVIEW_LIMIT = 50;

interface Done {
  imported: number;
  skipped: number;
  totalPasses: number;
}

/** Importar invitados a un evento desde Excel/CSV: plantilla, vista previa, reporte y confirmación. */
export function ImportPage({ onSessionExpired }: Props) {
  const { id } = useParams();
  const handle = useErrorHandler(onSessionExpired);

  const [event, setEvent] = useState<EventItem | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0); // cambia para vaciar el selector de archivo
  const [report, setReport] = useState<ImportReport | null>(null);
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);

  useEffect(() => {
    let active = true;
    api<{ event: EventItem }>(`/events/${id}`)
      .then(({ event }) => active && setEvent(event))
      .catch((err) => active && setLoadError(handle(err) || null));
    return () => {
      active = false;
    };
  }, [id, handle]);

  function reset() {
    setFile(null);
    setReport(null);
    setError(null);
    setDone(null);
    setFileKey((k) => k + 1);
  }

  function pickFile(e: ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null;
    setReport(null);
    setDone(null);
    setError(null);
    if (!picked) {
      setFile(null);
      return;
    }
    // Revisión rápida en el navegador; el servidor vuelve a validar todo
    if (!/\.(xlsx|csv)$/i.test(picked.name)) {
      setFile(null);
      setError("Formato no admitido. Sube un archivo .xlsx (Excel) o .csv.");
      return;
    }
    if (picked.size > MAX_BYTES) {
      setFile(null);
      setError("El archivo supera el tamaño máximo de 5 MB.");
      return;
    }
    setFile(picked);
  }

  function formData(f: File) {
    const form = new FormData();
    form.append("file", f);
    return form;
  }

  async function review() {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const res = await api<{ fileName: string; report: ImportReport }>(`/events/${id}/import/preview`, { method: "POST", body: formData(file) });
      setReport(res.report);
      setFileName(res.fileName);
    } catch (err) {
      setError(handle(err) || null);
    } finally {
      setBusy(false);
    }
  }

  async function confirmImport() {
    if (!file || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<Done>(`/events/${id}/import`, { method: "POST", body: formData(file) });
      setDone(res);
      setReport(null);
      setFile(null);
      setFileKey((k) => k + 1);
    } catch (err) {
      setError(handle(err) || null);
    } finally {
      setBusy(false);
    }
  }

  if (loadError) {
    return (
      <>
        <h1>Importar invitados</h1>
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {loadError}
        </p>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </>
    );
  }
  if (!event) return <p>Cargando evento…</p>;

  if (event.status === "ARCHIVED") {
    return (
      <>
        <h1>Importar invitados</h1>
        <p className="alert alert--warn" role="status">
          <span aria-hidden="true">!</span> Este evento está archivado. Restáuralo para poder importar invitados.
        </p>
        <Link to="/eventos" className="btn btn--secondary">
          Volver a eventos
        </Link>
      </>
    );
  }

  return (
    <>
      <h1>Importar invitados</h1>
      <p className="subtitle">Evento: {event.name}</p>

      {done && (
        <section className="alert alert--ok" role="status" aria-label="Resultado de la importación">
          <span aria-hidden="true">✔</span>
          <div>
            <p className="alert__title">
              Se importaron {done.imported} {done.imported === 1 ? "invitado" : "invitados"} ({done.totalPasses} {done.totalPasses === 1 ? "pase" : "pases"}).
            </p>
            {done.skipped > 0 && <p>Se omitieron {done.skipped} filas con errores.</p>}
            <p>Cada invitado ya tiene su código de 10 dígitos. Genera los QR desde «Códigos y QR».</p>
          </div>
        </section>
      )}

      <section className="card step" aria-labelledby="step1">
        <h2 id="step1">1. Descarga la plantilla</h2>
        <p>Llénala con tu lista y guárdala. Trae las columnas que el sistema necesita y una hoja de instrucciones.</p>
        <a href="/api/import-template" download className="btn btn--secondary">
          Descargar plantilla de Excel
        </a>
      </section>

      <section className="card step" aria-labelledby="step2">
        <h2 id="step2">2. Sube tu archivo</h2>
        <label htmlFor="import-file">Archivo de invitados (.xlsx o .csv, máximo 5 MB)</label>
        <input key={fileKey} id="import-file" type="file" accept=".xlsx,.csv" onChange={pickFile} />
        {error && (
          <p className="alert alert--error" role="alert">
            <span aria-hidden="true">✖</span> {error}
          </p>
        )}
        <button type="button" className="btn btn--primary" onClick={review} disabled={!file || busy}>
          {busy && !report ? "Revisando…" : "Revisar archivo"}
        </button>
      </section>

      {report && (
        <ReportView
          report={report}
          fileName={fileName}
          busy={busy}
          onConfirm={confirmImport}
          onCancel={reset}
        />
      )}

      {done && (
        <div className="form__actions">
          <button type="button" className="btn btn--secondary" onClick={reset}>
            Importar otro archivo
          </button>
          <Link to={`/eventos/${id}/codigos`} className="btn btn--primary">
            Ver códigos y QR
          </Link>
          <Link to="/eventos" className="btn btn--secondary">
            Volver a eventos
          </Link>
        </div>
      )}
    </>
  );
}

function ReportView({
  report,
  fileName,
  busy,
  onConfirm,
  onCancel,
}: {
  report: ImportReport;
  fileName: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const noData = report.totalRows === 0;
  return (
    <section className="card step" aria-labelledby="step3">
      <h2 id="step3">3. Revisa y confirma</h2>
      <p className="muted">
        Archivo: <strong>{fileName}</strong>
      </p>

      {noData ? (
        <p className="alert alert--warn" role="status">
          <span aria-hidden="true">!</span> El archivo no tiene filas con datos. Llena la plantilla desde la fila 2.
        </p>
      ) : (
        <ul className="summary" aria-label="Resumen de la revisión">
          <li>
            <strong>{report.totalRows}</strong>
            <span>filas leídas</span>
          </li>
          <li className="summary__ok">
            <strong>✔ {report.validRows}</strong>
            <span>{report.validRows === 1 ? "fila válida" : "filas válidas"}</span>
          </li>
          <li className={report.invalidRows > 0 ? "summary__bad" : undefined}>
            <strong>{report.invalidRows > 0 ? "✖ " : ""}{report.invalidRows}</strong>
            <span>{report.invalidRows === 1 ? "fila con errores" : "filas con errores"}</span>
          </li>
          <li>
            <strong>{report.totalPasses}</strong>
            <span>pases a registrar</span>
          </li>
        </ul>
      )}

      {report.emptyRows.length > 0 && (
        <p className="alert alert--info" role="status">
          <span aria-hidden="true">i</span> Se ignoraron {report.emptyRows.length} {report.emptyRows.length === 1 ? "fila vacía" : "filas vacías"} (fila{" "}
          {report.emptyRows.slice(0, 10).join(", ")}
          {report.emptyRows.length > 10 ? "…" : ""}).
        </p>
      )}

      {report.issues.length > 0 && (
        <>
          <h3>Errores por corregir</h3>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Fila</th>
                  <th scope="col">Columna</th>
                  <th scope="col">Problema</th>
                </tr>
              </thead>
              <tbody>
                {report.issues.map((i, n) => (
                  <tr key={n}>
                    <td>{i.row}</td>
                    <td>{i.column}</td>
                    <td>✖ {i.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.issuesTruncated && (
            <p className="muted">Se muestran los primeros {report.issues.length} errores. Corrige estos y vuelve a revisar el archivo.</p>
          )}
          <p className="muted">Los números de fila son los de tu hoja de Excel.</p>
        </>
      )}

      {report.preview.length > 0 && (
        <>
          <h3>Vista previa</h3>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Fila</th>
                  <th scope="col">Nombres</th>
                  <th scope="col">Apellidos</th>
                  <th scope="col">Correo</th>
                  <th scope="col">Teléfono</th>
                  <th scope="col">Pases</th>
                  <th scope="col">Estado</th>
                </tr>
              </thead>
              <tbody>
                {report.preview.map((r) => (
                  <tr key={r.row} className={r.ok ? undefined : "row--bad"}>
                    <td>{r.row}</td>
                    <td>{r.firstName}</td>
                    <td>{r.lastName}</td>
                    <td>{r.email}</td>
                    <td>{r.phone}</td>
                    <td>{r.passes}</td>
                    <td>{r.ok ? "✔ Válida" : "✖ Con error"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.totalRows > PREVIEW_LIMIT && (
            <p className="muted">Mostrando las primeras {PREVIEW_LIMIT} de {report.totalRows} filas.</p>
          )}
        </>
      )}

      <div className="form__actions">
        <button type="button" className="btn btn--primary" onClick={onConfirm} disabled={busy || report.validRows === 0}>
          {busy
            ? "Importando…"
            : report.invalidRows > 0
              ? `Importar solo las ${report.validRows} filas válidas`
              : `Importar ${report.validRows} ${report.validRows === 1 ? "invitado" : "invitados"}`}
        </button>
        <button type="button" className="btn btn--secondary" onClick={onCancel} disabled={busy}>
          Cancelar
        </button>
      </div>
      {report.validRows === 0 && !noData && (
        <p className="muted">No hay filas válidas para importar. Corrige el archivo y vuelve a revisarlo.</p>
      )}
    </section>
  );
}
