import { crc32, deflateSync } from "node:zlib";
import QRCode from "qrcode";
import { CODE_PATTERN } from "../codes/generate.js";

export const QR_DEFAULT_SIZE = 512;
/** Tamaño de las descargas: alta resolución para imprimir. */
export const QR_DOWNLOAD_SIZE = 1024;
export const QR_MIN_SIZE = 128;
export const QR_MAX_SIZE = 2048;

/** Módulos blancos de margen alrededor del QR (la "zona de silencio" que exige el estándar). */
const QUIET_ZONE = 4;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([length, body, crc]);
}

/**
 * Dibuja el QR de un código como PNG de 1 bit (blanco y negro puro).
 *
 * - El QR contiene SOLO el código de 10 dígitos, nunca datos personales.
 * - Nivel de corrección "Q" (25 %): sigue leyéndose con rayones o brillo de pantalla.
 * - Cada módulo mide un número entero de píxeles (bordes nítidos, sin suavizado) y
 *   la imagen queda centrada en un lienzo blanco de `size` x `size`, con al menos
 *   4 módulos de margen.
 * - Se escribe el PNG directamente: ~1 ms por imagen, frente a ~70 ms con un
 *   lienzo RGBA de 1024 px. Eso permite generar miles de QR en un ZIP.
 */
export async function renderQrPng(code: string, size: number = QR_DEFAULT_SIZE): Promise<Buffer> {
  if (typeof code !== "string" || !CODE_PATTERN.test(code)) {
    throw new Error("El código debe ser de exactamente 10 dígitos");
  }
  if (!Number.isInteger(size) || size < QR_MIN_SIZE || size > QR_MAX_SIZE) {
    throw new Error(`El tamaño debe estar entre ${QR_MIN_SIZE} y ${QR_MAX_SIZE} píxeles`);
  }

  const qr = QRCode.create(code, { errorCorrectionLevel: "Q" });
  const modules = qr.modules.size;
  const totalModules = modules + QUIET_ZONE * 2;
  const scale = Math.floor(size / totalModules); // píxeles por módulo (≥ 4 con size ≥ 128)
  const offset = Math.floor((size - scale * totalModules) / 2) + QUIET_ZONE * scale;

  // Líneas de 1 bit por píxel (1 = blanco, 0 = negro), cada una precedida por el byte de filtro 0
  const rowBytes = Math.ceil(size / 8);
  const raw = Buffer.alloc((rowBytes + 1) * size, 0xff);
  for (let y = 0; y < size; y++) raw[y * (rowBytes + 1)] = 0;

  for (let r = 0; r < modules; r++) {
    // Se arma una línea de píxeles para esta fila de módulos y se repite `scale` veces
    const line = Buffer.alloc(rowBytes, 0xff);
    for (let c = 0; c < modules; c++) {
      if (!qr.modules.get(r, c)) continue;
      const x0 = offset + c * scale;
      for (let x = x0; x < x0 + scale; x++) line[x >> 3]! &= ~(0x80 >> (x & 7));
    }
    const y0 = offset + r * scale;
    for (let y = y0; y < y0 + scale; y++) line.copy(raw, y * (rowBytes + 1) + 1);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); // ancho
  header.writeUInt32BE(size, 4); // alto
  header[8] = 1; // 1 bit por píxel
  header[9] = 0; // escala de grises
  // compresión, filtro y entrelazado: 0
  return Buffer.concat([PNG_SIGNATURE, pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(raw)), pngChunk("IEND", Buffer.alloc(0))]);
}
