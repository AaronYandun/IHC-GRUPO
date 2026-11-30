import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { FONT_BOLD, FONT_REGULAR, formatDate } from "../credentials/layout.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { safeText } from "../guests/export.js";
import type { ListGuestsQuery } from "../guests/schemas.js";
import { guestFilter } from "../guests/service.js";
import { eventStats, findScans, RESULT_LABEL, type ScanFilter } from "./queries.js";

export type ReportType = "attendance" | "history" | "guests" | "summary";
export const REPORT_TYPES: ReportType[] = ["attendance", "history", "guests", "summary"];

export interface Section {
  title: string;
  /** `width` es proporcional dentro del ancho de la hoja. */
  columns: { header: string; width: number }[];
  rows: string[][];
}

export interface Report {
  title: string;
  eventName: string;
  eventInfo: string;
  generatedAt: Date;
  filters: string[];
  sections: Section[];
}

export type ReportFilter = ScanFilter & Partial<Pick<ListGuestsQuery, "q" | "status">>;

const STATUS_LABEL = { all: "", entered: "Ya ingresaron", not_entered: "No han ingresado", inactive: "Inactivos", unprinted: "Pendientes de imprimir" };

async function scanSection(prisma: PrismaClient, eventId: string, filter: ScanFilter, title: string): Promise<Section> {
  const scans = await findScans(prisma, eventId, filter);
  return {
    title: `${title} (${scans.length})`,
    columns: [
      { header: "Fecha y hora", width: 19 },
      { header: "Resultado", width: 22 },
      { header: "Invitado", width: 24 },
      { header: "Código", width: 15 },
      { header: "Pers.", width: 7 },
      { header: "Staff", width: 13 },
    ],
    rows: scans.map((s) => [
      formatDate(s.createdAt),
      s.revertedAt ? `Revertido por ${s.revertedBy} (${formatDate(s.revertedAt)}): ${s.revertReason}` : RESULT_LABEL[s.result],
      s.guestName ?? "—",
      s.code,
      String(s.persons),
      s.staff,
    ]),
  };
}

/** Reúne los datos de un reporte (HU-24, HU-30). */
export async function buildReport(prisma: PrismaClient, eventId: string, type: ReportType, filter: ReportFilter = {}): Promise<Report | null> {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { name: true, date: true, venue: true } });
  if (!event) return null;
  const base = { eventName: event.name, eventInfo: `${formatDate(event.date)} · ${event.venue}`, generatedAt: new Date() };

  const guestRows = async (query: Pick<ListGuestsQuery, "q" | "status">) =>
    prisma.guest.findMany({
      where: await guestFilter(prisma, eventId, query),
      select: { firstName: true, lastName: true, code: true, totalPasses: true, remainingPasses: true, active: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
    });

  if (type === "history") {
    const filters: string[] = [];
    if (filter.result) filters.push(`Resultado: ${RESULT_LABEL[filter.result]}`);
    if (filter.staffId) {
      const staff = await prisma.user.findUnique({ where: { id: filter.staffId }, select: { username: true } });
      filters.push(`Staff: ${staff?.username ?? "desconocido"}`);
    }
    if (filter.from) filters.push(`Desde: ${formatDate(filter.from)}`);
    if (filter.to) filters.push(`Hasta: ${formatDate(filter.to)}`);
    return { ...base, title: "Historial de escaneos", filters, sections: [await scanSection(prisma, eventId, filter, "Escaneos")] };
  }

  if (type === "guests") {
    const query = { q: filter.q ?? "", status: filter.status ?? ("all" as const) };
    const guests = await guestRows(query);
    const filters = [query.q ? `Búsqueda: ${query.q}` : "", STATUS_LABEL[query.status]].filter(Boolean);
    return {
      ...base,
      title: "Listado de invitados con códigos",
      filters,
      sections: [
        {
          title: `Invitados (${guests.length})`,
          columns: [
            { header: "Apellidos", width: 26 },
            { header: "Nombres", width: 24 },
            { header: "Código", width: 17 },
            { header: "Pases", width: 9 },
            { header: "Usados", width: 10 },
            { header: "Estado", width: 12 },
          ],
          rows: guests.map((g) => [g.lastName, g.firstName, g.code ?? "—", String(g.totalPasses), String(g.totalPasses - g.remainingPasses), g.active ? "Activo" : "Inactivo"]),
        },
      ],
    };
  }

  const stats = await eventStats(prisma, eventId);
  const summary: Section = {
    title: "Resumen",
    columns: [
      { header: "Indicador", width: 60 },
      { header: "Valor", width: 40 },
    ],
    rows: [
      ["Invitados", String(stats.guests)],
      ["Invitados que ingresaron", String(stats.guestsEntered)],
      ["Pases totales", String(stats.passes)],
      ["Pases consumidos", String(stats.consumed)],
      ["Pases pendientes", String(stats.pending)],
      ["Porcentaje de asistencia", `${stats.attendance.toLocaleString("es-EC")} %`],
      ["Intentos rechazados", String(stats.rejected)],
    ],
  };
  if (type === "summary") return { ...base, title: "Resumen del panel", filters: [], sections: [summary] };

  // Asistencia: quiénes ingresaron, quiénes no y los intentos rechazados
  const attendanceSection = (title: string, rows: Awaited<ReturnType<typeof guestRows>>): Section => ({
    title: `${title} (${rows.length})`,
    columns: [
      { header: "Apellidos", width: 30 },
      { header: "Nombres", width: 28 },
      { header: "Código", width: 18 },
      { header: "Ingresaron", width: 12 },
      { header: "Pases", width: 10 },
    ],
    rows: rows.map((g) => [g.lastName, g.firstName, g.code ?? "—", String(g.totalPasses - g.remainingPasses), String(g.totalPasses)]),
  });
  const [entered, absent, scans] = await Promise.all([
    guestRows({ q: "", status: "entered" }),
    guestRows({ q: "", status: "not_entered" }),
    findScans(prisma, eventId, {}),
  ]);
  const rejected = await scanSection(prisma, eventId, {}, "Intentos rechazados");
  rejected.rows = rejected.rows.filter((_, i) => scans[i]?.result !== "VALID");
  rejected.title = `Intentos rechazados (${rejected.rows.length})`;
  return { ...base, title: "Reporte de asistencia", filters: [], sections: [summary, attendanceSection("Ingresaron", entered), attendanceSection("No ingresaron", absent), rejected] };
}

/** PDF en A4 con encabezado y número de página en cada hoja; ninguna fila se parte (HU-30). */
export function reportPdf(report: Report): Promise<Buffer> {
  const margin = 36;
  const doc = new PDFDocument({ size: "A4", margin, bufferPages: true, info: { Title: `${report.title} - ${report.eventName}` } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.registerFont("regular", FONT_REGULAR);
  doc.registerFont("bold", FONT_BOLD);

  const width = doc.page.width - margin * 2;
  const bottom = () => doc.page.height - margin - 20; // espacio para el pie

  const pageHeader = () => {
    doc.fillColor("#000000").font("bold").fontSize(14).text(report.eventName, margin, margin, { width });
    doc.font("bold").fontSize(11).text(report.title, { width });
    doc.font("regular").fontSize(8.5).text(report.eventInfo, { width });
    doc.text(`Generado: ${formatDate(report.generatedAt)}`, { width });
    doc.text(`Filtros: ${report.filters.length ? report.filters.join(" · ") : "ninguno"}`, { width });
    doc.moveDown(0.8);
  };

  const rowHeight = (cells: string[], widths: number[], font: string) => {
    doc.font(font).fontSize(8.5);
    return Math.max(...cells.map((c, i) => doc.heightOfString(c || " ", { width: widths[i]! - 6 }))) + 6;
  };
  const drawRow = (cells: string[], widths: number[], font: string, fill?: string) => {
    const h = rowHeight(cells, widths, font);
    const y = doc.y;
    if (fill) doc.rect(margin, y, width, h).fill(fill);
    doc.fillColor("#000000").font(font).fontSize(8.5);
    let x = margin;
    cells.forEach((c, i) => {
      doc.text(c, x + 3, y + 3, { width: widths[i]! - 6, height: h });
      x += widths[i]!;
    });
    doc.moveTo(margin, y + h).lineTo(margin + width, y + h).lineWidth(0.4).strokeColor("#999999").stroke();
    doc.x = margin;
    doc.y = y + h;
  };

  pageHeader();
  for (const section of report.sections) {
    const total = section.columns.reduce((s, c) => s + c.width, 0);
    const widths = section.columns.map((c) => (c.width / total) * width);
    const headers = section.columns.map((c) => c.header);
    const heading = () => {
      doc.font("bold").fontSize(10).fillColor("#000000").text(section.title, margin, doc.y, { width });
      doc.moveDown(0.3);
      drawRow(headers, widths, "bold", "#e5e9f0");
    };
    // El título de la sección no queda solo al final de la hoja
    if (doc.y + 60 > bottom()) {
      doc.addPage();
      pageHeader();
    }
    heading();
    if (section.rows.length === 0) drawRow(["Sin registros", ...headers.slice(1).map(() => "")], widths, "regular");
    for (const row of section.rows) {
      if (doc.y + rowHeight(row, widths, "regular") > bottom()) {
        doc.addPage();
        pageHeader();
        heading(); // la cabecera de la tabla se repite en cada hoja
      }
      drawRow(row, widths, "regular");
    }
    doc.moveDown(1);
  }

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0; // permite escribir en el pie sin crear otra hoja
    doc.font("regular").fontSize(8).fillColor("#000000").text(`Página ${i + 1} de ${range.count}`, margin, doc.page.height - margin, { width, align: "right", lineBreak: false });
  }
  doc.end();
  return done;
}

/** El mismo reporte en Excel: una hoja por sección. */
export async function reportXlsx(report: Report): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const section of report.sections) {
    const ws = wb.addWorksheet(section.title.replace(/\s*\(\d+\)$/, "").slice(0, 31), { views: [{ state: "frozen", ySplit: 5 }] });
    ws.addRow([safeText(report.eventName)]).font = { bold: true, size: 14 };
    ws.addRow([`${report.title} · ${section.title}`]);
    ws.addRow([`Generado: ${formatDate(report.generatedAt)}`]);
    ws.addRow([`Filtros: ${report.filters.join(" · ") || "ninguno"}`]);
    ws.addRow(section.columns.map((c) => c.header)).font = { bold: true };
    section.columns.forEach((c, i) => (ws.getColumn(i + 1).width = Math.max(10, c.width)));
    for (const row of section.rows) ws.addRow(row.map(safeText));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
