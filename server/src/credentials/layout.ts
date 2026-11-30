import { createRequire } from "node:module";
import QRCode from "qrcode";

/** Datos que lleva una credencial (HU-31). El QR contiene solo el código. */
export interface CredentialData {
  code: string;
  firstName: string;
  lastName: string;
  passes: number;
  eventName: string;
  eventDate: Date;
  venue: string;
}

/** Diseños elegibles: una por hoja A4, 8 por hoja A4 y tarjeta de 85 x 54 mm. */
export type Design = "full" | "grid8" | "card";
export const DESIGNS: Design[] = ["full", "grid8", "card"];

/** Tamaño de UNA credencial en milímetros, según el diseño. */
export const CREDENTIAL_SIZE: Record<Design, { width: number; height: number }> = {
  full: { width: 210, height: 297 },
  grid8: { width: 105, height: 74.25 },
  card: { width: 85, height: 54 },
};

const require = createRequire(import.meta.url);
/** Fuente incluida en el proyecto: se ve igual en cualquier equipo y admite tildes y ñ. */
export const FONT_REGULAR = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf");
export const FONT_BOLD = require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf");

export interface TextBlock {
  /** Posición y ancho en mm; `y` es el borde superior del bloque. */
  x: number;
  y: number;
  width: number;
  text: string;
  /** Alto de letra en mm (se reduce si no cabe). */
  size: number;
  bold: boolean;
  align: "left" | "center";
  maxLines: number;
}

export interface Layout {
  /** Cuadro del QR en mm, incluida la zona blanca de silencio. */
  qr: { x: number; y: number; size: number };
  texts: TextBlock[];
}

export const LINE_HEIGHT = 1.2;
const QUIET = 4;

export function formatDate(date: Date): string {
  return date.toLocaleString("es-EC", { timeZone: "America/Guayaquil", dateStyle: "long", timeStyle: "short" });
}

/** Distribución de una credencial dentro de un cuadro de `w` x `h` mm. */
export function layoutCredential(d: CredentialData, w: number, h: number): Layout {
  const name = `${d.firstName} ${d.lastName}`;
  const passes = `${d.passes} ${d.passes === 1 ? "pase" : "pases"}`;
  const texts: TextBlock[] = [];

  if (w >= h) {
    // Horizontal: QR a la izquierda con el código debajo; datos a la derecha
    const pad = h * 0.05;
    const codeHeight = h * 0.13;
    const qrSize = Math.min(h - pad * 2 - codeHeight, w * 0.45);
    const qr = { x: pad, y: (h - qrSize - codeHeight) / 2, size: qrSize };
    texts.push({ x: pad, y: qr.y + qrSize, width: qrSize, text: d.code, size: h * 0.085, bold: true, align: "center", maxLines: 1 });

    const x = pad * 2 + qrSize;
    const width = w - x - pad;
    let y = pad * 1.6;
    const add = (text: string, size: number, bold: boolean, maxLines: number, gap: number) => {
      texts.push({ x, y, width, text, size, bold, align: "left", maxLines });
      y += size * LINE_HEIGHT * maxLines + gap;
    };
    add(d.eventName, h * 0.08, true, 2, h * 0.025);
    add(formatDate(d.eventDate), h * 0.058, false, 2, h * 0.012);
    add(d.venue, h * 0.058, false, 2, h * 0.05);
    add(name, h * 0.09, true, 2, h * 0.025);
    add(passes, h * 0.07, false, 1, 0);
    return { qr, texts };
  }

  // Vertical (una por hoja)
  const pad = w * 0.08;
  const width = w - pad * 2;
  const center = (text: string, y: number, size: number, bold: boolean, maxLines: number) =>
    texts.push({ x: pad, y, width, text, size, bold, align: "center", maxLines });
  center(d.eventName, h * 0.06, w * 0.055, true, 2);
  center(formatDate(d.eventDate), h * 0.165, w * 0.028, false, 1);
  center(d.venue, h * 0.195, w * 0.028, false, 2);
  const qrSize = w * 0.62;
  const qr = { x: (w - qrSize) / 2, y: h * 0.27, size: qrSize };
  center(d.code, qr.y + qrSize + h * 0.005, w * 0.075, true, 1);
  center(name, h * 0.79, w * 0.055, true, 2);
  center(passes, h * 0.89, w * 0.035, false, 1);
  return { qr, texts };
}

/** Rectángulos negros del QR (módulos contiguos unidos por fila), en las unidades de `size`. */
export function qrRects(code: string, size: number): { x: number; y: number; width: number; height: number }[] {
  const qr = QRCode.create(code, { errorCorrectionLevel: "Q" });
  const n = qr.modules.size;
  const unit = size / (n + QUIET * 2);
  const rects: { x: number; y: number; width: number; height: number }[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.modules.get(r, c)) continue;
      let end = c;
      while (end + 1 < n && qr.modules.get(r, end + 1)) end++;
      rects.push({ x: (c + QUIET) * unit, y: (r + QUIET) * unit, width: (end - c + 1) * unit, height: unit });
      c = end;
    }
  }
  return rects;
}

/** Parte `text` en líneas que quepan en `width`; reduce la letra y, en último caso, recorta con "…". */
export function fitText(
  measure: (text: string, size: number) => number,
  block: Pick<TextBlock, "text" | "size" | "width" | "maxLines">,
): { size: number; lines: string[] } {
  const wrap = (size: number) => {
    const lines: string[] = [];
    let line = "";
    for (const word of block.text.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (!line || measure(candidate, size) <= block.width) line = candidate;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    return lines;
  };
  const fits = (lines: string[], size: number) => lines.length <= block.maxLines && lines.every((l) => measure(l, size) <= block.width);

  let size = block.size;
  for (let i = 0; i < 12; i++) {
    const lines = wrap(size);
    if (fits(lines, size)) return { size, lines };
    if (size <= block.size * 0.6) break;
    size *= 0.93;
  }
  const lines = wrap(size);
  const kept = lines.slice(0, block.maxLines);
  return {
    size,
    lines: kept.map((line, i) => {
      const truncated = i === kept.length - 1 && lines.length > kept.length;
      if (!truncated && measure(line, size) <= block.width) return line;
      let cut = line;
      while (cut.length > 1 && measure(`${cut}…`, size) > block.width) cut = cut.slice(0, -1);
      return `${cut}…`;
    }),
  };
}
