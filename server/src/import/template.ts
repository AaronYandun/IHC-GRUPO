import ExcelJS from "exceljs";
import { FIELD_LABEL } from "./columns.js";
import { MAX_DATA_ROWS, MAX_FILE_LABEL, MAX_PASSES } from "./limits.js";

export const TEMPLATE_FILENAME = "plantilla-invitados.xlsx";
export const XLSX_CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// Filas preparadas con formato y validación en la hoja de invitados
const FORMATTED_ROWS = 1000;

/** Genera la plantilla de Excel (HU-04): hoja "Invitados" vacía e instrucciones aparte. */
export async function buildTemplate(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "QR Eventos";

  const sheet = workbook.addWorksheet("Invitados", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [
    { header: FIELD_LABEL.firstName, key: "firstName", width: 26 },
    { header: FIELD_LABEL.lastName, key: "lastName", width: 26 },
    { header: `${FIELD_LABEL.email} (opcional)`, key: "email", width: 32 },
    { header: `${FIELD_LABEL.phone} (opcional)`, key: "phone", width: 22 },
    { header: FIELD_LABEL.passes, key: "passes", width: 18 },
  ];
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  header.height = 24;
  header.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B3A6F" } };
  });

  // El teléfono va como texto para no perder el cero inicial (0991234567)
  sheet.getColumn("phone").numFmt = "@";
  for (let r = 2; r <= FORMATTED_ROWS; r++) {
    sheet.getCell(`D${r}`).numFmt = "@";
    sheet.getCell(`E${r}`).dataValidation = {
      type: "whole",
      operator: "between",
      formulae: [1, MAX_PASSES],
      allowBlank: true,
      showErrorMessage: true,
      errorStyle: "stop",
      errorTitle: "Número de pases",
      error: `Escribe un número entero entre 1 y ${MAX_PASSES}.`,
    };
  }

  const help = workbook.addWorksheet("Instrucciones");
  help.getColumn(1).width = 110;
  const lines: [string, boolean][] = [
    ["Cómo llenar la plantilla", true],
    ["Llena la hoja «Invitados», una persona por fila, empezando en la fila 2. No cambies los nombres de las columnas de la fila 1.", false],
    ["", false],
    ["Columnas", true],
    [`• Nombres (obligatorio): máximo 80 caracteres.`, false],
    [`• Apellidos (obligatorio): máximo 80 caracteres.`, false],
    [`• Correo (opcional): con formato nombre@dominio.com.`, false],
    [`• Teléfono (opcional): solo números, espacios, + o guiones; entre 7 y 15 dígitos.`, false],
    [`• Número de pases (obligatorio): número entero de 1 a ${MAX_PASSES}. Es cuántas personas pueden ingresar con ese código.`, false],
    ["", false],
    ["Reglas", true],
    [`• Se aceptan archivos .xlsx y .csv de hasta ${MAX_FILE_LABEL} y ${MAX_DATA_ROWS.toLocaleString("es-EC")} filas.`, false],
    ["• No se permiten correos repetidos, ni la misma persona (mismos nombres, apellidos y teléfono) dos veces.", false],
    ["• Antes de importar verás una vista previa y un reporte de errores por fila y columna.", false],
    ["", false],
    ["Ejemplo (datos ficticios; no los copies a la hoja de invitados)", true],
    ["Nombres | Apellidos | Correo | Teléfono | Número de pases", false],
    ["María Fernanda | Ejemplo Uno | maria.ejemplo@correo.test | 0990000001 | 2", false],
    ["Juan Carlos | Ejemplo Dos | | | 1", false],
  ];
  lines.forEach(([text, bold], i) => {
    const row = help.getRow(i + 1);
    row.getCell(1).value = text;
    row.getCell(1).alignment = { wrapText: true, vertical: "top" };
    if (bold) row.font = { bold: true, size: 13 };
  });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}
