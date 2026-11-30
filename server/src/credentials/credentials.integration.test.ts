import { randomInt, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { unzipSync } from "fflate";
import { PDFParse } from "pdf-parse";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { ZipJobs } from "../qr/zipJobs.js";
import { connectTestDb } from "../test/db.js";
import { decodeQr } from "../test/qr.js";
import { DESIGNS, fitText, layoutCredential, type CredentialData } from "./layout.js";
import { writeCredentialsPdf } from "./pdf.js";
import { renderCredentialPng } from "./png.js";

const card = (over: Partial<CredentialData> = {}): CredentialData => ({
  code: "0012345678",
  firstName: "María José",
  lastName: "Peña Núñez",
  passes: 3,
  eventName: "Gala de Aniversario",
  eventDate: new Date("2026-12-05T19:00:00-05:00"),
  venue: "Salón Imbabura",
  ...over,
});

/** Lee un PNG cualquiera como píxeles RGBA (para decodificar su QR). */
async function pixels(png: Buffer) {
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, image.width, image.height);
  return { width: image.width, height: image.height, data: Buffer.from(data) };
}

async function parsePdf(buffer: Buffer) {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  const text = await parser.getText();
  return { parser, pages: text.total, text: text.text };
}

describe("diseño de credenciales", () => {
  it.each(DESIGNS)("%s: la imagen lleva un QR legible que contiene solo el código", async (design) => {
    const png = await renderCredentialPng(card(), design);
    expect(decodeQr(await pixels(png))).toBe("0012345678");
  });

  it("la tarjeta mide 85 x 54 mm a 400 dpi", async () => {
    const png = await renderCredentialPng(card(), "card");
    expect(png.readUInt32BE(16)).toBe(Math.round((85 * 400) / 25.4));
    expect(png.readUInt32BE(20)).toBe(Math.round((54 * 400) / 25.4));
  });

  it("incluye nombre, evento, fecha, lugar, pases y el código bajo el QR", () => {
    const l = layoutCredential(card(), 85, 54);
    const all = l.texts.map((t) => t.text).join(" | ");
    for (const piece of ["María José Peña Núñez", "Gala de Aniversario", "Salón Imbabura", "3 pases", "0012345678", "diciembre"]) expect(all).toContain(piece);
    const code = l.texts.find((t) => t.text === "0012345678")!;
    expect(code.y).toBeGreaterThanOrEqual(l.qr.y + l.qr.size - 0.01); // debajo del QR
    expect(layoutCredential(card({ passes: 1 }), 210, 297).texts.some((t) => t.text === "1 pase")).toBe(true);
  });

  it("los textos largos se reducen o recortan sin salirse", () => {
    const measure = (t: string, s: number) => t.length * s * 0.5;
    const r = fitText(measure, { text: "palabra ".repeat(60), size: 5, width: 40, maxLines: 2 });
    expect(r.lines).toHaveLength(2);
    expect(r.lines.every((l) => measure(l, r.size) <= 40)).toBe(true);
    expect(r.lines[1]!.endsWith("…")).toBe(true);
    expect(fitText(measure, { text: "corto", size: 5, width: 40, maxLines: 1 })).toEqual({ size: 5, lines: ["corto"] });
  });

  it.each([
    ["full", 3, 3, 595, 842],
    ["grid8", 17, 3, 595, 842],
    ["card", 3, 3, 241, 153],
  ] as const)("PDF %s: %i credenciales en %i páginas del tamaño correcto, con QR legibles", async (design, count, pages, w, h) => {
    const file = path.join(os.tmpdir(), `cred-${randomUUID()}.pdf`);
    const cards = Array.from({ length: count }, (_, i) => card({ code: String(1000000000 + i * 7919), firstName: `Persona${i}` }));
    await writeCredentialsPdf(file, cards, design);
    const pdf = await parsePdf(await fs.readFile(file));
    expect(pdf.pages).toBe(pages);
    for (const c of [cards[0]!, cards[count - 1]!]) {
      expect(pdf.text).toContain(c.code);
      expect(pdf.text).toContain(c.firstName);
    }
    const info = await pdf.parser.getInfo({ parsePageInfo: true });
    expect(Math.round(info.pages[0]!.width)).toBeCloseTo(w, -1);
    expect(Math.round(info.pages[0]!.height)).toBeCloseTo(h, -1);
    if (design !== "grid8") {
      // Se dibuja la primera página y se lee su QR como lo haría una cámara
      const shot = await pdf.parser.getScreenshot({ first: 1, scale: 3, imageBuffer: true });
      expect(decodeQr(await pixels(Buffer.from(shot.pages[0]!.data)))).toBe(cards[0]!.code);
    }
    await pdf.parser.destroy();
    await fs.rm(file, { force: true });
  });
});

const prisma = await connectTestDb("credenciales");
const PASSWORD = "Clave-Segura-123";
const binary = (r: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  r.on("data", (c: Buffer) => chunks.push(c));
  r.on("end", () => cb(null, Buffer.concat(chunks)));
};

describe.skipIf(!prisma)("HU-31, HU-32 y HU-10b impresión de credenciales", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const names = { admin: `adm_cr_${run}`, staff: `stf_cr_${run}` };
  const dir = path.join(os.tmpdir(), `cred-test-${run}`);
  const jobs = new ZipJobs({ prisma: db, dir });
  const app = createApp({ prisma: db, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false, zipJobs: jobs });
  const server = app.listen(0);
  let admin = "";
  let staff = "";

  const login = async (username: string) => {
    const res = await request(server).post("/api/auth/login").send({ username, password: PASSWORD });
    return (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(SESSION_COOKIE))!.split(";")[0]!;
  };
  const event = async (suffix: string) => (await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date("2026-12-05T19:00:00Z"), venue: "Salón ficticio" } })).id;
  const guest = (eventId: string, i: number, over: Record<string, unknown> = {}) =>
    db.guest.create({ data: { eventId, firstName: `Nombre${i}`, lastName: `Apellido${i}`, code: String(randomInt(0, 1e10)).padStart(10, "0"), totalPasses: 2, remainingPasses: 2, ...over } });
  const print = (ev: string, body: object, cookie = admin) => request(server).post(`/api/events/${ev}/credentials`).set("Cookie", cookie).send(body);
  const wait = async (id: string) => {
    for (;;) {
      const job = (await request(server).get(`/api/jobs/${id}`).set("Cookie", admin)).body.job;
      if (job.status !== "running") return job;
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  const list = async (ev: string, q = "") => (await request(server).get(`/api/events/${ev}/guests${q}`).set("Cookie", admin)).body;

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({ data: [{ username: names.admin, passwordHash, role: "ADMIN" }, { username: names.staff, passwordHash, role: "STAFF" }] });
    [admin, staff] = await Promise.all([login(names.admin), login(names.staff)]);
  });

  afterAll(async () => {
    server.close();
    jobs.dispose();
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: Object.values(names) } } });
    await db.$disconnect();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("solo el administrador: 401 sin sesión y 403 para el Staff", async () => {
    const ev = await event("Permisos");
    const g = await guest(ev, 1);
    expect((await print(ev, { design: "card" }, "")).status).toBe(401);
    expect((await print(ev, { design: "card" }, staff)).status).toBe(403);
    expect((await request(server).get(`/api/guests/${g.id}/credential.png`).set("Cookie", staff)).status).toBe(403);
    expect((await request(server).post(`/api/jobs/${randomUUID()}/printed`).set("Cookie", staff)).status).toBe(403);
  });

  it("imagen de una credencial: vista previa y descarga con nombre", async () => {
    const ev = await event("Imagen");
    const g = await guest(ev, 1);
    const res = await request(server).get(`/api/guests/${g.id}/credential.png?download=1`).set("Cookie", admin).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="credencial_${g.code}_apellido1_nombre1.png"`);
    expect(decodeQr(await pixels(res.body as unknown as Buffer))).toBe(g.code);
    expect((await db.guest.findUniqueOrThrow({ where: { id: g.id } })).qrGeneratedAt).not.toBeNull();
    expect((await request(server).get(`/api/guests/${g.id}/credential.png?design=x`).set("Cookie", admin)).status).toBe(400);
  });

  it("PDF de los seleccionados, sin inactivos ni sin código; ver no cuenta como impresa y «Imprimir» sí", async () => {
    const ev = await event("Seleccion");
    const a = await guest(ev, 1);
    const b = await guest(ev, 2);
    const off = await guest(ev, 3, { active: false });
    const noCode = await guest(ev, 4, { code: null });
    await guest(ev, 5);
    const res = await print(ev, { design: "grid8", guestIds: [a.id, b.id, off.id, noCode.id] });
    expect(res.status).toBe(202);
    expect(res.body.job).toMatchObject({ total: 2, skipped: 2 });
    const job = await wait(res.body.job.id);
    expect(job.status).toBe("done");

    const inline = await request(server).get(`/api/jobs/${job.id}/download?inline=1`).set("Cookie", admin).buffer(true).parse(binary);
    expect(inline.headers["content-type"]).toBe("application/pdf");
    expect(inline.headers["content-disposition"]).toContain("inline");
    const pdf = await parsePdf(inline.body as unknown as Buffer);
    expect(pdf.text).toContain(a.code!);
    expect(pdf.text).toContain(b.code!);
    expect(pdf.text).not.toContain(off.code!);
    await pdf.parser.destroy();
    expect(await db.printLog.count({ where: { guestId: a.id } })).toBe(0);

    const printed = await request(server).post(`/api/jobs/${job.id}/printed`).set("Cookie", admin);
    expect(printed.body).toEqual({ recorded: 2 });
    await request(server).post(`/api/jobs/${job.id}/printed`).set("Cookie", admin);
    const row = (await list(ev, "?q=nombre1")).guests[0];
    expect(row).toMatchObject({ printCount: 2, pendingPrint: false, lastPrintedBy: names.admin });
    expect(row.lastPrintedAt).toBeTruthy();
  });

  it("filtro «pendientes de imprimir»: se imprimen solo los que faltan", async () => {
    const ev = await event("Pendientes");
    const a = await guest(ev, 1);
    const b = await guest(ev, 2);
    const first = await wait((await print(ev, { design: "card", guestIds: [a.id] })).body.job.id);
    await request(server).post(`/api/jobs/${first.id}/printed`).set("Cookie", admin);

    const pending = await list(ev, "?status=unprinted");
    expect(pending.guests.map((g: { id: string }) => g.id)).toEqual([b.id]);
    expect(pending.summary.unprinted).toBe(1);

    const res = await print(ev, { design: "full", status: "unprinted" });
    expect(res.body.job.total).toBe(1);
    await wait(res.body.job.id);
    const all = await print(ev, { design: "card" });
    expect(all.body.job.total).toBe(2);
    await wait(all.body.job.id);
  });

  it("ZIP de credenciales completas en PNG (HU-32)", async () => {
    const ev = await event("ZipCred");
    const guests = [await guest(ev, 1, { qrGeneratedAt: new Date() }), await guest(ev, 2, { qrGeneratedAt: new Date() })];
    const res = await request(server).post(`/api/events/${ev}/qr-zip`).set("Cookie", admin).send({ content: "credential" });
    const job = await wait(res.body.job.id);
    expect(job.fileName).toMatch(/^credenciales_/);
    const file = await request(server).get(`/api/jobs/${job.id}/download`).set("Cookie", admin).buffer(true).parse(binary);
    const entries = unzipSync(new Uint8Array(file.body as unknown as Buffer));
    expect(Object.keys(entries).sort()).toEqual(guests.map((g) => `${g.code}_${g.lastName.toLowerCase()}_${g.firstName.toLowerCase()}.png`).sort());
    for (const [name, data] of Object.entries(entries)) expect(decodeQr(await pixels(Buffer.from(data)))).toBe(name.slice(0, 10));
  });

  it("errores: diseño inválido 400, nada que imprimir 409, trabajo desconocido 404", async () => {
    const ev = await event("Errores");
    expect((await print(ev, { design: "otro" })).status).toBe(400);
    expect((await print(ev, {})).status).toBe(400);
    expect((await print(ev, { design: "card" })).status).toBe(409);
    expect((await print(randomUUID(), { design: "card" })).status).toBe(404);
    expect((await request(server).post(`/api/jobs/${randomUUID()}/printed`).set("Cookie", admin)).status).toBe(404);
  });

  it("un PDF de 1.000 credenciales se genera en segundo plano", async () => {
    const ev = await event("Lote");
    await db.guest.createMany({ data: Array.from({ length: 1000 }, (_, i) => ({ eventId: ev, firstName: `N${i}`, lastName: `A${i}`, code: String(randomInt(0, 1e10)).padStart(10, "0"), totalPasses: 1, remainingPasses: 1 })) });
    const started = Date.now();
    const res = await print(ev, { design: "grid8" });
    expect(res.status).toBe(202);
    const job = await wait(res.body.job.id);
    expect(job).toMatchObject({ status: "done", done: 1000 });
    expect(Date.now() - started).toBeLessThan(90_000);
  }, 120_000);
});
