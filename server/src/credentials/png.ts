import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { CREDENTIAL_SIZE, fitText, FONT_BOLD, FONT_REGULAR, layoutCredential, LINE_HEIGHT, qrRects, type CredentialData, type Design } from "./layout.js";

GlobalFonts.registerFromPath(FONT_REGULAR, "CredRegular");
GlobalFonts.registerFromPath(FONT_BOLD, "CredBold");

/** Resolución de las imágenes: alta para la tarjeta; menor para la hoja completa (vista previa). */
const DPI: Record<Design, number> = { card: 400, grid8: 300, full: 150 };

/** Credencial completa como imagen PNG (HU-32), con el mismo diseño que el PDF. */
export async function renderCredentialPng(data: CredentialData, design: Design = "card"): Promise<Buffer> {
  const { width, height } = CREDENTIAL_SIZE[design];
  const scale = DPI[design] / 25.4; // píxeles por milímetro
  const canvas = createCanvas(Math.round(width * scale), Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000000";
  ctx.textBaseline = "top";

  const layout = layoutCredential(data, width, height);

  // QR con módulos de un número entero de píxeles: bordes nítidos
  const boxPx = Math.round(layout.qr.size * scale);
  const modules = Math.round(boxPx / qrRects(data.code, boxPx)[0]!.height);
  const unit = Math.floor(boxPx / modules);
  const inner = unit * modules;
  const offsetX = Math.round(layout.qr.x * scale + (boxPx - inner) / 2);
  const offsetY = Math.round(layout.qr.y * scale + (boxPx - inner) / 2);
  for (const r of qrRects(data.code, inner)) ctx.fillRect(offsetX + r.x, offsetY + r.y, r.width, r.height);

  for (const block of layout.texts) {
    const font = (size: number) => `${size * scale}px ${block.bold ? "CredBold" : "CredRegular"}`;
    const { size, lines } = fitText((text, s) => {
      ctx.font = font(s);
      return ctx.measureText(text).width / scale;
    }, block);
    ctx.font = font(size);
    ctx.textAlign = block.align;
    const x = (block.align === "center" ? block.x + block.width / 2 : block.x) * scale;
    lines.forEach((line, i) => ctx.fillText(line, x, (block.y + i * size * LINE_HEIGHT) * scale));
  }
  return canvas.encode("png");
}
