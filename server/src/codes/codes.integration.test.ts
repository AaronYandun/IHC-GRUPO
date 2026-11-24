import { randomInt, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { isUniqueViolation } from "../http.js";
import { connectTestDb } from "../test/db.js";
import { decodeQr } from "../test/qr.js";
import { assignCodes, generateUniqueCodes } from "./generate.js";

const prisma = await connectTestDb("códigos y QR");
const PASSWORD = "Clave-Segura-123";

/** Respuesta binaria (imagen) para supertest. */
const binary = (r: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  r.on("data", (c: Buffer) => chunks.push(c));
  r.on("end", () => cb(null, Buffer.concat(chunks)));
};

describe.skipIf(!prisma)("HU-08 y HU-09 códigos y QR", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const adminName = `adm_cq_${run}`;
  const staffName = `stf_cq_${run}`;
  const app = createApp({ prisma: db, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false });
  let adminCookie = "";
  let staffCookie = "";

  async function login(username: string) {
    const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
    const raw = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    return raw.split(";")[0]!;
  }
  const newEvent = async (suffix: string, status: "ACTIVE" | "ARCHIVED" = "ACTIVE") =>
    (await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date("2026-12-05T19:00:00Z"), venue: "Salón ficticio", status } })).id;
  /** Crea invitados sin código (como quedarían tras una carga antigua). */
  const newGuests = async (eventId: string, count: number, withCode = false) => {
    await db.guest.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        eventId,
        firstName: `Nombre${String(i).padStart(4, "0")}`,
        lastName: `Apellido${String(i).padStart(4, "0")}`,
        totalPasses: 2,
        remainingPasses: 2,
        code: withCode ? String(randomInt(0, 10_000_000_000)).padStart(10, "0") : null,
      })),
    });
    return db.guest.findMany({ where: { eventId }, orderBy: { lastName: "asc" } });
  };
  const generate = (eventId: string, cookie = adminCookie) => request(app).post(`/api/events/${eventId}/generate`).set("Cookie", cookie);
  const qr = (guestId: string, query = "", cookie = adminCookie) => request(app).get(`/api/guests/${guestId}/qr.png${query}`).set("Cookie", cookie).buffer(true).parse(binary);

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
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: [adminName, staffName] } } });
    await db.$disconnect();
  });

  describe("permisos", () => {
    it("sin sesión 401 y para el Staff 403 en todas las rutas; el Staff no ve ni un código", async () => {
      const ev = await newEvent("Permisos");
      const [g] = await newGuests(ev, 1, true);
      await generate(ev);
      const routes = [
        (c?: string) => request(app).get(`/api/events/${ev}/guests`).set("Cookie", c ?? ""),
        (c?: string) => request(app).post(`/api/events/${ev}/generate`).set("Cookie", c ?? ""),
        (c?: string) => request(app).post(`/api/guests/${g!.id}/qr/regenerate`).set("Cookie", c ?? ""),
        (c?: string) => request(app).get(`/api/guests/${g!.id}/qr.png`).set("Cookie", c ?? ""),
      ];
      for (const call of routes) {
        expect((await call()).status).toBe(401);
        const asStaff = await call(staffCookie);
        expect(asStaff.status).toBe(403);
        expect(JSON.stringify(asStaff.body)).not.toContain(g!.code!);
      }
    });
  });

  describe("HU-08 asignación de códigos", () => {
    it("asigna un código de 10 dígitos único a cada invitado sin código", async () => {
      const ev = await newEvent("Asignar");
      await newGuests(ev, 25);
      const res = await generate(ev);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ codesAssigned: 25, qrGenerated: 25 });
      const guests = await db.guest.findMany({ where: { eventId: ev } });
      for (const g of guests) expect(g.code).toMatch(/^[0-9]{10}$/);
      expect(new Set(guests.map((g) => g.code)).size).toBe(25);
    });

    it("no cambia los códigos que ya existen y es idempotente", async () => {
      const ev = await newEvent("Idempotente");
      const before = await newGuests(ev, 5, true);
      const first = await generate(ev);
      expect(first.body).toEqual({ codesAssigned: 0, qrGenerated: 5 });
      const second = await generate(ev);
      expect(second.body).toEqual({ codesAssigned: 0, qrGenerated: 0 });
      const after = await db.guest.findMany({ where: { eventId: ev }, orderBy: { lastName: "asc" } });
      expect(after.map((g) => g.code)).toEqual(before.map((g) => g.code));
    });

    it("el código es único en todo el sistema: nunca repite el de otro evento", async () => {
      const a = await newEvent("Global A");
      const b = await newEvent("Global B");
      await newGuests(a, 40);
      await newGuests(b, 40);
      await Promise.all([generate(a), generate(b)]);
      const codes = (await db.guest.findMany({ where: { eventId: { in: [a, b] } }, select: { code: true } })).map((g) => g.code);
      expect(codes).toHaveLength(80);
      expect(new Set(codes).size).toBe(80);
    });

    it("descarta un código que ya existe aunque el azar lo elija", async () => {
      const ev = await newEvent("Choque");
      const [taken] = await newGuests(ev, 1, true);
      const takenCode = taken!.code!;
      // Un "azar" que primero repite el código existente y luego da códigos nuevos
      const queue = [takenCode, takenCode, "0000000001", "0000000002"];
      const codes = await generateUniqueCodes(db, 2, () => queue.shift() ?? "0000000003");
      expect(codes).not.toContain(takenCode);
      expect(codes).toEqual(["0000000001", "0000000002"]);
    });

    it("assignCodes no pisa un código que ya está asignado", async () => {
      const ev = await newEvent("No pisar");
      const [g] = await newGuests(ev, 1, true);
      const assigned = await assignCodes(db, [g!.id]);
      expect(assigned).toBe(0);
      expect((await db.guest.findUniqueOrThrow({ where: { id: g!.id } })).code).toBe(g!.code);
    });

    it("la base rechaza un código repetido en una sentencia directa y se detecta como choque", async () => {
      const ev = await newEvent("Choque SQL");
      const [a, b] = await newGuests(ev, 2, true);
      const err = await db.$executeRaw`UPDATE guests SET code = ${a!.code} WHERE id = ${b!.id}::uuid`.catch((e: unknown) => e);
      expect(isUniqueViolation(err)).toBe(true);
    });

    it("dos generaciones simultáneas no duplican ni pierden códigos", async () => {
      const ev = await newEvent("Simultáneo");
      await newGuests(ev, 60);
      const [a, b] = await Promise.all([generate(ev), generate(ev)]);
      expect(a.body.codesAssigned + b.body.codesAssigned).toBe(60);
      expect(await db.guest.count({ where: { eventId: ev, code: null } })).toBe(0);
    });

    it("evento inexistente 404, id inválido 400 y evento archivado 409 (sin cambios)", async () => {
      expect((await generate(randomUUID())).status).toBe(404);
      expect((await generate("no-es-uuid")).status).toBe(400);
      const arch = await newEvent("Archivado", "ARCHIVED");
      await newGuests(arch, 2);
      const res = await generate(arch);
      expect(res.status).toBe(409);
      expect(await db.guest.count({ where: { eventId: arch, code: null } })).toBe(2);
    });

    it("genera códigos y QR de 5.000 invitados sin bloquearse (HU-28)", async () => {
      const ev = await newEvent("Lista grande");
      await newGuests(ev, 5000);
      const started = Date.now();
      const res = await generate(ev);
      expect(res.body).toEqual({ codesAssigned: 5000, qrGenerated: 5000 });
      const codes = (await db.guest.findMany({ where: { eventId: ev }, select: { code: true } })).map((g) => g.code);
      expect(new Set(codes).size).toBe(5000);
      expect(codes.every((c) => /^[0-9]{10}$/.test(c ?? ""))).toBe(true);
      expect(Date.now() - started).toBeLessThan(30_000);
    }, 90_000);
  });

  describe("lista con códigos y estado del QR", () => {
    it("pagina, ordena por apellido y resume cuántos tienen código y QR", async () => {
      const ev = await newEvent("Lista");
      await newGuests(ev, 5);
      await generate(ev);
      await newGuests(ev, 0);
      await db.guest.create({ data: { eventId: ev, firstName: "Zulema", lastName: "Zzz", totalPasses: 1, remainingPasses: 1 } }); // sin código

      const p1 = await request(app).get(`/api/events/${ev}/guests?pageSize=4`).set("Cookie", adminCookie);
      expect(p1.status).toBe(200);
      expect(p1.body).toMatchObject({ page: 1, pageSize: 4, total: 6, summary: { total: 6, withCode: 5, withQr: 5 } });
      expect(p1.body.guests.map((g: { lastName: string }) => g.lastName)).toEqual(["Apellido0000", "Apellido0001", "Apellido0002", "Apellido0003"]);
      expect(p1.body.guests[0]).toMatchObject({ firstName: "Nombre0000", totalPasses: 2, remainingPasses: 2 });
      expect(p1.body.guests[0].code).toMatch(/^[0-9]{10}$/);

      const p2 = await request(app).get(`/api/events/${ev}/guests?pageSize=4&page=2`).set("Cookie", adminCookie);
      expect(p2.body.guests.map((g: { lastName: string }) => g.lastName)).toEqual(["Apellido0004", "Zzz"]);
      expect(p2.body.guests[1]).toMatchObject({ code: null, qrGeneratedAt: null });
    });

    it("solo trae invitados del evento pedido", async () => {
      const a = await newEvent("Solo A");
      const b = await newEvent("Solo B");
      await newGuests(a, 3);
      await newGuests(b, 2);
      const res = await request(app).get(`/api/events/${b}/guests`).set("Cookie", adminCookie);
      expect(res.body.total).toBe(2);
    });

    it.each(["page=0", "page=abc", "pageSize=0", "pageSize=101"])("rechaza la consulta inválida %s", async (q) => {
      const ev = await newEvent("Consulta");
      const res = await request(app).get(`/api/events/${ev}/guests?${q}`).set("Cookie", adminCookie);
      expect(res.status).toBe(400);
    });

    it("evento inexistente 404", async () => {
      expect((await request(app).get(`/api/events/${randomUUID()}/guests`).set("Cookie", adminCookie)).status).toBe(404);
    });
  });

  describe("HU-09 imagen del QR", () => {
    it("el QR se lee y contiene SOLO el código del invitado (nada de datos personales)", async () => {
      const ev = await newEvent("QR");
      await newGuests(ev, 3);
      await generate(ev);
      const guests = await db.guest.findMany({ where: { eventId: ev } });
      for (const g of guests) {
        const res = await qr(g.id);
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toBe("image/png");
        expect(res.headers["cache-control"]).toBe("no-store");
        const text = decodeQr(res.body as unknown as Buffer);
        expect(text).toBe(g.code);
        expect(text).not.toMatch(/Nombre|Apellido/);
      }
    });

    it("un código con ceros a la izquierda se lee completo desde el servidor", async () => {
      const ev = await newEvent("QR ceros");
      const g = await db.guest.create({ data: { eventId: ev, firstName: "Ana", lastName: "Ceros", code: "0000012345", totalPasses: 1, remainingPasses: 1, qrGeneratedAt: new Date() } }).catch(async () => {
        await db.guest.deleteMany({ where: { code: "0000012345" } });
        return db.guest.create({ data: { eventId: ev, firstName: "Ana", lastName: "Ceros", code: "0000012345", totalPasses: 1, remainingPasses: 1, qrGeneratedAt: new Date() } });
      });
      expect(decodeQr((await qr(g.id)).body as unknown as Buffer)).toBe("0000012345");
    });

    it("acepta ?size= y respeta los límites", async () => {
      const ev = await newEvent("QR tamaño");
      await newGuests(ev, 1);
      await generate(ev);
      const g = (await db.guest.findFirst({ where: { eventId: ev } }))!;
      const big = await qr(g.id, "?size=1024");
      expect((big.body as unknown as Buffer).readUInt32BE(16)).toBe(1024); // ancho en la cabecera PNG
      expect(decodeQr(big.body as unknown as Buffer)).toBe(g.code);
      expect((await qr(g.id, "?size=50")).status).toBe(400);
      expect((await qr(g.id, "?size=5000")).status).toBe(400);
      expect((await qr(g.id, "?size=abc")).status).toBe(400);
    });

    it("no hay imagen si no hay código o aún no se generó el QR", async () => {
      const ev = await newEvent("QR pendiente");
      const [noCode] = await newGuests(ev, 1);
      const noQr = await db.guest.create({ data: { eventId: ev, firstName: "Luis", lastName: "SinQr", code: String(randomInt(0, 1e10)).padStart(10, "0"), totalPasses: 1, remainingPasses: 1 } });
      const a = await qr(noCode!.id);
      expect(a.status).toBe(404);
      const b = await qr(noQr.id);
      expect(b.status).toBe(404);
      expect(JSON.stringify(b.body)).not.toContain(noQr.code!);
    });

    it("invitado inexistente 404 e id inválido 400", async () => {
      expect((await qr(randomUUID())).status).toBe(404);
      expect((await qr("no-es-uuid")).status).toBe(400);
    });
  });

  describe("regenerar el QR de una persona", () => {
    it("actualiza la fecha del QR pero el código y la imagen quedan idénticos", async () => {
      const ev = await newEvent("Regenerar");
      await newGuests(ev, 2);
      await generate(ev);
      const before = (await db.guest.findFirst({ where: { eventId: ev }, orderBy: { lastName: "asc" } }))!;
      const imageBefore = (await qr(before.id)).body as unknown as Buffer;
      await new Promise((r) => setTimeout(r, 20));

      const res = await request(app).post(`/api/guests/${before.id}/qr/regenerate`).set("Cookie", adminCookie);
      expect(res.status).toBe(200);
      expect(res.body.guest.code).toBe(before.code);
      expect(new Date(res.body.guest.qrGeneratedAt).getTime()).toBeGreaterThan(before.qrGeneratedAt!.getTime());

      const after = await db.guest.findUniqueOrThrow({ where: { id: before.id } });
      expect(after.code).toBe(before.code);
      expect(after.totalPasses).toBe(before.totalPasses);
      expect(((await qr(before.id)).body as unknown as Buffer).equals(imageBefore)).toBe(true);
    });

    it("no regenera a un invitado sin código (409), ni inexistente (404), ni de evento archivado (409)", async () => {
      const ev = await newEvent("Regenerar errores");
      const [noCode] = await newGuests(ev, 1);
      expect((await request(app).post(`/api/guests/${noCode!.id}/qr/regenerate`).set("Cookie", adminCookie)).status).toBe(409);
      expect((await request(app).post(`/api/guests/${randomUUID()}/qr/regenerate`).set("Cookie", adminCookie)).status).toBe(404);
      expect((await request(app).post("/api/guests/no-es-uuid/qr/regenerate").set("Cookie", adminCookie)).status).toBe(400);

      const arch = await newEvent("Regenerar archivado", "ARCHIVED");
      const [g] = await newGuests(arch, 1, true);
      expect((await request(app).post(`/api/guests/${g!.id}/qr/regenerate`).set("Cookie", adminCookie)).status).toBe(409);
    });
  });
});
