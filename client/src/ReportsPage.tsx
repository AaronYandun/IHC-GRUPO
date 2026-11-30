import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "./api";
import { printFile } from "./download";
import { formatDateTime, fromDateTimeInput } from "./format";
import { useErrorHandler } from "./hooks";
import { RESULT_TEXT } from "./ScanTable";

type ReportType = "attendance" | "history" | "guests" | "summary";
const TYPES: { value: ReportType; label: string }[] = [
  { value: "attendance", label: "Asistencia" },
  { value: "history", label: "Historial de escaneos" },
  { value: "guests", label: "Listado con códigos" },
  { value: "summary", label: "Resumen del panel" },
];

interface Report {
  title: string;
  eventName: string;
  eventInfo: string;
  generatedAt: string;
  filters: string[];
  sections: { title: string; columns: { header: string }[]; rows: string[][]; total: number }[];
}

/** Reportes (HU-24) con vista de impresión, PDF y Excel (HU-30). */
export function ReportsPage({ onSessionExpired }: { onSessionExpired: () => void }) {
  const { id } = useParams();
  const handle = useErrorHandler(onSessionExpired);
  const [type, setType] = useState<ReportType>("attendance");
  const [filter, setFilter] = useState({ result: "", from: "", to: "", status: "" });
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  const params = new URLSearchParams();
  if (type === "history") {
    if (filter.result) params.set("result", filter.result);
    const from = fromDateTimeInput(filter.from);
    const to = fromDateTimeInput(filter.to);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
  }
  if (type === "guests" && filter.status) params.set("status", filter.status);
  const query = params.toString();
  const base = `/events/${id}/reports/${type}`;
  const fileUrl = (format: "pdf" | "xlsx", inline = false) => {
    const q = new URLSearchParams(query);
    if (inline) q.set("inline", "1");
    return `/api${base}/${format}${q.size ? `?${q}` : ""}`;
  };

  useEffect(() => {
    let active = true;
    setReport(null);
    api<Report>(`${base}${query ? `?${query}` : ""}`)
      .then((r) => {
        if (!active) return;
        setReport(r);
        setError(null);
      })
      .catch((err) => active && setError(handle(err) || null));
    return () => {
      active = false;
    };
  }, [base, query, handle]);

  return (
    <>
      <div className="no-print">
        <h1>Reportes</h1>
        <div className="filters">
          <label htmlFor="r-type">Reporte</label>
          <select id="r-type" value={type} onChange={(e) => setType(e.target.value as ReportType)}>
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
          {type === "history" && (
            <>
              <label htmlFor="r-result">Resultado</label>
              <select id="r-result" value={filter.result} onChange={(e) => setFilter({ ...filter, result: e.target.value })}>
                <option value="">Todos</option>
                {Object.entries(RESULT_TEXT).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <label htmlFor="r-from">Desde</label>
              <input id="r-from" type="datetime-local" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} />
              <label htmlFor="r-to">Hasta</label>
              <input id="r-to" type="datetime-local" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} />
            </>
          )}
          {type === "guests" && (
            <>
              <label htmlFor="r-status">Invitados</label>
              <select id="r-status" value={filter.status} onChange={(e) => setFilter({ ...filter, status: e.target.value })}>
                <option value="">Todos</option>
                <option value="entered">Ya ingresaron</option>
                <option value="not_entered">No han ingresado</option>
                <option value="inactive">Inactivos</option>
              </select>
            </>
          )}
        </div>
        <div className="form__actions">
          <button type="button" className="btn btn--primary" disabled={!report} onClick={() => printFile(fileUrl("pdf", true))}>
            Imprimir
          </button>
          <a href={fileUrl("pdf")} download className="btn btn--secondary">
            Guardar como PDF
          </a>
          <a href={fileUrl("xlsx")} download className="btn btn--secondary">
            Descargar Excel
          </a>
          <Link to={`/eventos/${id}/panel`} className="btn btn--secondary">
            Volver al panel
          </Link>
        </div>
      </div>

      {error && (
        <p className="alert alert--error" role="alert">
          <span aria-hidden="true">✖</span> {error}
        </p>
      )}
      {!report && !error && <p>Cargando reporte…</p>}
      {report && (
        <article className="report" aria-label="Vista de impresión">
          <header>
            <h2>{report.eventName}</h2>
            <p>
              <strong>{report.title}</strong>
            </p>
            <p className="muted">{report.eventInfo}</p>
            <p className="muted">Generado: {formatDateTime(report.generatedAt)}</p>
            <p className="muted">Filtros: {report.filters.join(" · ") || "ninguno"}</p>
          </header>
          {report.sections.map((s) => (
            <section key={s.title}>
              <h3>{s.title}</h3>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      {s.columns.map((c) => (
                        <th key={c.header} scope="col">
                          {c.header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {s.rows.map((row, i) => (
                      <tr key={i}>
                        {row.map((cell, j) => (
                          <td key={j}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {s.total === 0 && <p className="muted">Sin registros.</p>}
              {s.total > s.rows.length && (
                <p className="muted">
                  Aquí se muestran {s.rows.length} de {s.total}; el PDF y el Excel incluyen todos.
                </p>
              )}
            </section>
          ))}
        </article>
      )}
    </>
  );
}
