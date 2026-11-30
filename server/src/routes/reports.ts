import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { listGuestsSchema } from "../guests/schemas.js";
import { idParamSchema, sendValidationError } from "../http.js";
import { XLSX_CONTENT_TYPE } from "../import/template.js";
import { slugPart } from "../qr/filenames.js";
import { buildReport, REPORT_TYPES, reportPdf, reportXlsx, type ReportType } from "../reports/build.js";
import { eventStats, findScans, scanFilterSchema, scanPageSchema, scanWhere } from "../reports/queries.js";

const guard = [requireAuth, requireRole("ADMIN")];

const reportParams = z.object({
  id: z.uuid({ error: "Identificador inválido" }),
  type: z.enum(REPORT_TYPES as [string, ...string[]], { error: "Reporte desconocido" }),
});
const reportQuery = scanFilterSchema.extend({ q: listGuestsSchema.shape.q, status: listGuestsSchema.shape.status });
const PREVIEW_ROWS = 200;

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

  // Reportes: vista previa (JSON), PDF para imprimir o guardar, y Excel
  router.get("/events/:id/reports/:type{/:format}", ...guard, async (req, res) => {
    const params = reportParams.safeParse(req.params);
    const query = reportQuery.safeParse(req.query);
    const format = z.enum(["pdf", "xlsx"], { error: "Formato desconocido" }).optional().safeParse(req.params.format);
    if (!params.success) return void sendValidationError(res, params.error);
    if (!query.success) return void sendValidationError(res, query.error);
    if (!format.success) return void sendValidationError(res, format.error);

    const report = await buildReport(prisma, params.data.id, params.data.type as ReportType, query.data);
    if (!report) return void res.status(404).json({ error: "Evento no encontrado" });

    if (!format.data) {
      const sections = report.sections.map((s) => ({ ...s, total: s.rows.length, rows: s.rows.slice(0, PREVIEW_ROWS) }));
      return void res.json({ ...report, sections });
    }
    const fileName = `reporte_${params.data.type}_${slugPart(report.eventName, 40)}.${format.data}`;
    const buffer = format.data === "pdf" ? await reportPdf(report) : await reportXlsx(report);
    const disposition = req.query.inline === "1" ? "inline" : "attachment";
    res.set({
      "Content-Type": format.data === "pdf" ? "application/pdf" : XLSX_CONTENT_TYPE,
      "Content-Disposition": `${disposition}; filename="${fileName}"`,
    });
    res.send(buffer);
  });

  return router;
}
