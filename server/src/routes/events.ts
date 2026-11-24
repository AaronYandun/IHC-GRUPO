import { Router } from "express";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { createEventSchema, listEventsQuerySchema, updateEventSchema } from "../events/schemas.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { idParamSchema, sendValidationError } from "../http.js";

const eventFields = {
  id: true,
  name: true,
  date: true,
  venue: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { guests: true } },
} as const;

/** Evento tal como se envía al cliente, con la cantidad de invitados. */
function toDto<T extends { _count: { guests: number } }>({ _count, ...event }: T) {
  return { ...event, guestCount: _count.guests };
}

/**
 * Gestión de eventos (HU-03). Solo el administrador.
 * No hay borrado: un evento se desactiva o se archiva (y se puede restaurar),
 * así nunca se pierden invitados, códigos ni historial.
 */
export function eventsRouter(prisma: PrismaClient): Router {
  const router = Router();
  router.use(requireAuth, requireRole("ADMIN"));

  router.get("/", async (req, res) => {
    const query = listEventsQuerySchema.safeParse(req.query);
    if (!query.success) {
      sendValidationError(res, query.error);
      return;
    }
    // Por defecto no se listan los archivados
    const status = query.data.status ?? { in: ["ACTIVE" as const, "INACTIVE" as const] };
    const events = await prisma.event.findMany({
      where: { status },
      select: eventFields,
      orderBy: [{ date: "desc" }, { name: "asc" }],
    });
    res.json({ events: events.map(toDto) });
  });

  router.post("/", async (req, res) => {
    const parsed = createEventSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    const event = await prisma.event.create({ data: parsed.data, select: eventFields });
    res.status(201).json({ event: toDto(event) });
  });

  router.get("/:id", async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) {
      sendValidationError(res, id.error);
      return;
    }
    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: eventFields });
    if (!event) {
      res.status(404).json({ error: "Evento no encontrado" });
      return;
    }
    res.json({ event: toDto(event) });
  });

  router.patch("/:id", async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = updateEventSchema.safeParse(req.body);
    if (!id.success) {
      sendValidationError(res, id.error);
      return;
    }
    if (!body.success) {
      sendValidationError(res, body.error);
      return;
    }

    const current = await prisma.event.findUnique({ where: { id: id.data.id } });
    if (!current) {
      res.status(404).json({ error: "Evento no encontrado" });
      return;
    }

    // Un evento archivado no se edita; hay que restaurarlo (pasarlo a activo o inactivo)
    const { name, date, venue, status } = body.data;
    const editsFields = name !== undefined || date !== undefined || venue !== undefined;
    const staysArchived = status === undefined || status === "ARCHIVED";
    if (current.status === "ARCHIVED" && editsFields && staysArchived) {
      res.status(409).json({ error: "Un evento archivado no se puede editar. Restáuralo primero." });
      return;
    }

    const event = await prisma.event.update({ where: { id: current.id }, data: body.data, select: eventFields });
    res.json({ event: toDto(event) });
  });

  return router;
}
