export type Field = "firstName" | "lastName" | "email" | "phone" | "passes";

/** Nombre de cada columna tal como se muestra al usuario. */
export const FIELD_LABEL: Record<Field, string> = {
  firstName: "Nombres",
  lastName: "Apellidos",
  email: "Correo",
  phone: "Teléfono",
  passes: "Número de pases",
};

export const REQUIRED_FIELDS: Field[] = ["firstName", "lastName", "passes"];

// Variantes aceptadas por campo, ya normalizadas (ver normalizeHeader)
const ALIASES: Record<Field, string[]> = {
  firstName: ["nombres", "nombre"],
  lastName: ["apellidos", "apellido"],
  email: ["correo", "correo electronico", "email", "e mail"],
  phone: ["telefono", "celular", "telefono celular", "movil"],
  passes: ["numero de pases", "pases", "n de pases", "nro de pases", "no de pases", "num de pases", "cantidad de pases"],
};

/** Minúsculas, sin tildes, sin texto entre paréntesis ("Correo (opcional)") ni signos. */
export function normalizeHeader(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\(.*?\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Qué campo representa una celda de encabezado, o null si no es ninguno. */
export function fieldForHeader(raw: string): Field | null {
  const key = normalizeHeader(raw);
  for (const field of Object.keys(ALIASES) as Field[]) {
    if (ALIASES[field].includes(key)) return field;
  }
  return null;
}

/** Posición (0-based) de cada columna encontrada en una fila de encabezados. */
export type ColumnMap = Partial<Record<Field, number>>;

/** Devuelve el mapa de columnas si la fila trae todas las obligatorias; si no, null. */
export function detectColumns(cells: string[]): ColumnMap | null {
  const map: ColumnMap = {};
  cells.forEach((cell, index) => {
    const field = fieldForHeader(cell);
    if (field && map[field] === undefined) map[field] = index;
  });
  return REQUIRED_FIELDS.every((f) => map[f] !== undefined) ? map : null;
}
