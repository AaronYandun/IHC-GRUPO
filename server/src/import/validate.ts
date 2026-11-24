import { z } from "zod";
import { detectColumns, FIELD_LABEL, type ColumnMap, type Field } from "./columns.js";
import { MAX_PASSES, MAX_REPORTED_ISSUES, PREVIEW_ROWS } from "./limits.js";
import { ImportFileError, type RawRow, type Tabular } from "./tabular.js";

export interface ParsedGuest {
  row: number;
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
  passes: number;
}

export interface RowIssue {
  row: number;
  column: string;
  message: string;
}

export interface PreviewRow {
  row: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  passes: string;
  ok: boolean;
}

export interface ExistingGuest {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
}

export interface ValidationReport {
  sheetName: string;
  /** Filas con datos (sin contar las vacías). */
  totalRows: number;
  validRows: number;
  invalidRows: number;
  /** Suma de pases de las filas válidas. */
  totalPasses: number;
  /** Filas vacías entre filas con datos (se ignoran). */
  emptyRows: number[];
  issues: RowIssue[];
  issuesTruncated: boolean;
  preview: PreviewRow[];
}

const HEADER_SEARCH_ROWS = 15;
const MAX_NAME = 80;
const emailSchema = z.email();

const normalizeText = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const digitsOf = (s: string) => s.replace(/\D/g, "");

/** Clave de "mismo invitado": nombre y apellido sin tildes ni mayúsculas, más el teléfono (solo dígitos). */
const identityKey = (first: string, last: string, phone: string | null) =>
  `${normalizeText(first)}|${normalizeText(last)}|${digitsOf(phone ?? "")}`;

function findHeader(rows: RawRow[]): { index: number; columns: ColumnMap } {
  for (let i = 0; i < Math.min(rows.length, HEADER_SEARCH_ROWS); i++) {
    const columns = detectColumns(rows[i]!.cells);
    if (columns) return { index: i, columns };
  }
  throw new ImportFileError(
    "No se encontraron las columnas obligatorias: Nombres, Apellidos y Número de pases. Descarga la plantilla y usa esos encabezados.",
  );
}

/**
 * Valida un archivo ya leído contra las reglas de HU-06 y contra los invitados
 * que el evento ya tiene. Devuelve el reporte y las filas listas para importar.
 */
export function analyzeGuests(tab: Tabular, existing: ExistingGuest[]): { report: ValidationReport; valid: ParsedGuest[] } {
  const { index: headerIndex, columns } = findHeader(tab.rows);
  const dataRows = tab.rows.slice(headerIndex + 1);

  const cell = (row: RawRow, field: Field) => {
    const i = columns[field];
    return i === undefined ? "" : (row.cells[i] ?? "");
  };

  // Para detectar duplicados: 0 significa "ya existe en el evento"
  const emailSeen = new Map<string, number>();
  const identitySeen = new Map<string, number>();
  for (const g of existing) {
    if (g.email) emailSeen.set(g.email.toLowerCase(), 0);
    identitySeen.set(identityKey(g.firstName, g.lastName, g.phone), 0);
  }

  const valid: ParsedGuest[] = [];
  const issues: RowIssue[] = [];
  const preview: PreviewRow[] = [];
  const emptyRows: number[] = [];
  let issuesTruncated = false;
  let invalidRows = 0;
  let totalRows = 0;
  let lastDataRow = 0;
  let totalPasses = 0;

  for (const row of dataRows) {
    if (row.cells.every((c) => c.trim() === "")) {
      emptyRows.push(row.rowNumber);
      continue;
    }
    totalRows++;
    lastDataRow = row.rowNumber;
    const rowIssues: RowIssue[] = [];
    const problem = (field: Field | "identity", message: string) =>
      rowIssues.push({ row: row.rowNumber, column: field === "identity" ? "Nombres y apellidos" : FIELD_LABEL[field], message });

    const firstName = squash(cell(row, "firstName"));
    const lastName = squash(cell(row, "lastName"));
    const emailRaw = cell(row, "email").trim();
    const phoneRaw = squash(cell(row, "phone"));
    const passesRaw = cell(row, "passes").trim();

    for (const [field, value] of [["firstName", firstName], ["lastName", lastName]] as const) {
      if (value === "") problem(field, "Este dato es obligatorio");
      else if (value.length > MAX_NAME) problem(field, `Máximo ${MAX_NAME} caracteres`);
      else if (/[\u0000-\u001f\u007f]/.test(value)) problem(field, "Contiene caracteres no permitidos");
    }

    let email: string | null = null;
    if (emailRaw !== "") {
      if (emailRaw.length <= 254 && emailSchema.safeParse(emailRaw).success) email = emailRaw.toLowerCase();
      else problem("email", "El correo no es válido (ejemplo: nombre@dominio.com)");
    }

    let phone: string | null = null;
    if (phoneRaw !== "") {
      const digits = digitsOf(phoneRaw).length;
      if (/^\+?[0-9 ()-]+$/.test(phoneRaw) && digits >= 7 && digits <= 15) phone = phoneRaw;
      else problem("phone", "Teléfono no válido: solo números, espacios, + o guiones, entre 7 y 15 dígitos");
    }

    let passes = 0;
    if (passesRaw === "") problem("passes", "Este dato es obligatorio");
    else if (!/^-?\d+$/.test(passesRaw)) problem("passes", "Debe ser un número entero (ejemplo: 1, 2, 3)");
    else {
      passes = Number(passesRaw);
      if (passes < 1) problem("passes", "Debe ser mayor que 0");
      else if (passes > MAX_PASSES) problem("passes", `El máximo es ${MAX_PASSES} pases por invitado`);
    }

    // Duplicados: solo se revisan filas sin otros errores
    if (rowIssues.length === 0) {
      if (email) {
        const prev = emailSeen.get(email);
        if (prev !== undefined) {
          problem("email", prev === 0 ? "Este correo ya está registrado en el evento" : `Correo repetido: ya aparece en la fila ${prev}`);
        }
      }
      const key = identityKey(firstName, lastName, phone);
      const prev = identitySeen.get(key);
      if (prev !== undefined) {
        problem("identity", prev === 0 ? "Este invitado ya está registrado en el evento" : `Invitado repetido: ya aparece en la fila ${prev}`);
      }
    }

    const ok = rowIssues.length === 0;
    if (ok) {
      const key = identityKey(firstName, lastName, phone);
      if (email) emailSeen.set(email, row.rowNumber);
      identitySeen.set(key, row.rowNumber);
      valid.push({ row: row.rowNumber, firstName, lastName, email, phone, passes });
      totalPasses += passes;
    } else {
      invalidRows++;
      for (const issue of rowIssues) {
        if (issues.length < MAX_REPORTED_ISSUES) issues.push(issue);
        else issuesTruncated = true;
      }
    }

    if (preview.length < PREVIEW_ROWS) {
      preview.push({ row: row.rowNumber, firstName, lastName, email: emailRaw, phone: phoneRaw, passes: passesRaw, ok });
    }
  }

  const report: ValidationReport = {
    sheetName: tab.sheetName,
    totalRows,
    validRows: valid.length,
    invalidRows,
    totalPasses,
    // Las filas vacías al final de la hoja son normales en Excel y no se reportan
    emptyRows: emptyRows.filter((n) => n < lastDataRow),
    issues,
    issuesTruncated,
    preview,
  };
  return { report, valid };
}
