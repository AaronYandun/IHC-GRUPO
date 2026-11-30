import { randomInt, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PrismaClient } from "./generated/prisma/client.js";
import { connectTestDb } from "./test/db.js";

// Pruebas de integración: necesitan PostgreSQL con las migraciones aplicadas.
// Si la base no responde se omiten y se avisa en consola (no es un "pasó" real).
const prisma = await connectTestDb("esquema");

describe.skipIf(!prisma)("esquema de base de datos", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  let eventId: string;
  let otherEventId: string;
  let staffId: string;
  // Código de 10 dígitos aleatorio (con ceros a la izquierda cuando toca)
  const nextCode = () => String(randomInt(0, 10_000_000_000)).padStart(10, "0");

  const guestData = (over: Record<string, unknown> = {}) => ({
    eventId,
    firstName: "Ana",
    lastName: "Prueba",
    code: nextCode(),
    totalPasses: 3,
    remainingPasses: 3,
    ...over,
  });

  beforeAll(async () => {
    const e1 = await db.event.create({ data: { name: `Evento ${run}`, date: new Date(), venue: "Sala ficticia" } });
    const e2 = await db.event.create({ data: { name: `Otro ${run}`, date: new Date(), venue: "Sala ficticia 2" } });
    const u = await db.user.create({ data: { username: `staff_${run}`, passwordHash: "hash-ficticio", role: "STAFF" } });
    eventId = e1.id;
    otherEventId = e2.id;
    staffId = u.id;
  });

  afterAll(async () => {
    await db.scan.deleteMany({ where: { staffId } });
    await db.guest.deleteMany({ where: { eventId: { in: [eventId, otherEventId] } } });
    await db.event.deleteMany({ where: { id: { in: [eventId, otherEventId] } } });
    await db.user.deleteMany({ where: { id: staffId } });
    await db.$disconnect();
  });

  it("guarda el código como texto y conserva los ceros a la izquierda", async () => {
    await db.guest.deleteMany({ where: { code: "0000012345" } }); // por si quedó de otra ejecución
    const g = await db.guest.create({ data: guestData({ code: "0000012345" }) });
    expect(g.code).toBe("0000012345");
    expect(typeof g.code).toBe("string");
    expect(g.code).toHaveLength(10);
    await db.guest.delete({ where: { id: g.id } });
  });

  it("el código puede estar vacío hasta que se asigne (varios invitados sin código)", async () => {
    const a = await db.guest.create({ data: guestData({ code: null }) });
    const b = await db.guest.create({ data: guestData({ code: null }) });
    expect([a.code, b.code]).toEqual([null, null]);
  });

  it("todas las tablas tienen seguridad por filas activada (la API pública de Supabase no puede leerlas)", async () => {
    const open = await db.$queryRaw<{ table: string }[]>`
      SELECT c.relname AS table FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`;
    expect(open).toEqual([]);
  });

  it("la columna es CHAR(10) en PostgreSQL", async () => {
    const rows = await db.$queryRaw<{ data_type: string; character_maximum_length: number }[]>`
      SELECT data_type, character_maximum_length FROM information_schema.columns
      WHERE table_name = 'guests' AND column_name = 'code'`;
    expect(rows[0]).toEqual({ data_type: "character", character_maximum_length: 10 });
  });

  it("el código es único en todo el sistema (incluso entre eventos)", async () => {
    const code = nextCode();
    await db.guest.create({ data: guestData({ code }) });
    await expect(db.guest.create({ data: guestData({ code, eventId: otherEventId }) })).rejects.toThrow();
  });

  it.each(["123", "12345abcde", "12345 6789", "12345678901", "-123456789"])(
    "rechaza el código inválido %j",
    async (code) => {
      await expect(db.guest.create({ data: guestData({ code }) })).rejects.toThrow();
    },
  );

  it("rechaza pases restantes mayores que los totales", async () => {
    await expect(db.guest.create({ data: guestData({ totalPasses: 2, remainingPasses: 3 }) })).rejects.toThrow();
  });

  it("rechaza pases restantes negativos", async () => {
    await expect(db.guest.create({ data: guestData({ remainingPasses: -1 }) })).rejects.toThrow();
  });

  it("rechaza un total de pases menor a 1", async () => {
    await expect(db.guest.create({ data: guestData({ totalPasses: 0, remainingPasses: 0 }) })).rejects.toThrow();
  });

  it("la base impide que los pases restantes bajen de 0", async () => {
    const g = await db.guest.create({ data: guestData({ totalPasses: 1, remainingPasses: 1 }) });
    await expect(
      db.$executeRaw`UPDATE guests SET remaining_passes = remaining_passes - 2 WHERE id = ${g.id}::uuid`,
    ).rejects.toThrow();
    const after = await db.guest.findUniqueOrThrow({ where: { id: g.id } });
    expect(after.remainingPasses).toBe(1);
  });

  it("el nombre de usuario es único", async () => {
    await expect(
      db.user.create({ data: { username: `staff_${run}`, passwordHash: "otro", role: "ADMIN" } }),
    ).rejects.toThrow();
  });

  it("no permite borrar un evento que tiene invitados", async () => {
    await db.guest.create({ data: guestData({ eventId: otherEventId }) });
    await expect(db.event.delete({ where: { id: otherEventId } })).rejects.toThrow();
  });

  it("registra un escaneo aunque el código no exista (sin invitado asociado)", async () => {
    const scan = await db.scan.create({
      data: { codeEntered: "9999999999", staffId, result: "NOT_FOUND" },
    });
    expect(scan.guestId).toBeNull();
    expect(scan.persons).toBe(1);
  });
});
