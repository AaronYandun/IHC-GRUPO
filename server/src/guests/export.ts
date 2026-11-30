import ExcelJS from "exceljs";
import { slugPart } from "../qr/filenames.js";
import { isValidPhone } from "./rules.js";

export interface ExportGuest {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  code: string | null;
  totalPasses: number;
  remainingPasses: number;
  active: boolean;
  qrGeneratedAt: Date | null;
}

export interface ExportEvent {
  name: string;
  date: Date;
  venue: string;
}

/** `invitados_nombre-del-evento_AAAA-MM-DD.xlsx` */
export function exportFileName(eventName: string, now: Date = new Date()): string {
  return `invitados_${slugPart(eventName, 50)}_${now.toISOString().slice(0, 10)}.xlsx`;
}

/**
 * Texto seguro para una celda. En un .xlsx el texto no se ejecuta, pero si luego se guarda
 * como CSV y se vuelve a abrir, algo que empiece con = + - @ se interpretaría como fórmula.
 * Se antepone un apóstrofo, salvo en teléfonos normales como "+593 99 000 0001".
 */
export function safeText(value: string): string {
  const risky = /^[=@\t\r]/.test(value) || (/^[+-]/.test(value) && !isValidPhone(value));
  return risky ? `'${value}` : value;
}

const dateText = (d: Date) => d.toLocaleString("es-EC", { timeZone: "America/Guayaquil", dateStyle: "full", timeStyle: "short" });

/** Excel con el listado de invitados, sus códigos y pases (HU-11). */
export async function buildGuestsWorkbook(event: ExportEvent, guests: ExportGuest[], now: Date = new Date()): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "QR Eventos";
  workbook.created = now;

  const sheet = workbook.addWorksheet("Invitados", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [
    { header: "Nombres", key: "firstName", width: 26 },
    { header: "Apellidos", key: "lastName", width: 26 },
    { header: "Correo", key: "email", width: 32 },
    { header: "Teléfono", key: "phone", width: 20 },
    { header: "Código", key: "code", width: 16, style: { numFmt: "@" } }, // texto: conserva los ceros
    { header: "Pases asignados", key: "total", width: 17 },
    { header: "Pases usados", key: "used", width: 15 },
    { header: "Pases restantes", key: "remaining", width: 17 },
    { header: "Estado", key: "state", width: 11 },
    { header: "QR generado", key: "qr", width: 14 },
  ];
  for (const g of guests) {
    sheet.addRow({
      firstName: safeText(g.firstName),
      lastName: safeText(g.lastName),
      email: safeText(g.email ?? ""),
      phone: safeText(g.phone ?? ""),
      code: g.code ?? "",
      total: g.totalPasses,
      used: g.totalPasses - g.remainingPasses,
      remaining: g.remainingPasses,
      state: g.active ? "Activo" : "Inactivo",
      qr: g.qrGeneratedAt ? "Sí" : "No",
    });
  }
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B3A6F" } };
  });
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 10 } };

  const info = workbook.addWorksheet("Evento");
  info.getColumn(1).width = 22;
  info.getColumn(2).width = 60;
  const totals = guests.reduce((t, g) => ({ passes: t.passes + g.totalPasses, used: t.used + g.totalPasses - g.remainingPasses }), { passes: 0, used: 0 });
  const rows: [string, string | number][] = [
    ["Evento", safeText(event.name)],
    ["Fecha", dateText(event.date)],
    ["Lugar", safeText(event.venue)],
    ["Generado el", dateText(now)],
    ["Invitados", guests.length],
    ["Pases asignados", totals.passes],
    ["Pases usados", totals.used],
  ];
  for (const r of rows) info.addRow(r).getCell(1).font = { bold: true };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
