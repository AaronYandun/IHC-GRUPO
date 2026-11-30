import { Router } from "express";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { idParamSchema, sendValidationError } from "../http.js";
import { eventStats, findScans, scanPageSchema, scanWhere } from "../reports/queries.js";

const guard = [requireAuth, requireRole("ADMIN")];

/** Panel en vivo e historial de escaneos (HU-22, HU-23). Solo administrador. */
export function reportsRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/events/:id/dashboard", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);
    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { id: true } });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado" });
    const [stats, recent] = await Promise.all([eventStats(prisma, event.id), findScans(prisma, event.id, {}, { skip: 0, take: 8 })]);
    res.json({ stats, recent, generatedAt: new Date() });
  });

  router.get("/events/:id/scans", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const query = scanPageSchema.safeParse(req.query);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!query.success) return void sendValidationError(res, query.error);
    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { id: true } });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado" });

    const { page, pageSize, ...filter } = query.data;
    const [scans, total, staff] = await Promise.all([
      findScans(prisma, event.id, filter, { skip: (page - 1) * pageSize, take: pageSize }),
      prisma.scan.count({ where: scanWhere(event.id, filter) }),
      // Quienes han escaneado en este evento, para el filtro
      prisma.user.findMany({ where: { scans: { some: { eventId: event.id } } }, select: { id: true, username: true }, orderBy: { username: "asc" } }),
    ]);
    res.json({ scans, page, pageSize, total, staff });
  });

  return router;
}
