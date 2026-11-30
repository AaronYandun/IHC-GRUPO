import { randomInt } from "node:crypto";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { isUniqueViolation } from "../http.js";

type Db = PrismaClient | Prisma.TransactionClient;

const CODE_SPACE = 10_000_000_000; // 10^10 códigos posibles: 0000000000 a 9999999999
const LOOKUP_CHUNK = 1000;

export const CODE_PATTERN = /^[0-9]{10}$/;

/**
 * Un código de 10 dígitos aleatorio criptográfico (crypto.randomInt), con ceros a la
 * izquierda cuando toca. Es TEXTO: nunca se convierte a número al guardarlo.
 */
export function randomCode(): string {
  return String(randomInt(0, CODE_SPACE)).padStart(10, "0");
}

/**
 * Genera `count` códigos distintos entre sí y que no existen todavía en ningún evento
 * (el código es único en todo el sistema). `rng` solo se cambia en pruebas.
 */
export async function generateUniqueCodes(db: Db, count: number, rng: () => string = randomCode): Promise<string[]> {
  const accepted = new Set<string>();
  for (let round = 0; accepted.size < count; round++) {
    if (round > 50) throw new Error("No se pudieron generar códigos únicos");

    const candidates = new Set<string>();
    while (candidates.size < count - accepted.size) {
      const code = rng();
      if (!accepted.has(code)) candidates.add(code);
    }

    // Se descartan los que ya existen en la base
    const list = [...candidates];
    const taken = new Set<string>();
    for (let i = 0; i < list.length; i += LOOKUP_CHUNK) {
      const rows = await db.guest.findMany({ where: { code: { in: list.slice(i, i + LOOKUP_CHUNK) } }, select: { code: true } });
      for (const r of rows) if (r.code) taken.add(r.code);
      // Un código revocado tampoco se vuelve a usar
      const revoked = await db.revokedCode.findMany({ where: { code: { in: list.slice(i, i + LOOKUP_CHUNK) } }, select: { code: true } });
      for (const r of revoked) taken.add(r.code);
    }
    for (const code of list) if (!taken.has(code)) accepted.add(code);
  }
  return [...accepted];
}

/**
 * Asigna un código nuevo a cada invitado de `ids` que todavía no tiene uno.
 * Devuelve cuántos recibieron código.
 */
export async function assignCodes(db: Db, ids: string[], rng?: () => string): Promise<number> {
  if (ids.length === 0) return 0;
  const codes = await generateUniqueCodes(db, ids.length, rng);
  let assigned = 0;
  for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) {
    const chunkIds = ids.slice(i, i + LOOKUP_CHUNK);
    const chunkCodes = codes.slice(i, i + LOOKUP_CHUNK);
    // Una sola sentencia por bloque; "code IS NULL" impide pisar un código ya asignado
    assigned += await db.$executeRaw`
      UPDATE guests AS g SET code = v.code, updated_at = now()
      FROM unnest(${chunkIds}::uuid[], ${chunkCodes}::text[]) AS v(id, code)
      WHERE g.id = v.id AND g.code IS NULL`;
  }
  return assigned;
}

/**
 * Repite la operación si dos procesos eligieron el mismo código a la vez y la base
 * lo rechazó por la restricción de unicidad (muy improbable, pero posible).
 */
export async function retryOnCodeCollision<T>(fn: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      if (i >= attempts || !isUniqueViolation(err)) throw err;
    }
  }
}
