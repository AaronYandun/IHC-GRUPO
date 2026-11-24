import ExcelJS from "exceljs";

export const HEADERS = ["Nombres", "Apellidos", "Correo (opcional)", "Teléfono (opcional)", "Número de pases"];

/** Construye un .xlsx en memoria con las filas dadas (la primera es el encabezado). */
export async function makeXlsx(rows: unknown[][], sheetName = "Invitados"): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Filas de ejemplo (datos ficticios) con su encabezado. */
export const sample = (...rows: unknown[][]): unknown[][] => [HEADERS, ...rows];
