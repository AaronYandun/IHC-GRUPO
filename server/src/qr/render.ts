import QRCode from "qrcode";
import { CODE_PATTERN } from "../codes/generate.js";

export const QR_DEFAULT_SIZE = 512;
export const QR_MIN_SIZE = 128;
export const QR_MAX_SIZE = 2048;

/**
 * Dibuja el QR de un código como PNG.
 *
 * - El QR contiene SOLO el código de 10 dígitos, nunca datos personales.
 * - Nivel de corrección "Q" (25 %): sigue leyéndose con rayones o brillo de pantalla.
 * - Margen de 4 módulos blancos alrededor (la "zona de silencio" que exige el estándar).
 */
export async function renderQrPng(code: string, size: number = QR_DEFAULT_SIZE): Promise<Buffer> {
  if (typeof code !== "string" || !CODE_PATTERN.test(code)) {
    throw new Error("El código debe ser de exactamente 10 dígitos");
  }
  if (!Number.isInteger(size) || size < QR_MIN_SIZE || size > QR_MAX_SIZE) {
    throw new Error(`El tamaño debe estar entre ${QR_MIN_SIZE} y ${QR_MAX_SIZE} píxeles`);
  }
  return QRCode.toBuffer(code, {
    type: "png",
    errorCorrectionLevel: "Q",
    margin: 4,
    width: size,
    color: { dark: "#000000", light: "#ffffff" },
  });
}
