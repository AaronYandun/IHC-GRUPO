import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { DESIGNS, type CredentialData } from "../credentials/layout.js";
import { writeCredentialsPdf } from "../credentials/pdf.js";
import { renderCredentialPng } from "../credentials/png.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { guestFilter } from "../guests/service.js";
import { listGuestsSchema } from "../guests/schemas.js";
import { idParamSchema, sendValidationError } from "../http.js";
import { qrFileName, slugPart } from "../qr/filenames.js";
import { MAX_ZIP_SELECTION, ZipJobError, type ZipJobs } from "../qr/zipJobs.js";

const guard = [requireAuth, requireRole("ADMIN")];

const design = z.enum(DESIGNS as [string, ...string[]], { error: "Diseño inválido" }).transform((d) => d as (typeof DESIGNS)[number]);

const pdfBodySchema = z.object({
  design,
  // Invitados elegidos; sin ellos se usa la búsqueda y el filtro (por defecto, todos)
  guestIds: z.array(z.uuid({ error: "Hay un identificador inválido" })).min(1, "Selecciona al menos un invitado").max(MAX_ZIP_SELECTION).optional(),
  q: listGuestsSchema.shape.q,
  status: listGuestsSchema.shape.status,
});

const pngQuerySchema = z.object({ design: design.default("card"), download: z.enum(["0", "1"]).default("0") });

const eventFields = { name: true, date: true, venue: true } as const;

/** Credenciales: imagen de una, PDF de varias y registro de impresiones (HU-10b, HU-31, HU-32). */
export function credentialsRouter(prisma: PrismaClient, jobs: ZipJobs): Router {
  const router = Router();

  // Imagen de la credencial: vista previa (por diseño) o descarga
  router.get("/guests/:id/credential.png", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const query = pngQuerySchema.safeParse(req.query);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!query.success) return void sendValidationError(res, query.error);

    const guest = await prisma.guest.findUnique({
      where: { id: id.data.id },
      select: { code: true, firstName: true, lastName: true, totalPasses: true, qrGeneratedAt: true, event: { select: eventFields } },
    });
    if (!guest) return void res.status(404).json({ error: "Invitado no encontrado" });
    if (!guest.code) return void res.status(404).json({ error: "Este invitado todavía no tiene código." });
    // La credencial lleva el QR: queda marcado como generado
    if (!guest.qrGeneratedAt) await prisma.guest.update({ where: { id: id.data.id }, data: { qrGeneratedAt: new Date() } });

    const png = await renderCredentialPng(
      { code: guest.code, firstName: guest.firstName, lastName: guest.lastName, passes: guest.totalPasses, eventName: guest.event.name, eventDate: guest.event.date, venue: guest.event.venue },
      query.data.design,
    );
    res.set("Content-Type", "image/png");
    if (query.data.download === "1") {
      res.set("Content-Disposition", `attachment; filename="credencial_${qrFileName(guest.code, guest.lastName, guest.firstName)}"`);
    }
    res.send(png);
  });

  // PDF con las credenciales, generado en el servidor en segundo plano
  router.post("/events/:id/credentials", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = pdfBodySchema.safeParse(req.body);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!body.success) return void sendValidationError(res, body.error);

    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: eventFields });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado" });

    const { guestIds, q, status } = body.data;
    const where = guestIds ? { eventId: id.data.id, id: { in: guestIds } } : await guestFilter(prisma, id.data.id, { q, status });
    const found = await prisma.guest.findMany({
      where,
      select: { id: true, code: true, firstName: true, lastName: true, totalPasses: true, active: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
    });
    // No se imprimen invitados desactivados ni sin código
    const guests = found.filter((g) => g.code && g.active);
    if (guests.length === 0) return void res.status(409).json({ error: "No hay credenciales para imprimir con esa selección." });
    const requested = guestIds ? new Set(guestIds).size : found.length;

    const cards: CredentialData[] = guests.map((g) => ({
      code: g.code!,
      firstName: g.firstName,
      lastName: g.lastName,
      passes: g.totalPasses,
      eventName: event.name,
      eventDate: event.date,
      venue: event.venue,
    }));

    try {
      const job = jobs.launch(req.user!.id, {
        total: cards.length,
        skipped: requested - guests.length,
        fileName: `credenciales_${slugPart(event.name, 50)}_${body.data.design}.pdf`,
        extension: "pdf",
        contentType: "application/pdf",
        print: { design: body.data.design, guests: guests.map((g) => ({ id: g.id, code: g.code! })) },
        write: async (filePath, tick) => {
          await writeCredentialsPdf(filePath, cards, body.data.design, tick);
          await prisma.guest.updateMany({ where: { id: { in: guests.map((g) => g.id) }, qrGeneratedAt: null }, data: { qrGeneratedAt: new Date() } });
        },
      });
      res.status(202).json({ job });
    } catch (err) {
      if (err instanceof ZipJobError) return void res.status(err.status).json({ error: err.message });
      throw err;
    }
  });

  // Se llama al pulsar "Imprimir": registra quién, cuándo y qué credenciales
  router.post("/jobs/:id/printed", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);
    const meta = jobs.printMeta(req.user!.id, id.data.id);
    if (!meta) return void res.status(404).json({ error: "El PDF no existe, venció o aún no está listo. Genéralo de nuevo." });

    // Solo los invitados que siguen existiendo
    const alive = await prisma.guest.findMany({ where: { id: { in: meta.guests.map((g) => g.id) } }, select: { id: true, code: true } });
    const current = new Map(alive.map((g) => [g.id, g.code]));
    const rows = meta.guests
      .filter((g) => current.has(g.id))
      .map((g) => ({ guestId: g.id, userId: req.user!.id, design: meta.design, code: g.code, superseded: current.get(g.id) !== g.code }));
    await prisma.printLog.createMany({ data: rows });
    res.json({ recorded: rows.length });
  });

  return router;
}
