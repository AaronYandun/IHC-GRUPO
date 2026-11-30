import fs from "node:fs";
import { once } from "node:events";
import PDFDocument from "pdfkit";
import { CREDENTIAL_SIZE, fitText, FONT_BOLD, FONT_REGULAR, layoutCredential, LINE_HEIGHT, qrRects, type CredentialData, type Design } from "./layout.js";

export const mm = (v: number) => (v * 72) / 25.4; // milímetros a puntos PDF

/** Dibuja una credencial con su esquina superior izquierda en (ox, oy) milímetros. */
function drawCredential(doc: PDFKit.PDFDocument, data: CredentialData, design: Design, ox: number, oy: number) {
  const { width, height } = CREDENTIAL_SIZE[design];
  const layout = layoutCredential(data, width, height);
  for (const r of qrRects(data.code, layout.qr.size)) {
    doc.rect(mm(ox + layout.qr.x + r.x), mm(oy + layout.qr.y + r.y), mm(r.width), mm(r.height));
  }
  doc.fill("#000000");
  for (const block of layout.texts) {
    doc.font(block.bold ? "bold" : "regular");
    const { size, lines } = fitText((text, s) => (doc.fontSize(mm(s)).widthOfString(text) * 25.4) / 72, block);
    doc.fontSize(mm(size));
    lines.forEach((line, i) => {
      const lineWidth = doc.widthOfString(line);
      const x = block.align === "center" ? mm(ox + block.x + block.width / 2) - lineWidth / 2 : mm(ox + block.x);
      doc.text(line, x, mm(oy + block.y + i * size * LINE_HEIGHT), { lineBreak: false });
    });
  }
}

/** PDF listo para imprimir con las credenciales en el diseño elegido (HU-10b, HU-31). */
export async function writeCredentialsPdf(filePath: string, cards: CredentialData[], design: Design, tick: () => Promise<void> = async () => {}) {
  const { width, height } = CREDENTIAL_SIZE[design];
  // "grid8" usa hoja A4 con 2 columnas y 4 filas; los demás, una credencial por página
  const page: [number, number] = design === "card" ? [mm(width), mm(height)] : [mm(210), mm(297)];
  const perPage = design === "grid8" ? 8 : 1;

  const doc = new PDFDocument({ autoFirstPage: false, size: page, margin: 0, info: { Title: "Credenciales" } });
  const out = fs.createWriteStream(filePath);
  const closed = once(out, "close");
  const failed = once(out, "error").then(([err]) => Promise.reject(err));
  failed.catch(() => {});
  doc.pipe(out);
  doc.registerFont("regular", FONT_REGULAR);
  doc.registerFont("bold", FONT_BOLD);

  try {
    for (let i = 0; i < cards.length; i++) {
      const slot = i % perPage;
      if (slot === 0) {
        doc.addPage({ size: page, margin: 0 });
        if (design === "grid8") {
          // Guías de corte
          doc.save().lineWidth(0.4).dash(3, { space: 3 }).strokeColor("#888888");
          doc.moveTo(mm(105), 0).lineTo(mm(105), mm(297)).stroke();
          for (let row = 1; row < 4; row++) doc.moveTo(0, mm(row * 74.25)).lineTo(mm(210), mm(row * 74.25)).stroke();
          doc.restore();
        }
      }
      const ox = design === "grid8" ? (slot % 2) * width : 0;
      const oy = design === "grid8" ? Math.floor(slot / 2) * height : 0;
      drawCredential(doc, cards[i]!, design, ox, oy);
      await tick();
    }
    doc.end();
    await Promise.race([closed, failed]);
  } catch (err) {
    out.destroy();
    throw err;
  }
}
