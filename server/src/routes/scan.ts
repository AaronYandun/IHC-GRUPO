import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { sendValidationError } from "../http.js";
import { scanCode } from "../scan/scan.js";

// Lo pueden usar el Staff y el administrador
const guard = [requireAuth, requireRole("STAFF", "ADMIN")];

const scanBodySchema = z.object({
  eventId: z.uuid({ error: "Elige un evento" }),
  // Se acepta cualquier texto (un QR puede traer cualquier cosa); el servicio decide si es un código válido
  code: z.string({ error: "Falta el código" }).max(500, "El código es demasiado largo"),
  confirmDuplicate: z.boolean().optional(),
  // Personas que ingresan con este escaneo (HU-19); por defecto 1
  persons: z.number({ error: "Cantidad de personas inválida" }).int("Cantidad de personas inválida").min(1, "Debe ingresar al menos 1 persona").max(100).optional(),
  preview: z.boolean().optional(),
});

export interface ScanRouterOptions {
  /** Segundos en los que un reescaneo advierte «ya escaneado». */
  duplicateWindowSeconds: number;
}

/** Verificación en el ingreso (HU-14 a HU-18, HU-20): elegir evento y validar códigos. */
export function scanRouter(prisma: PrismaClient, options: ScanRouterOptions): Router {
  const router = Router();

  // Eventos entre los que el Staff puede elegir: solo los activos, sin datos de invitados
  router.get("/scan/events", ...guard, async (_req, res) => {
    const events = await prisma.event.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, name: true, date: true, venue: true },
      orderBy: [{ date: "desc" }, { name: "asc" }],
    });
    res.json({ events });
  });

  router.post("/scan", ...guard, async (req, res) => {
    const body = scanBodySchema.safeParse(req.body);
    if (!body.success) return void sendValidationError(res, body.error);

    const event = await prisma.event.findUnique({ where: { id: body.data.eventId }, select: { status: true } });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado. Elige otro evento." });
    if (event.status !== "ACTIVE") return void res.status(409).json({ error: "Este evento no está activo. Elige otro evento." });

    const outcome = await scanCode(prisma, {
      eventId: body.data.eventId,
      rawCode: body.data.code,
      staffId: req.user!.id,
      confirmDuplicate: body.data.confirmDuplicate ?? false,
      persons: body.data.persons ?? 1,
      preview: body.data.preview ?? false,
      duplicateWindowSeconds: options.duplicateWindowSeconds,
    });
    res.json(outcome);
  });

  return router;
}
