import { randomInt, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";

const prisma = await connectTestDb("panel e historial");
const PASSWORD = "Clave-Segura-123";

describe.skipIf(!prisma)("HU-19, HU-22 y HU-23 grupos, panel e historial", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const names = { admin: `adm_db_${run}`, staff: `stf_db_${run}` };
  const app = createApp({ prisma: db, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false });
  const server = app.listen(0);
  let admin = "";
  let staff = "";
  let staffId = "";

  const login = async (username: string) => {
    const res = await request(server).post("/api/auth/login").send({ username, password: PASSWORD });
    return (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(SESSION_COOKIE))!.split(";")[0]!;
  };
  const event = async (suffix: string) => (await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date(), venue: "Salón" } })).id;
  const guest = (eventId: string, passes = 5, over: Record<string, unknown> = {}) =>
    db.guest.create({ data: { eventId, firstName: "Ana", lastName: "Grupo", code: String(randomInt(0, 1e10)).padStart(10, "0"), totalPasses: passes, remainingPasses: passes, ...over } });
  const scan = (eventId: string, code: string, over: object = {}) => request(server).post("/api/scan").set("Cookie", staff).send({ eventId, code, ...over });
  const get = (url: string, cookie = admin) => request(server).get(url).set("Cookie", cookie);
  const left = async (id: string) => (await db.guest.findUniqueOrThrow({ where: { id } })).remainingPasses;

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({ data: [{ username: names.admin, passwordHash, role: "ADMIN" }, { username: names.staff, passwordHash, role: "STAFF" }] });
    [admin, staff] = await Promise.all([login(names.admin), login(names.staff)]);
    staffId = (await db.user.findUniqueOrThrow({ where: { username: names.staff } })).id;
  });

  afterAll(async () => {
    server.close();
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.scan.deleteMany({ where: { staffId } });
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: Object.values(names) } } });
    await db.$disconnect();
  });

  describe("HU-19 varias personas en un escaneo", () => {
    it("la consulta previa no descuenta ni registra ingreso", async () => {
      const ev = await event("Preview");
      const g = await guest(ev);
      const res = await scan(ev, g.code!, { preview: true });
      expect(res.body).toMatchObject({ result: "VALID", preview: true, guest: { passesRemaining: 5, passesTotal: 5 } });
      expect(await left(g.id)).toBe(5);
      expect(await db.scan.count({ where: { guestId: g.id } })).toBe(0);
    });

    it("descuenta las personas confirmadas (3 de 5) y lo registra", async () => {
      const ev = await event("Grupo");
      const g = await guest(ev);
      const res = await scan(ev, g.code!, { persons: 3 });
      expect(res.body).toMatchObject({ result: "VALID", guest: { passesRemaining: 2 } });
      expect((await db.scan.findFirstOrThrow({ where: { guestId: g.id } })).persons).toBe(3);
    });

    it("no descuenta más que los disponibles y dice cuántos quedan", async () => {
      const ev = await event("Exceso");
      const g = await guest(ev, 2);
      const res = await scan(ev, g.code!, { persons: 3 });
      expect(res.body).toMatchObject({ result: "NO_PASSES", message: "Solo quedan 2 pases" });
      expect(await left(g.id)).toBe(2);
    });

    it("la consulta previa avisa si se acaba de escanear", async () => {
      const ev = await event("Previa dup");
      const g = await guest(ev);
      await scan(ev, g.code!);
      const res = await scan(ev, g.code!, { preview: true });
      expect(res.body.secondsAgo).toBeGreaterThanOrEqual(0);
      expect(await left(g.id)).toBe(4);
    });

    it("grupos simultáneos nunca superan los pases", async () => {
      const ev = await event("Grupos a la vez");
      const g = await guest(ev, 10);
      const results = await Promise.all(Array.from({ length: 8 }, () => scan(ev, g.code!, { persons: 3, confirmDuplicate: true })));
      expect(results.filter((r) => r.body.result === "VALID")).toHaveLength(3);
      expect(await left(g.id)).toBe(1);
    });

    it.each([0, -1, 1.5, 101, "2"])("rechaza la cantidad %j", async (persons) => {
      const ev = await event("Cantidad");
      expect((await scan(ev, "1234567890", { persons })).status).toBe(400);
    });
  });

  describe("HU-22 panel y HU-23 historial", () => {
    let ev = "";
    beforeAll(async () => {
      ev = await event("Panel");
      const a = await guest(ev, 4, { lastName: "Uno" });
      await guest(ev, 6, { lastName: "Dos" });
      const other = await guest(await event("Ajeno"), 1, { firstName: "Secreto" });
      await scan(ev, a.code!, { persons: 3 });
      await scan(ev, "9999999999");
      await scan(ev, other.code!);
    });

    it("muestra pases totales, consumidos, pendientes y porcentaje de asistencia", async () => {
      const res = await get(`/api/events/${ev}/dashboard`);
      expect(res.body.stats).toEqual({ guests: 2, guestsEntered: 1, passes: 10, consumed: 3, pending: 7, attendance: 30, rejected: 2 });
      expect(res.body.recent).toHaveLength(3);
    });

    it("un evento vacío da ceros", async () => {
      const res = await get(`/api/events/${await event("Cero")}/dashboard`);
      expect(res.body.stats).toMatchObject({ guests: 0, passes: 0, attendance: 0 });
    });

    it("registra código, invitado, resultado, staff y hora, sin revelar invitados de otro evento", async () => {
      const res = await get(`/api/events/${ev}/scans`);
      expect(res.body.total).toBe(3);
      expect(res.body.staff).toEqual([{ id: staffId, username: names.staff }]);
      const valid = res.body.scans.find((s: { result: string }) => s.result === "VALID");
      expect(valid).toMatchObject({ guestName: "Ana Uno", persons: 3, staff: names.staff });
      expect(valid.createdAt).toBeTruthy();
      expect(JSON.stringify(res.body)).not.toContain("Secreto");
    });

    it("filtra por resultado, staff y rango horario", async () => {
      expect((await get(`/api/events/${ev}/scans?result=NOT_FOUND`)).body.total).toBe(1);
      expect((await get(`/api/events/${ev}/scans?staffId=${staffId}`)).body.total).toBe(3);
      expect((await get(`/api/events/${ev}/scans?staffId=${randomUUID()}`)).body.total).toBe(0);
      const past = new Date(Date.now() - 3600_000).toISOString();
      const future = new Date(Date.now() + 3600_000).toISOString();
      expect((await get(`/api/events/${ev}/scans?from=${past}&to=${future}`)).body.total).toBe(3);
      expect((await get(`/api/events/${ev}/scans?from=${future}`)).body.total).toBe(0);
      expect((await get(`/api/events/${ev}/scans?to=${past}`)).body.total).toBe(0);
      expect((await get(`/api/events/${ev}/scans?result=OTRO`)).status).toBe(400);
      expect((await get(`/api/events/${ev}/scans?from=ayer`)).status).toBe(400);
    });

    it("pagina, 404 y permisos", async () => {
      expect((await get(`/api/events/${ev}/scans?pageSize=2&page=2`)).body.scans).toHaveLength(1);
      expect((await get(`/api/events/${randomUUID()}/dashboard`)).status).toBe(404);
      for (const url of [`/api/events/${ev}/dashboard`, `/api/events/${ev}/scans`]) {
        expect((await get(url, staff)).status).toBe(403);
        expect((await get(url, "")).status).toBe(401);
      }
    });
  });
});
