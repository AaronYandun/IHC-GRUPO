import type { Response } from "express";
import { z, type ZodError } from "zod";

/** Responde 400 con un mensaje en español y el detalle por campo. */
export function sendValidationError(res: Response, error: ZodError, summary?: string) {
  const details = error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
  res.status(400).json({ error: summary ?? details[0]?.message ?? "Datos inválidos", details });
}

/**
 * ¿Es un error de restricción única? Prisma lo reporta como P2002 en consultas normales
 * y como P2010 (con el código 23505 de PostgreSQL) en consultas SQL directas.
 */
export function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { code, message, meta } = err as { code?: unknown; message?: unknown; meta?: unknown };
  if (code === "P2002") return true;
  if (code === "P2010") {
    const detail = `${String(message ?? "")} ${JSON.stringify(meta ?? {})}`;
    return /23505|UniqueConstraintViolation|duplicate key/i.test(detail);
  }
  return false;
}

/** Parámetro `:id` de la ruta: debe ser un UUID. */
export const idParamSchema = z.object({
  id: z.uuid({ error: "Identificador inválido" }),
});
