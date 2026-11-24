import jsQRModule from "jsqr";
import { PNG } from "pngjs";

// jsqr es CommonJS: según el cargador, la función llega directa o dentro de `.default`
type JsQR = typeof import("jsqr").default;
const jsQR = ((jsQRModule as unknown as { default?: JsQR }).default ?? jsQRModule) as unknown as JsQR;

export interface RawImage {
  width: number;
  height: number;
  data: Buffer;
}

/** Lee un PNG como píxeles RGBA. */
export function readPng(png: Buffer): RawImage {
  return PNG.sync.read(png);
}

/**
 * Decodifica un QR como lo haría una cámara y devuelve el texto que contiene
 * (o null si no se puede leer). Acepta un PNG o píxeles ya leídos.
 */
export function decodeQr(image: Buffer | RawImage): string | null {
  const { data, width, height } = Buffer.isBuffer(image) ? readPng(image) : image;
  return jsQR(new Uint8ClampedArray(data), width, height)?.data ?? null;
}
