import type { Response } from "express";
import { z, type ZodError } from "zod";

/** Responde 400 con un mensaje en español y el detalle por campo. */
export function sendValidationError(res: Response, error: ZodError, summary?: string) {
  const details = error.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
  res.status(400).json({ error: summary ?? details[0]?.message ?? "Datos inválidos", details });
}

/** ¿Es el error de restricción única de Prisma (P2002)? */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2002";
}

/** Parámetro `:id` de la ruta: debe ser un UUID. */
export const idParamSchema = z.object({
  id: z.uuid({ error: "Identificador inválido" }),
});
