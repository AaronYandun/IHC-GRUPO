import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { idParamSchema, sendValidationError } from "../http.js";

const guard = [requireAuth, requireRole("ADMIN")];
const confirmSchema = z.object({ confirm: z.string({ error: "Escribe el nombre del evento para confirmar" }) });
const ANONYMIZED = "(anonimizado)";

/**
 * Protección de datos personales (HU-29): al cerrar un evento (archivado) se pueden
 * anonimizar o eliminar sus datos. Ambas acciones son irreversibles y exigen escribir
 * el nombre del evento.
 */
export function privacyRouter(prisma: PrismaClient): Router {
  const router = Router();

  /** Devuelve el id del evento si se puede borrar sus datos; si no, responde el error y devuelve null. */
  async function confirmedEvent(req: Request, res: Response): Promise<string | null> {
    const id = idParamSchema.safeParse(req.params);
    const body = confirmSchema.safeParse(req.body);
    const refuse = (status: number, error: string) => {
      res.status(status).json({ error });
      return null;
    };
    if (!id.success) {
      sendValidationError(res, id.error);
      return null;
    }
    if (!body.success) {
      sendValidationError(res, body.error);
      return null;
    }
    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { id: true, name: true, status: true } });
    if (!event) return refuse(404, "Evento no encontrado");
    if (event.status !== "ARCHIVED") return refuse(409, "Primero archiva el evento.");
    if (body.data.confirm.trim() !== event.name) return refuse(400, "El nombre escrito no coincide con el del evento.");
    return event.id;
  }

  // Borra nombres, correos, teléfonos y textos libres; conserva cifras y estadísticas
  router.post("/events/:id/anonymize", ...guard, async (req, res) => {
    const eventId = await confirmedEvent(req, res);
    if (!eventId) return;
    const count = await prisma.$transaction(
      async (tx) => {
        const updated = await tx.$executeRaw`
          UPDATE guests AS g
             SET first_name = 'Invitado', last_name = '#' || v.n, email = NULL, phone = NULL, updated_at = now()
            FROM (SELECT id, row_number() OVER (ORDER BY created_at, id) AS n FROM guests WHERE event_id = ${eventId}::uuid) AS v
           WHERE g.id = v.id`;
        await tx.emailLog.deleteMany({ where: { guest: { eventId } } });
        await tx.revokedCode.updateMany({ where: { guest: { eventId } }, data: { reason: ANONYMIZED } });
        await tx.scan.updateMany({ where: { eventId, revertReason: { not: null } }, data: { revertReason: ANONYMIZED } });
        // Un QR ajeno puede traer cualquier texto (incluso datos de otra persona)
        await tx.scan.updateMany({ where: { eventId, result: "INVALID" }, data: { codeEntered: ANONYMIZED } });
        return updated;
      },
      { timeout: 60_000 },
    );
    res.json({ anonymized: count });
  });

  // Elimina el evento con sus invitados, escaneos y registros
  router.post("/events/:id/purge", ...guard, async (req, res) => {
    const eventId = await confirmedEvent(req, res);
    if (!eventId) return;
    const guests = await prisma.$transaction(
      async (tx) => {
        await tx.scan.deleteMany({ where: { OR: [{ eventId }, { guest: { eventId } }] } });
        await tx.revokedCode.updateMany({ where: { guest: { eventId } }, data: { reason: ANONYMIZED } });
        const { count } = await tx.guest.deleteMany({ where: { eventId } });
        await tx.event.delete({ where: { id: eventId } });
        return count;
      },
      { timeout: 60_000 },
    );
    res.json({ deletedGuests: guests });
  });

  return router;
}
