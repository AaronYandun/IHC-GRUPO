import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { assignCodes, retryOnCodeCollision } from "../codes/generate.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { idParamSchema, sendValidationError } from "../http.js";
import { QR_DEFAULT_SIZE, QR_MAX_SIZE, QR_MIN_SIZE, renderQrPng } from "../qr/render.js";

const guard = [requireAuth, requireRole("ADMIN")];

const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1, "La página debe ser 1 o mayor").default(1),
  pageSize: z.coerce.number().int().min(1).max(100, "Máximo 100 invitados por página").default(50),
});

const qrQuerySchema = z.object({
  size: z.coerce
    .number({ error: "El tamaño debe ser un número" })
    .int()
    .min(QR_MIN_SIZE, `El tamaño mínimo es ${QR_MIN_SIZE} píxeles`)
    .max(QR_MAX_SIZE, `El tamaño máximo es ${QR_MAX_SIZE} píxeles`)
    .default(QR_DEFAULT_SIZE),
});

const guestFields = {
  id: true,
  firstName: true,
  lastName: true,
  code: true,
  totalPasses: true,
  remainingPasses: true,
  qrGeneratedAt: true,
} as const;

/**
 * Códigos y QR de los invitados (HU-08, HU-09). Solo administrador.
 * El QR se dibuja al pedirlo a partir del código; la base solo guarda el código y
 * cuándo se generó el QR, así nunca puede quedar un QR distinto del código.
 */
export function guestsRouter(prisma: PrismaClient): Router {
  const router = Router();

  // Lista de invitados con su código y estado del QR (paginada)
  router.get("/events/:id/guests", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const query = listQuerySchema.safeParse(req.query);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!query.success) return void sendValidationError(res, query.error);

    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { id: true } });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado" });

    const { page, pageSize } = query.data;
    const where = { eventId: event.id };
    const [guests, total, withCode, withQr] = await Promise.all([
      prisma.guest.findMany({
        where,
        select: guestFields,
        orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.guest.count({ where }),
      prisma.guest.count({ where: { ...where, code: { not: null } } }),
      prisma.guest.count({ where: { ...where, qrGeneratedAt: { not: null } } }),
    ]);
    res.json({ guests, page, pageSize, total, summary: { total, withCode, withQr } });
  });

  // Generación en lote: asigna código a quien no lo tiene y genera el QR de todos los pendientes
  router.post("/events/:id/generate", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);

    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { id: true, status: true } });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado" });
    if (event.status === "ARCHIVED") {
      return void res.status(409).json({ error: "No se pueden generar códigos en un evento archivado. Restáuralo primero." });
    }

    const result = await retryOnCodeCollision(() =>
      prisma.$transaction(
        async (tx) => {
          // Mismo candado que la importación: no se mezclan dos operaciones sobre un evento
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${event.id}))`;
          const missing = await tx.guest.findMany({ where: { eventId: event.id, code: null }, select: { id: true } });
          const codesAssigned = await assignCodes(
            tx,
            missing.map((g) => g.id),
          );
          const { count: qrGenerated } = await tx.guest.updateMany({
            where: { eventId: event.id, code: { not: null }, qrGeneratedAt: null },
            data: { qrGeneratedAt: new Date() },
          });
          return { codesAssigned, qrGenerated };
        },
        { timeout: 60_000, maxWait: 10_000 },
      ),
    );
    res.json(result);
  });

  // Regenerar el QR de un invitado: el código NO cambia
  router.post("/guests/:id/qr/regenerate", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);

    const guest = await prisma.guest.findUnique({ where: { id: id.data.id }, select: { id: true, code: true, event: { select: { status: true } } } });
    if (!guest) return void res.status(404).json({ error: "Invitado no encontrado" });
    if (guest.event.status === "ARCHIVED") {
      return void res.status(409).json({ error: "El evento está archivado. Restáuralo primero." });
    }
    if (!guest.code) return void res.status(409).json({ error: "Este invitado todavía no tiene código. Genera los códigos primero." });

    const updated = await prisma.guest.update({ where: { id: guest.id }, data: { qrGeneratedAt: new Date() }, select: guestFields });
    res.json({ guest: updated });
  });

  // Imagen PNG del QR
  router.get("/guests/:id/qr.png", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const query = qrQuerySchema.safeParse(req.query);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!query.success) return void sendValidationError(res, query.error);

    const guest = await prisma.guest.findUnique({ where: { id: id.data.id }, select: { code: true, qrGeneratedAt: true } });
    if (!guest) return void res.status(404).json({ error: "Invitado no encontrado" });
    if (!guest.code) return void res.status(404).json({ error: "Este invitado todavía no tiene código." });
    if (!guest.qrGeneratedAt) return void res.status(404).json({ error: "El QR de este invitado aún no se generó." });

    const png = await renderQrPng(guest.code, query.data.size);
    res.set({ "Content-Type": "image/png", "Content-Disposition": "inline" });
    res.send(png);
  });

  return router;
}
