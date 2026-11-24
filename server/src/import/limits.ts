/** Tamaño máximo del archivo subido (HU-05). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FILE_LABEL = "5 MB";

/** Máximo de filas de datos por archivo, para no agotar la memoria. */
export const MAX_DATA_ROWS = 10_000;

/** Pases máximos por invitado (control de cordura contra errores de tipeo). */
export const MAX_PASSES = 100;

/** Cuántas filas se muestran en la vista previa. */
export const PREVIEW_ROWS = 50;

/** Cuántos problemas se devuelven en el reporte (el conteo real siempre es exacto). */
export const MAX_REPORTED_ISSUES = 500;
