import { randomInt, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";

const prisma = await connectTestDb("eventos");
const PASSWORD = "Clave-Segura-123";

describe.skipIf(!prisma)("HU-03 eventos", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const adminName = `adm_ev_${run}`;
  const staffName = `stf_ev_${run}`;
  const tag = `Prueba ${run}`;
  const app = createApp({ prisma: db, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false });
  let adminCookie = "";
  let staffCookie = "";

  async function login(username: string) {
    const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
    const raw = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    return raw.split(";")[0]!;
  }
  const valid = (over: Record<string, unknown> = {}) => ({
    name: `${tag} Gala`,
    date: "2026-12-05T19:00:00-05:00",
    venue: "Salón Imbabura (ficticio)",
    ...over,
  });
  const create = async (over: Record<string, unknown> = {}) => {
    const res = await request(app).post("/api/events").set("Cookie", adminCookie).send(valid(over));
    expect(res.status).toBe(201);
    return res.body.event as { id: string; name: string; date: string; venue: string; status: string };
  };
  const patch = (id: string, body: unknown) => request(app).patch(`/api/events/${id}`).set("Cookie", adminCookie).send(body as object);

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({
      data: [
        { username: adminName, passwordHash, role: "ADMIN" },
        { username: staffName, passwordHash, role: "STAFF" },
      ],
    });
    adminCookie = await login(adminName);
    staffCookie = await login(staffName);
  });

  afterAll(async () => {
    const events = await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } });
    const ids = events.map((e) => e.id);
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: [adminName, staffName] } } });
    await db.$disconnect();
  });

  describe("permisos", () => {
    it("sin sesión responde 401 en todas las rutas", async () => {
      const id = randomUUID();
      const statuses = await Promise.all([
        request(app).get("/api/events"),
        request(app).post("/api/events").send(valid()),
        request(app).get(`/api/events/${id}`),
        request(app).patch(`/api/events/${id}`).send({ name: "Otro nombre" }),
      ]);
      expect(statuses.map((r) => r.status)).toEqual([401, 401, 401, 401]);
    });

    it("el Staff recibe 403 y no puede crear ni modificar eventos", async () => {
      const ev = await create({ name: `${tag} Solo admin` });
      const res = await Promise.all([
        request(app).get("/api/events").set("Cookie", staffCookie),
        request(app).post("/api/events").set("Cookie", staffCookie).send(valid({ name: `${tag} Intruso` })),
        request(app).get(`/api/events/${ev.id}`).set("Cookie", staffCookie),
        request(app).patch(`/api/events/${ev.id}`).set("Cookie", staffCookie).send({ name: `${tag} Hackeado` }),
      ]);
      expect(res.map((r) => r.status)).toEqual([403, 403, 403, 403]);
      expect(await db.event.findFirst({ where: { name: `${tag} Intruso` } })).toBeNull();
      expect((await db.event.findUniqueOrThrow({ where: { id: ev.id } })).name).toBe(`${tag} Solo admin`);
    });
  });

  describe("crear", () => {
    it("crea un evento activo con nombre, fecha y lugar", async () => {
      const ev = await create();
      expect(ev).toMatchObject({ name: `${tag} Gala`, venue: "Salón Imbabura (ficticio)", status: "ACTIVE" });
      // 19:00 en Ecuador (UTC-5) = 00:00 UTC del día siguiente
      expect(ev.date).toBe("2026-12-06T00:00:00.000Z");
    });

    it("recorta espacios del nombre y el lugar", async () => {
      const ev = await create({ name: `  ${tag} Con espacios  `, venue: "  Auditorio  " });
      expect(ev.name).toBe(`${tag} Con espacios`);
      expect(ev.venue).toBe("Auditorio");
    });

    it.each([
      ["nombre muy corto", { name: "ab" }, /nombre/i],
      ["nombre vacío con espacios", { name: "    " }, /nombre/i],
      ["nombre de más de 120 caracteres", { name: "x".repeat(121) }, /120/],
      ["sin lugar", { venue: undefined }, /lugar/i],
      ["lugar muy corto", { venue: "x" }, /lugar/i],
      ["sin fecha", { date: undefined }, /fecha/i],
      ["fecha inventada", { date: "2026-13-45T10:00:00Z" }, /fecha/i],
      ["fecha en texto", { date: "mañana" }, /fecha/i],
      ["fecha sin hora ni zona", { date: "2026-12-05" }, /fecha/i],
      ["año fuera de rango", { date: "1999-12-05T10:00:00Z" }, /2000/],
      ["nombre que no es texto", { name: 12345 }, /nombre/i],
    ])("rechaza %s con 400 y mensaje en español", async (_n, over, msg) => {
      const res = await request(app).post("/api/events").set("Cookie", adminCookie).send(valid(over));
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(msg);
    });

    it("rechaza un cuerpo vacío", async () => {
      const res = await request(app).post("/api/events").set("Cookie", adminCookie).send({});
      expect(res.status).toBe(400);
    });

    it("ignora campos extra como el estado o el id", async () => {
      const id = randomUUID();
      const ev = await create({ name: `${tag} Extra`, status: "ARCHIVED", id });
      expect(ev.status).toBe("ACTIVE");
      expect(ev.id).not.toBe(id);
    });

    it("no es vulnerable a inyección SQL en el nombre (se guarda como texto)", async () => {
      const name = `${tag} '); DROP TABLE events;--`;
      const ev = await create({ name });
      expect(ev.name).toBe(name);
      expect(await db.event.count()).toBeGreaterThan(0);
    });
  });

  describe("consultar", () => {
    it("lista por defecto activos e inactivos, no archivados, de fecha más reciente a más antigua", async () => {
      const old = await create({ name: `${tag} Lista antiguo`, date: "2026-01-10T10:00:00-05:00" });
      const recent = await create({ name: `${tag} Lista reciente`, date: "2026-11-10T10:00:00-05:00" });
      const off = await create({ name: `${tag} Lista inactivo`, date: "2026-06-10T10:00:00-05:00" });
      const arch = await create({ name: `${tag} Lista archivado`, date: "2026-07-10T10:00:00-05:00" });
      await patch(off.id, { status: "INACTIVE" });
      await patch(arch.id, { status: "ARCHIVED" });

      const res = await request(app).get("/api/events").set("Cookie", adminCookie);
      expect(res.status).toBe(200);
      const mine = res.body.events.filter((e: { name: string }) => e.name.startsWith(`${tag} Lista`));
      expect(mine.map((e: { id: string }) => e.id)).toEqual([recent.id, off.id, old.id]);
    });

    it("con status=ARCHIVED lista solo los archivados", async () => {
      const res = await request(app).get("/api/events?status=ARCHIVED").set("Cookie", adminCookie);
      expect(res.status).toBe(200);
      expect(res.body.events.length).toBeGreaterThan(0);
      expect(res.body.events.every((e: { status: string }) => e.status === "ARCHIVED")).toBe(true);
    });

    it("rechaza un estado inválido en el filtro", async () => {
      const res = await request(app).get("/api/events?status=BORRADO").set("Cookie", adminCookie);
      expect(res.status).toBe(400);
    });

    it("obtiene un evento por id; 404 si no existe; 400 si el id no es válido", async () => {
      const ev = await create({ name: `${tag} Detalle` });
      const ok = await request(app).get(`/api/events/${ev.id}`).set("Cookie", adminCookie);
      expect(ok.status).toBe(200);
      expect(ok.body.event.name).toBe(`${tag} Detalle`);
      expect((await request(app).get(`/api/events/${randomUUID()}`).set("Cookie", adminCookie)).status).toBe(404);
      expect((await request(app).get("/api/events/no-es-uuid").set("Cookie", adminCookie)).status).toBe(400);
    });
  });

  describe("editar, desactivar y archivar", () => {
    it("edita nombre, fecha y lugar", async () => {
      const ev = await create({ name: `${tag} Editar` });
      const res = await patch(ev.id, { name: `${tag} Editado`, venue: "Nuevo lugar", date: "2027-03-01T08:30:00-05:00" });
      expect(res.status).toBe(200);
      expect(res.body.event).toMatchObject({ name: `${tag} Editado`, venue: "Nuevo lugar", date: "2027-03-01T13:30:00.000Z" });
    });

    it("una edición parcial no toca los demás campos", async () => {
      const ev = await create({ name: `${tag} Parcial` });
      const res = await patch(ev.id, { venue: "Solo cambia el lugar" });
      expect(res.body.event).toMatchObject({ name: `${tag} Parcial`, venue: "Solo cambia el lugar", date: ev.date });
    });

    it("rechaza cambios vacíos o inválidos", async () => {
      const ev = await create({ name: `${tag} Inválido` });
      expect((await patch(ev.id, {})).status).toBe(400);
      expect((await patch(ev.id, { name: "x" })).status).toBe(400);
      expect((await patch(ev.id, { status: "BORRADO" })).status).toBe(400);
      expect((await patch("no-es-uuid", { name: "Algo valido" })).status).toBe(400);
      expect((await patch(randomUUID(), { name: "Algo valido" })).status).toBe(404);
    });

    it("desactiva y reactiva un evento", async () => {
      const ev = await create({ name: `${tag} Desactivar` });
      expect((await patch(ev.id, { status: "INACTIVE" })).body.event.status).toBe("INACTIVE");
      expect((await patch(ev.id, { status: "ACTIVE" })).body.event.status).toBe("ACTIVE");
    });

    it("archiva y restaura; el evento archivado no se puede editar", async () => {
      const ev = await create({ name: `${tag} Archivar` });
      expect((await patch(ev.id, { status: "ARCHIVED" })).body.event.status).toBe("ARCHIVED");

      const blocked = await patch(ev.id, { name: `${tag} No debería cambiar` });
      expect(blocked.status).toBe(409);
      expect(blocked.body.error).toMatch(/archivado/i);
      expect((await db.event.findUniqueOrThrow({ where: { id: ev.id } })).name).toBe(`${tag} Archivar`);

      // Restaurar y editar en el mismo paso sí está permitido
      const restored = await patch(ev.id, { status: "ACTIVE", name: `${tag} Restaurado` });
      expect(restored.status).toBe(200);
      expect(restored.body.event).toMatchObject({ status: "ACTIVE", name: `${tag} Restaurado` });
    });

    it("archivar no borra los invitados del evento", async () => {
      const ev = await create({ name: `${tag} Con invitados` });
      const code = String(randomInt(0, 10_000_000_000)).padStart(10, "0");
      await db.guest.create({
        data: { eventId: ev.id, firstName: "Ana", lastName: "Ficticia", code, totalPasses: 2, remainingPasses: 2 },
      });
      await patch(ev.id, { status: "ARCHIVED" });
      expect(await db.guest.count({ where: { eventId: ev.id } })).toBe(1);
    });

    it("no existe una ruta para borrar eventos", async () => {
      const ev = await create({ name: `${tag} No borrar` });
      const res = await request(app).delete(`/api/events/${ev.id}`).set("Cookie", adminCookie);
      expect(res.status).toBe(404);
      expect(await db.event.findUnique({ where: { id: ev.id } })).not.toBeNull();
    });
  });
});
