import { Router, type Response } from "express";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { buildGuestsWorkbook, exportFileName } from "../guests/export.js";
import { createGuestSchema, listGuestsSchema, updateGuestSchema } from "../guests/schemas.js";
import { addGuest, deleteGuest, getGuest, GuestError, listGuests, updateGuest } from "../guests/service.js";
import { idParamSchema, sendValidationError } from "../http.js";
import { XLSX_CONTENT_TYPE } from "../import/template.js";

const guard = [requireAuth, requireRole("ADMIN")];

/** Ejecuta la operación y traduce los errores esperados a su respuesta. */
async function respond(res: Response, work: () => Promise<void>) {
  try {
    await work();
  } catch (err) {
    if (err instanceof GuestError) return void res.status(err.status).json({ error: err.message });
    throw err;
  }
}

/** Invitados: listado (HU-07), alta, edición, eliminación y exportación a Excel (HU-11). */
export function guestAdminRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/events/:id/guests", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const query = listGuestsSchema.safeParse(req.query);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!query.success) return void sendValidationError(res, query.error);

    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { id: true } });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado" });
    res.json(await listGuests(prisma, event.id, query.data));
  });

  router.post("/events/:id/guests", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = createGuestSchema.safeParse(req.body);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!body.success) return void sendValidationError(res, body.error);
    await respond(res, async () => {
      res.status(201).json({ guest: await addGuest(prisma, id.data.id, body.data) });
    });
  });

  router.get("/guests/:id", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);
    await respond(res, async () => {
      res.json({ guest: await getGuest(prisma, id.data.id) });
    });
  });

  router.patch("/guests/:id", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = updateGuestSchema.safeParse(req.body);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!body.success) return void sendValidationError(res, body.error);
    await respond(res, async () => {
      res.json({ guest: await updateGuest(prisma, id.data.id, body.data) });
    });
  });

  router.delete("/guests/:id", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);
    await respond(res, async () => {
      await deleteGuest(prisma, id.data.id);
      res.status(204).end();
    });
  });

  // Excel con el listado completo, los códigos y los pases
  router.get("/events/:id/export.xlsx", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);
    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { name: true, date: true, venue: true } });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado" });

    const guests = await prisma.guest.findMany({
      where: { eventId: id.data.id },
      select: { firstName: true, lastName: true, email: true, phone: true, code: true, totalPasses: true, remainingPasses: true, active: true, qrGeneratedAt: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
    });
    const buffer = await buildGuestsWorkbook(event, guests);
    res.set({
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${exportFileName(event.name)}"`,
    });
    res.send(buffer);
  });

  return router;
}
