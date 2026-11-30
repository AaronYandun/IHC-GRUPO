import { randomInt, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { zipSync } from "fflate";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, type AppDeps } from "./app.js";
import { hashPassword } from "./auth/password.js";
import { SESSION_COOKIE } from "./auth/sessions.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import { assertReasonableZip, readTabular } from "./import/tabular.js";
import { makeXlsx, sample } from "./import/test-helpers.js";
import { LoginLimiter } from "./security.js";
import { connectTestDb } from "./test/db.js";

describe("límite de intentos de login", () => {
  it("bloquea tras el máximo y se libera al pasar la ventana o al acertar", () => {
    let t = 0;
    const l = new LoginLimiter(3, 1000, () => t);
    for (let i = 0; i < 3; i++) {
      expect(l.isBlocked("k")).toBe(false);
      l.fail("k");
    }
    expect(l.isBlocked("k")).toBe(true);
    expect(l.isBlocked("otro")).toBe(false);
    t = 1001;
    expect(l.isBlocked("k")).toBe(false);
    l.fail("k");
    l.success("k");
    expect(l.isBlocked("k")).toBe(false);
  });
});

describe("archivos Excel maliciosos", () => {
  it("rechaza un ZIP que al descomprimirse sería enorme", async () => {
    const bomb = Buffer.from(zipSync({ "xl/big.xml": new Uint8Array(101 * 1024 * 1024) }, { level: 9 }));
    expect(bomb.length).toBeLessThan(5 * 1024 * 1024); // pasaría el límite de subida
    expect(() => assertReasonableZip(bomb)).toThrow(/descomprimirse/);
    await expect(readTabular(bomb, "bomba.xlsx")).rejects.toThrow(/descomprimirse/);
  });

  it("acepta un Excel normal", async () => {
    const ok = await makeXlsx(sample(["Ana", "Ejemplo", "", "", 1]));
    expect(() => assertReasonableZip(ok)).not.toThrow();
  });
});

const prisma = await connectTestDb("seguridad y privacidad");
const PASSWORD = "Clave-Segura-123";

describe.skipIf(!prisma)("HU-26 y HU-29", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const names = { admin: `adm_se_${run}`, staff: `stf_se_${run}` };
  const base: AppDeps = { prisma: db, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false };
  const app = createApp(base);
  let admin = "";
  let staff = "";
  let staffId = "";

  const login = async (username: string) => {
    const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
    return (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(SESSION_COOKIE))!.split(";")[0]!;
  };
  const post = (url: string, body: object, cookie = admin) => request(app).post(url).set("Cookie", cookie).send(body);

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({ data: [{ username: names.admin, passwordHash, role: "ADMIN" }, { username: names.staff, passwordHash, role: "STAFF" }] });
    [admin, staff] = await Promise.all([login(names.admin), login(names.staff)]);
    staffId = (await db.user.findUniqueOrThrow({ where: { username: names.staff } })).id;
  });

  afterAll(async () => {
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.scan.deleteMany({ where: { staffId } });
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: Object.values(names) } } });
    await db.$disconnect();
  });

  it("tras varios fallos responde 429, incluso con la clave correcta", async () => {
    const strict = createApp({ ...base, loginLimiter: new LoginLimiter(3) });
    const attempt = (password: string) => request(strict).post("/api/auth/login").send({ username: names.admin, password });
    for (let i = 0; i < 3; i++) expect((await attempt("mala")).status).toBe(401);
    const blocked = await attempt(PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Demasiados intentos/);
  });

  it("rechaza cambios pedidos desde otro sitio", async () => {
    const res = await request(app).post("/api/events").set("Cookie", admin).set("Sec-Fetch-Site", "cross-site").send({});
    expect(res.status).toBe(403);
    expect((await request(app).get("/api/events").set("Cookie", admin).set("Sec-Fetch-Site", "cross-site")).status).toBe(200);
  });

  it("en producción sirve la aplicación web sin tapar la API; la cookie es Secure", async () => {
    const dir = path.join(os.tmpdir(), `client-${run}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "index.html"), "<title>QR Eventos</title>");
    const prod = createApp({ ...base, clientDir: dir, secureCookies: true, trustProxy: true });
    expect((await request(prod).get("/eventos/cualquiera")).text).toContain("QR Eventos");
    expect((await request(prod).get("/api/no-existe")).status).toBe(404);
    const res = await request(prod).post("/api/auth/login").send({ username: names.admin, password: PASSWORD });
    expect(String(res.headers["set-cookie"])).toMatch(/Secure/);
    expect(res.headers["content-security-policy"]).toContain("default-src 'self'");
    await fs.rm(dir, { recursive: true, force: true });
  });

  async function closedEvent(suffix: string) {
    const event = await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date(), venue: "Salón" } });
    const g = await db.guest.create({ data: { eventId: event.id, firstName: "Persona", lastName: "Real", email: "real@correo.test", phone: "0990000001", code: String(randomInt(0, 1e10)).padStart(10, "0"), totalPasses: 2, remainingPasses: 2 } });
    await post("/api/scan", { eventId: event.id, code: g.code }, staff);
    await post("/api/scan", { eventId: event.id, code: "texto con datos de alguien" }, staff);
    return { event, g };
  }

  it("anonimiza un evento archivado conservando las cifras", async () => {
    const { event, g } = await closedEvent("Anonimizar");
    expect((await post(`/api/events/${event.id}/anonymize`, { confirm: event.name })).status).toBe(409); // aún activo
    await db.event.update({ where: { id: event.id }, data: { status: "ARCHIVED" } });
    expect((await post(`/api/events/${event.id}/anonymize`, { confirm: "otro" })).status).toBe(400);
    expect((await post(`/api/events/${event.id}/anonymize`, { confirm: event.name }, staff)).status).toBe(403);
    const res = await post(`/api/events/${event.id}/anonymize`, { confirm: event.name });
    expect(res.body).toEqual({ anonymized: 1 });
    expect(await db.guest.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ firstName: "Invitado", lastName: "#1", email: null, phone: null, remainingPasses: 1 });
    const scans = await db.scan.findMany({ where: { eventId: event.id } });
    expect(scans).toHaveLength(2);
    expect(JSON.stringify(scans)).not.toContain("datos de alguien");
  });

  it("elimina por completo un evento archivado con sus datos", async () => {
    const { event, g } = await closedEvent("Eliminar");
    await db.event.update({ where: { id: event.id }, data: { status: "ARCHIVED" } });
    expect((await post(`/api/events/${event.id}/purge`, {})).status).toBe(400);
    expect((await post(`/api/events/${event.id}/purge`, { confirm: event.name })).body).toEqual({ deletedGuests: 1 });
    expect(await db.event.findUnique({ where: { id: event.id } })).toBeNull();
    expect(await db.guest.findUnique({ where: { id: g.id } })).toBeNull();
    expect(await db.scan.count({ where: { eventId: event.id } })).toBe(0);
    expect((await post(`/api/events/${randomUUID()}/purge`, { confirm: "x" })).status).toBe(404);
  });
});
