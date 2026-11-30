import path from "node:path";
import ExcelJS from "exceljs";
import { MAX_DATA_ROWS } from "./limits.js";

export interface RawRow {
  /** Número de fila tal como la ve el usuario en Excel (empieza en 1). */
  rowNumber: number;
  cells: string[];
}

export interface Tabular {
  sheetName: string;
  rows: RawRow[];
}

/** Error atribuible al archivo subido; su mensaje se muestra tal cual al usuario. */
export class ImportFileError extends Error {}

const MAX_COLUMNS = 20;
// Un .xlsx es un ZIP: empieza con "PK\x03\x04"
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04];

/** Convierte el valor de una celda de Excel en texto, sea cual sea su tipo. */
export function cellToString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "bigint") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const v = value as Record<string, unknown>;
    if (Array.isArray(v.richText)) return v.richText.map((t) => cellToString((t as { text?: unknown }).text)).join("");
    if ("formula" in v || "sharedFormula" in v) return cellToString(v.result); // se usa el valor calculado
    if ("hyperlink" in v) return cellToString(v.text); // los correos suelen venir como enlace
    if ("error" in v) return String(v.error);
  }
  return "";
}

/** Lee un .xlsx o .csv y devuelve sus filas como texto. Lanza ImportFileError si no se puede. */
export async function readTabular(buffer: Buffer, fileName: string): Promise<Tabular> {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".xlsx") return readXlsx(buffer);
  if (ext === ".csv") return readCsv(buffer);
  throw new ImportFileError("Formato no admitido. Sube un archivo .xlsx (Excel) o .csv.");
}

async function readXlsx(buffer: Buffer): Promise<Tabular> {
  // No se confía en la extensión: el contenido debe ser realmente un ZIP
  if (buffer.length < 4 || !ZIP_MAGIC.every((b, i) => buffer[i] === b)) {
    throw new ImportFileError("El archivo no es un Excel (.xlsx) válido.");
  }

  assertReasonableZip(buffer);

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new ImportFileError("No se pudo leer el archivo de Excel. Puede estar dañado; descarga la plantilla e inténtalo de nuevo.");
  }

  const visible = workbook.worksheets.filter((s) => s.state === "visible");
  const sheet = visible.find((s) => s.name.trim().toLowerCase() === "invitados") ?? visible[0];
  if (!sheet) throw new ImportFileError("El archivo de Excel no tiene hojas.");

  const rows: RawRow[] = [];
  let seen = 0;
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (++seen > MAX_DATA_ROWS + 50) return; // el límite se valida abajo
    const values = row.values as unknown[]; // índice 0 vacío; columnas desde 1
    const width = Math.min(values.length - 1, MAX_COLUMNS);
    rows.push({ rowNumber, cells: Array.from({ length: Math.max(width, 0) }, (_, i) => cellToString(values[i + 1])) });
  });
  if (seen > MAX_DATA_ROWS + 50) {
    throw new ImportFileError(`El archivo tiene demasiadas filas. El máximo es ${MAX_DATA_ROWS.toLocaleString("es-EC")}.`);
  }
  return { sheetName: sheet.name, rows };
}

/** Máximo de datos que puede ocupar un .xlsx una vez descomprimido. */
export const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024;

/**
 * Lee el índice del ZIP y rechaza los archivos que al descomprimirse ocuparían demasiado
 * ("bombas ZIP"), antes de cargarlos en memoria.
 */
export function assertReasonableZip(buffer: Buffer): void {
  const bad = () => new ImportFileError("No se pudo leer el archivo de Excel. Puede estar dañado; descarga la plantilla e inténtalo de nuevo.");
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > buffer.length) throw bad();
  const entries = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  let total = 0;
  for (let i = 0; i < entries; i++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw bad();
    total += buffer.readUInt32LE(offset + 24); // tamaño sin comprimir
    if (total > MAX_UNZIPPED_BYTES) throw new ImportFileError("El archivo de Excel es demasiado grande al descomprimirse.");
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
}

function decodeText(buffer: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    // Excel en español guarda "CSV" en ANSI (Windows-1252) si no se elige "CSV UTF-8"
    return new TextDecoder("windows-1252").decode(buffer);
  }
}

function readCsv(buffer: Buffer): Tabular {
  if (buffer.includes(0)) throw new ImportFileError("El archivo no es un CSV de texto válido.");
  const text = decodeText(buffer).replace(/^﻿/, "");
  const records = parseCsv(text);
  if (records.length > MAX_DATA_ROWS + 50) {
    throw new ImportFileError(`El archivo tiene demasiadas filas. El máximo es ${MAX_DATA_ROWS.toLocaleString("es-EC")}.`);
  }
  const rows = records.map((cells, i) => ({ rowNumber: i + 1, cells: cells.slice(0, MAX_COLUMNS) }));
  return { sheetName: "CSV", rows };
}

/** Separador más usado en la primera línea con contenido: coma, punto y coma o tabulador. */
function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r\n|\n|\r/).find((l) => l.trim() !== "") ?? "";
  const counts = [",", ";", "\t"].map((d) => ({ d, n: firstLine.split(d).length - 1 }));
  counts.sort((a, b) => b.n - a.n);
  return counts[0]!.n > 0 ? counts[0]!.d : ",";
}

/** Lector CSV con comillas ("a,b", "" como comilla) y saltos de línea dentro de campos. */
export function parseCsv(text: string): string[][] {
  const delimiter = detectDelimiter(text);
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      records.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    records.push(row);
  }
  return records;
}
