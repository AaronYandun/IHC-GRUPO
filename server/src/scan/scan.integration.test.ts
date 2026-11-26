import { randomInt, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";
import { scanCode } from "./scan.js";

const prisma = await connectTestDb("escaneo");
const PASSWORD = "Clave-Segura-123";

const code10 = () => String(randomInt(0, 10_000_000_000)).padStart(10, "0");

describe.skipIf(!prisma)("HU-14 a HU-18 y HU-20 escaneo y descuento de pases", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const names = { admin: `adm_sc_${run}`, staff: `stf_sc_${run}`, staff2: `stf2_sc_${run}` };
  const baseDeps = { pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false };
  const app = createApp({ ...baseDeps, prisma: db, scanDuplicateSeconds: 10 });
  let adminCookie = "";
  let staffCookie = "";
  let staff2Cookie = "";
  let staffId = "";
  let eventA = "";
  let eventB = "";

  async function login(username: string) {
    const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
    const raw = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    return raw.split(";")[0]!;
  }
  const newEvent = async (suffix: string, status: "ACTIVE" | "INACTIVE" | "ARCHIVED" = "ACTIVE") =>
    (await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date("2026-12-05T19:00:00Z"), venue: "Salón ficticio", status } })).id;
  const newGuest = (eventId: string, over: Record<string, unknown> = {}) =>
    db.guest.create({
      data: { eventId, firstName: "Ana", lastName: "Ejemplo", code: code10(), totalPasses: 3, remainingPasses: 3, email: "ana@correo.test", phone: "0990000001", ...over },
    });
  const scan = (code: unknown, over: Record<string, unknown> = {}, cookie = staffCookie, a = app) =>
    request(a).post("/api/scan").set("Cookie", cookie).send({ eventId: eventA, code, ...over });
  const remaining = async (id: string) => (await db.guest.findUniqueOrThrow({ where: { id } })).remainingPasses;
  const scansOf = (guestId: string) => db.scan.findMany({ where: { guestId }, orderBy: { createdAt: "asc" } });

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({
      data: [
        { username: names.admin, passwordHash, role: "ADMIN" },
        { username: names.staff, passwordHash, role: "STAFF" },
        { username: names.staff2, passwordHash, role: "STAFF" },
      ],
    });
    [adminCookie, staffCookie, staff2Cookie] = await Promise.all([login(names.admin), login(names.staff), login(names.staff2)]);
    staffId = (await db.user.findUniqueOrThrow({ where: { username: names.staff } })).id;
    eventA = await newEvent("Evento A");
    eventB = await newEvent("Evento B");
  });

  afterAll(async () => {
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    const users = (await db.user.findMany({ where: { username: { in: Object.values(names) } }, select: { id: true } })).map((u) => u.id);
    await db.scan.deleteMany({ where: { OR: [{ eventId: { in: ids } }, { staffId: { in: users } }] } });
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  });

  describe("permisos y selección de evento (HU-14)", () => {
    it("sin sesión 401 en ambas rutas", async () => {
      expect((await request(app).get("/api/scan/events")).status).toBe(401);
      expect((await request(app).post("/api/scan").send({ eventId: eventA, code: "1234567890" })).status).toBe(401);
    });

    it("el Staff y el administrador pueden escanear", async () => {
      const g = await newGuest(eventA);
      expect((await scan(g.code, {}, staffCookie)).body.result).toBe("VALID");
      expect((await scan(g.code, { confirmDuplicate: true }, adminCookie)).body.result).toBe("VALID");
    });

    it("el Staff solo puede elegir eventos activos, sin datos de invitados", async () => {
      const inactive = await newEvent("Inactivo", "INACTIVE");
      const archived = await newEvent("Archivado", "ARCHIVED");
      const res = await request(app).get("/api/scan/events").set("Cookie", staffCookie);
      expect(res.status).toBe(200);
      const mine = res.body.events.filter((e: { name: string }) => e.name.startsWith(tag));
      const ids = mine.map((e: { id: string }) => e.id);
      expect(ids).toEqual(expect.arrayContaining([eventA, eventB]));
      expect(ids).not.toContain(inactive);
      expect(ids).not.toContain(archived);
      expect(Object.keys(mine[0]).sort()).toEqual(["date", "id", "name", "venue"]);
    });

    it("no se escanea en un evento inactivo (409), archivado (409) ni inexistente (404)", async () => {
      const inactive = await newEvent("Inactivo 2", "INACTIVE");
      const archived = await newEvent("Archivado 2", "ARCHIVED");
      const g = await newGuest(inactive);
      const a = await scan(g.code, { eventId: inactive });
      expect(a.status).toBe(409);
      expect(a.body.error).toMatch(/no está activo/);
      expect((await scan(g.code, { eventId: archived })).status).toBe(409);
      expect((await scan(g.code, { eventId: randomUUID() })).status).toBe(404);
      expect(await remaining(g.id)).toBe(3);
    });

    it("un QR de otro evento se rechaza con un mensaje claro y sin revelar nada del otro evento", async () => {
      const other = await newGuest(eventB, { firstName: "Personaje", lastName: "Secreto" });
      const res = await scan(other.code);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ result: "WRONG_EVENT", message: "Este código pertenece a otro evento" });
      expect(JSON.stringify(res.body)).not.toMatch(/Personaje|Secreto|Evento B/);
      expect(await remaining(other.id)).toBe(3);
      const logged = await scansOf(other.id);
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({ result: "WRONG_EVENT", eventId: eventA, staffId });
    });
  });

  describe("entradas inválidas del endpoint", () => {
    it.each([
      ["sin evento", { eventId: undefined }],
      ["evento que no es uuid", { eventId: "abc" }],
      ["sin código", { code: undefined }],
      ["código numérico (no texto)", { code: 1234567890 }],
      ["código de más de 500 caracteres", { code: "1".repeat(501) }],
      ["confirmDuplicate que no es booleano", { confirmDuplicate: "si" }],
    ])("responde 400: %s", async (_n, over) => {
      const res = await request(app).post("/api/scan").set("Cookie", staffCookie).send({ eventId: eventA, code: "1234567890", ...over });
      expect(res.status).toBe(400);
    });
  });

  describe("HU-18 descuento de pases", () => {
    it("un escaneo válido descuenta exactamente 1 pase y muestra nombre y pases restantes", async () => {
      const g = await newGuest(eventA, { totalPasses: 5, remainingPasses: 5 });
      const res = await scan(g.code);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        result: "VALID",
        message: "Ingreso permitido",
        guest: { firstName: "Ana", lastName: "Ejemplo", passesRemaining: 4, passesTotal: 5 },
      });
      expect(await remaining(g.id)).toBe(4);
    });

    it("registra el escaneo con quién, dónde y qué código", async () => {
      const g = await newGuest(eventA);
      await scan(g.code);
      const [row] = await scansOf(g.id);
      expect(row).toMatchObject({ result: "VALID", codeEntered: g.code, eventId: eventA, staffId, persons: 1 });
    });

    it("al Staff solo se le muestra nombre y pases: nunca correo ni teléfono", async () => {
      const g = await newGuest(eventA);
      const res = await scan(g.code);
      expect(Object.keys(res.body.guest).sort()).toEqual(["firstName", "lastName", "passesRemaining", "passesTotal"]);
      expect(JSON.stringify(res.body)).not.toMatch(/correo|0990000001|@/);
    });

    it("funciona con códigos que empiezan en 0 y tolera espacios o saltos de línea alrededor", async () => {
      const code = "00" + code10().slice(2);
      const g = await newGuest(eventA, { code });
      expect((await scan(`  ${code}\n`)).body.result).toBe("VALID");
      expect(await remaining(g.id)).toBe(2);
    });

    it("al agotarse los pases los siguientes escaneos se rechazan y el contador nunca baja de 0", async () => {
      const g = await newGuest(eventA, { totalPasses: 2, remainingPasses: 2 });
      const results: string[] = [];
      for (let i = 0; i < 5; i++) results.push((await scan(g.code, { confirmDuplicate: true })).body.result);
      expect(results).toEqual(["VALID", "VALID", "NO_PASSES", "NO_PASSES", "NO_PASSES"]);
      expect(await remaining(g.id)).toBe(0);
      const rows = await scansOf(g.id);
      expect(rows.filter((r) => r.result === "VALID")).toHaveLength(2);
      expect(rows.filter((r) => r.result === "NO_PASSES")).toHaveLength(3);
    });

    it("«Pases agotados» muestra quién es y que le quedan 0", async () => {
      const g = await newGuest(eventA, { totalPasses: 1, remainingPasses: 0, firstName: "Luis", lastName: "Agotado" });
      const res = await scan(g.code);
      expect(res.body).toEqual({
        result: "NO_PASSES",
        message: "Pases agotados",
        guest: { firstName: "Luis", lastName: "Agotado", passesRemaining: 0, passesTotal: 1 },
      });
    });

    it("el servicio admite descontar varios pases a la vez, pero nunca más de los que hay", async () => {
      const g = await newGuest(eventA, { totalPasses: 3, remainingPasses: 3 });
      const base = { eventId: eventA, rawCode: g.code!, staffId, duplicateWindowSeconds: 0 };
      expect((await scanCode(db, { ...base, persons: 2 })).guest?.passesRemaining).toBe(1);
      expect((await scanCode(db, { ...base, persons: 2 })).result).toBe("NO_PASSES");
      expect(await remaining(g.id)).toBe(1);
    });
  });

  describe("HU-17 resultados que no descuentan", () => {
    it("código inexistente → NOT_FOUND y queda registrado", async () => {
      const res = await scan("9999999999");
      expect(res.body).toEqual({ result: "NOT_FOUND", message: "El código no existe" });
      const logged = await db.scan.findFirst({ where: { codeEntered: "9999999999", staffId, result: "NOT_FOUND" } });
      expect(logged).toMatchObject({ guestId: null, eventId: eventA });
    });

    it.each([
      ["texto cualquiera", "hola"],
      ["una URL", "https://ejemplo.test/?c=1234567890"],
      ["9 dígitos", "123456789"],
      ["11 dígitos", "12345678901"],
      ["dígitos con espacio", "12345 67890"],
      ["dígitos de otro alfabeto", "١٢٣٤٥٦٧٨٩٠"],
      ["vacío", ""],
      ["solo espacios", "     "],
      ["inyección SQL", "' OR '1'='1' --"],
    ])("QR que no es un código de entrada (%s) → INVALID", async (_n, code) => {
      const res = await scan(code);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ result: "INVALID", message: "El QR no es un código de entrada válido" });
    });

    it("un contenido larguísimo se registra recortado", async () => {
      await scan("x".repeat(400));
      const logged = await db.scan.findFirst({ where: { staffId, result: "INVALID", codeEntered: { startsWith: "xxxx" } } });
      expect(logged!.codeEntered.length).toBeLessThanOrEqual(64);
    });

    it("invitado desactivado → REVOKED, sin descontar", async () => {
      const g = await newGuest(eventA, { active: false, firstName: "Rosa", lastName: "Revocada" });
      const res = await scan(g.code);
      expect(res.body).toMatchObject({ result: "REVOKED", message: "Código revocado o invitado desactivado", guest: { passesRemaining: 3 } });
      expect(await remaining(g.id)).toBe(3);
      expect((await scansOf(g.id))[0]!.result).toBe("REVOKED");
    });
  });

  describe("HU-20 prevención de doble consumo", () => {
    it("un reescaneo inmediato advierte «ya escaneado» ANTES de descontar", async () => {
      const g = await newGuest(eventA);
      expect((await scan(g.code)).body.guest.passesRemaining).toBe(2);
      const again = await scan(g.code);
      expect(again.body).toMatchObject({ result: "DUPLICATE", message: "Ya escaneado", canConfirm: true, guest: { passesRemaining: 2 } });
      expect(again.body.secondsAgo).toBeGreaterThanOrEqual(0);
      expect(again.body.secondsAgo).toBeLessThanOrEqual(10);
      expect(await remaining(g.id)).toBe(2); // no se descontó
      expect((await scansOf(g.id)).map((s) => s.result)).toEqual(["VALID", "DUPLICATE"]);
    });

    it("si el Staff confirma, sí se registra otro ingreso", async () => {
      const g = await newGuest(eventA);
      await scan(g.code);
      const confirmed = await scan(g.code, { confirmDuplicate: true });
      expect(confirmed.body).toMatchObject({ result: "VALID", guest: { passesRemaining: 1 } });
      expect(await remaining(g.id)).toBe(1);
    });

    it("pasada la ventana ya no advierte", async () => {
      const g = await newGuest(eventA);
      await scan(g.code);
      await db.scan.updateMany({ where: { guestId: g.id }, data: { createdAt: new Date(Date.now() - 11_000) } });
      const res = await scan(g.code);
      expect(res.body).toMatchObject({ result: "VALID", guest: { passesRemaining: 1 } });
    });

    it("la ventana se puede desactivar (0 segundos)", async () => {
      const off = createApp({ ...baseDeps, prisma: db, scanDuplicateSeconds: 0 });
      const g = await newGuest(eventA);
      await scan(g.code, {}, staffCookie, off);
      expect((await scan(g.code, {}, staffCookie, off)).body.result).toBe("VALID");
      expect(await remaining(g.id)).toBe(1);
    });

    it("si ya no quedan pases se dice «Pases agotados», no «ya escaneado»", async () => {
      const g = await newGuest(eventA, { totalPasses: 1, remainingPasses: 1 });
      expect((await scan(g.code)).body.result).toBe("VALID");
      expect((await scan(g.code)).body.result).toBe("NO_PASSES");
    });

    it("escanear a otra persona justo después no dispara la advertencia", async () => {
      const a = await newGuest(eventA);
      const b = await newGuest(eventA);
      expect((await scan(a.code)).body.result).toBe("VALID");
      expect((await scan(b.code)).body.result).toBe("VALID");
    });

    it("dos Staff escaneando el MISMO código a la vez: uno entra y el otro recibe la advertencia", async () => {
      const g = await newGuest(eventA, { totalPasses: 3, remainingPasses: 3 });
      const [a, b] = await Promise.all([scan(g.code, {}, staffCookie), scan(g.code, {}, staff2Cookie)]);
      expect([a.body.result, b.body.result].sort()).toEqual(["DUPLICATE", "VALID"]);
      expect(await remaining(g.id)).toBe(2);
    });

    it("diez escaneos simultáneos sin confirmar consumen un solo pase", async () => {
      const g = await newGuest(eventA, { totalPasses: 10, remainingPasses: 10 });
      const results = await Promise.all(Array.from({ length: 10 }, (_, i) => scan(g.code, {}, i % 2 ? staffCookie : staff2Cookie)));
      expect(results.filter((r) => r.body.result === "VALID")).toHaveLength(1);
      expect(results.filter((r) => r.body.result === "DUPLICATE")).toHaveLength(9);
      expect(await remaining(g.id)).toBe(9);
    });

    it("veinticinco escaneos simultáneos confirmados NUNCA consumen más pases de los disponibles", async () => {
      const g = await newGuest(eventA, { totalPasses: 5, remainingPasses: 5 });
      const results = await Promise.all(
        Array.from({ length: 25 }, (_, i) => scan(g.code, { confirmDuplicate: true }, i % 2 ? staffCookie : staff2Cookie)),
      );
      expect(results.every((r) => r.status === 200)).toBe(true);
      expect(results.filter((r) => r.body.result === "VALID")).toHaveLength(5);
      expect(results.filter((r) => r.body.result === "NO_PASSES")).toHaveLength(20);
      expect(await remaining(g.id)).toBe(0);
      expect((await scansOf(g.id)).filter((s) => s.result === "VALID")).toHaveLength(5);
    });

    it("la base lo garantiza aunque se salte el candado: el descuento directo no pasa de 0", async () => {
      const g = await newGuest(eventA, { totalPasses: 2, remainingPasses: 2 });
      const decrement = () =>
        db.$executeRaw`UPDATE guests SET remaining_passes = remaining_passes - 1 WHERE id = ${g.id}::uuid AND remaining_passes >= 1`;
      const counts = await Promise.all(Array.from({ length: 20 }, decrement));
      expect(counts.reduce((a, b) => a + b, 0)).toBe(2); // solo 2 sentencias lograron descontar
      expect(await remaining(g.id)).toBe(0);
    });

    it("muchos invitados distintos escaneados a la vez funcionan sin bloquearse entre sí", async () => {
      const guests = await Promise.all(Array.from({ length: 40 }, () => newGuest(eventA)));
      const started = Date.now();
      const results = await Promise.all(guests.map((g, i) => scan(g.code, {}, i % 2 ? staffCookie : staff2Cookie)));
      expect(results.every((r) => r.body.result === "VALID")).toBe(true);
      expect(Date.now() - started).toBeLessThan(15_000);
    });
  });

  describe("rapidez", () => {
    it("validar un código tarda mucho menos que los 2 segundos del requisito (HU-15)", async () => {
      const g = await newGuest(eventA);
      await scan(g.code, { confirmDuplicate: true }); // calienta conexiones
      const times: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t = Date.now();
        await scan(g.code, { confirmDuplicate: true });
        times.push(Date.now() - t);
      }
      expect(Math.max(...times)).toBeLessThan(2000);
    });
  });
});
