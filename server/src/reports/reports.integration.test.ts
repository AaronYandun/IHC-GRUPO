import { randomInt, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import { PDFParse } from "pdf-parse";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";

const prisma = await connectTestDb("reportes");
const PASSWORD = "Clave-Segura-123";
const binary = (r: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  r.on("data", (c: Buffer) => chunks.push(c));
  r.on("end", () => cb(null, Buffer.concat(chunks)));
};

describe.skipIf(!prisma)("HU-24 y HU-30 reportes", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const names = { admin: `adm_rp_${run}`, staff: `stf_rp_${run}` };
  const app = createApp({ prisma: db, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false });
  const server = app.listen(0);
  let admin = "";
  let staff = "";
  let ev = "";

  const login = async (username: string) => {
    const res = await request(server).post("/api/auth/login").send({ username, password: PASSWORD });
    return (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(SESSION_COOKIE))!.split(";")[0]!;
  };
  const get = (path: string, cookie = admin) => request(server).get(path).set("Cookie", cookie).buffer(true).parse(binary);
  const json = async (path: string) => (await request(server).get(path).set("Cookie", admin)).body;
  const pdfText = async (buffer: Buffer) => {
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    const result = await parser.getText();
    await parser.destroy();
    return result;
  };

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({ data: [{ username: names.admin, passwordHash, role: "ADMIN" }, { username: names.staff, passwordHash, role: "STAFF" }] });
    [admin, staff] = await Promise.all([login(names.admin), login(names.staff)]);
    ev = (await db.event.create({ data: { name: `${tag} Gala`, date: new Date("2026-12-05T19:00:00-05:00"), venue: "Salón Imbabura" } })).id;
    const make = (lastName: string) => db.guest.create({ data: { eventId: ev, firstName: "Inv", lastName, code: String(randomInt(0, 1e10)).padStart(10, "0"), totalPasses: 2, remainingPasses: 2 } });
    const a = await make("Asistio");
    await make("Ausente");
    await request(server).post("/api/scan").set("Cookie", staff).send({ eventId: ev, code: a.code });
    await request(server).post("/api/scan").set("Cookie", staff).send({ eventId: ev, code: "9999999999" });
    // Muchos invitados para forzar varias hojas
    await db.guest.createMany({ data: Array.from({ length: 150 }, (_, i) => ({ eventId: ev, firstName: "Relleno", lastName: `Zz${String(i).padStart(3, "0")}`, code: String(randomInt(0, 1e10)).padStart(10, "0"), totalPasses: 1, remainingPasses: 1 })) });
  });

  afterAll(async () => {
    server.close();
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.scan.deleteMany({ where: { eventId: { in: ids } } });
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: Object.values(names) } } });
    await db.$disconnect();
  });

  it("asistencia: resumen, quiénes ingresaron, quiénes no y los intentos rechazados", async () => {
    const r = await json(`/api/events/${ev}/reports/attendance`);
    expect(r.title).toBe("Reporte de asistencia");
    expect(r.sections.map((s: { title: string }) => s.title)).toEqual(["Resumen", "Ingresaron (1)", "No ingresaron (151)", "Intentos rechazados (1)"]);
    expect(r.sections[1].rows[0]).toContain("Asistio");
    expect(r.sections[3].rows[0]).toContain("9999999999");
    expect(r.sections[2].rows).toHaveLength(151);
  });

  it("PDF A4 con evento, fecha de generación, filtros y número de página en cada hoja", async () => {
    const res = await get(`/api/events/${ev}/reports/guests/pdf?inline=1`);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toMatch(/^inline; filename="reporte_guests_/);
    const pdf = await pdfText(res.body as unknown as Buffer);
    expect(pdf.total).toBeGreaterThan(2);
    pdf.pages.forEach((page, i) => {
      expect(page.text).toContain(`${tag} Gala`);
      expect(page.text).toContain("Generado:");
      expect(page.text).toContain("Filtros: ninguno");
      expect(page.text).toContain(`Página ${i + 1} de ${pdf.total}`);
      expect(page.text).toContain("Apellidos"); // la cabecera de la tabla se repite
    });
    // Cada fila aparece completa en una sola hoja
    for (const name of ["Zz000", "Zz074", "Zz149"]) {
      const pages = pdf.pages.filter((p) => p.text.includes(name));
      expect(pages).toHaveLength(1);
      expect(pages[0]!.text.split("\n").some((l) => l.includes(name) && l.includes("Relleno"))).toBe(true);
    }
    const info = new PDFParse({ data: new Uint8Array(res.body as unknown as Buffer) });
    const size = (await info.getInfo({ parsePageInfo: true })).pages[0]!;
    expect([Math.round(size.width), Math.round(size.height)]).toEqual([595, 842]);
    await info.destroy();
  });

  it("los filtros aplicados aparecen en el reporte", async () => {
    const r = await json(`/api/events/${ev}/reports/history?result=NOT_FOUND`);
    expect(r.filters).toEqual(["Resultado: Código inexistente"]);
    expect(r.sections[0].rows).toHaveLength(1);
    const g = await json(`/api/events/${ev}/reports/guests?q=asistio&status=entered`);
    expect(g.filters).toEqual(["Búsqueda: asistio", "Ya ingresaron"]);
    const pdf = await pdfText((await get(`/api/events/${ev}/reports/history/pdf?result=NOT_FOUND`)).body as unknown as Buffer);
    expect(pdf.text).toContain("Filtros: Resultado: Código inexistente");
  });

  it("resumen del panel y Excel de asistencia", async () => {
    const s = await json(`/api/events/${ev}/reports/summary`);
    expect(s.sections[0].rows).toContainEqual(["Pases consumidos", "1"]);
    const res = await get(`/api/events/${ev}/reports/attendance/xlsx`);
    expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="reporte_attendance_.*\.xlsx"$/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Resumen", "Ingresaron", "No ingresaron", "Intentos rechazados"]);
    expect(wb.getWorksheet("No ingresaron")!.rowCount).toBe(156);
  });

  it("errores y permisos", async () => {
    expect((await get(`/api/events/${ev}/reports/otro`)).status).toBe(400);
    expect((await get(`/api/events/${ev}/reports/guests/docx`)).status).toBe(400);
    expect((await get(`/api/events/${randomUUID()}/reports/summary`)).status).toBe(404);
    expect((await get(`/api/events/${ev}/reports/attendance/pdf`, staff)).status).toBe(403);
    expect((await get(`/api/events/${ev}/reports/attendance`, "")).status).toBe(401);
  });
});
