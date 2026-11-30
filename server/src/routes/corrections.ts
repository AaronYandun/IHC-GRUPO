import { Router, type Response } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { EmailJobs, type Mailer } from "../email/mailer.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { MAX_ZIP_SELECTION } from "../qr/zipJobs.js";
import { GuestError, reissueCode, revertScan } from "../guests/service.js";
import { idParamSchema, sendValidationError } from "../http.js";

const guard = [requireAuth, requireRole("ADMIN")];

const reasonSchema = z.object({
  reason: z.string({ error: "Escribe el motivo" }).trim().min(3, "Escribe el motivo (mínimo 3 caracteres)").max(200, "El motivo es demasiado largo"),
});
const emailSchema = z.object({
  guestIds: z.array(z.uuid({ error: "Hay un identificador inválido" })).min(1, "Selecciona al menos un invitado").max(MAX_ZIP_SELECTION).optional(),
  /** Solo a quienes aún no han recibido su código actual. */
  onlyPending: z.boolean().default(false),
});

async function respond(res: Response, work: () => Promise<void>) {
  try {
    await work();
  } catch (err) {
    if (err instanceof GuestError) return void res.status(err.status).json({ error: err.message });
    throw err;
  }
}

/** Reemitir códigos (HU-13), revertir ingresos (HU-21) y enviar el QR por correo (HU-12). */
export function correctionsRouter(prisma: PrismaClient, mailer: Mailer | null): Router {
  const router = Router();
  const emails = mailer ? new EmailJobs(prisma, mailer) : null;

  router.post("/guests/:id/reissue", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = reasonSchema.safeParse(req.body);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!body.success) return void sendValidationError(res, body.error);
    await respond(res, async () => {
      res.json({ guest: await reissueCode(prisma, id.data.id, req.user!.id, body.data.reason) });
    });
  });

  router.post("/scans/:id/revert", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = reasonSchema.safeParse(req.body);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!body.success) return void sendValidationError(res, body.error);
    await respond(res, async () => {
      res.json(await revertScan(prisma, id.data.id, req.user!.id, body.data.reason));
    });
  });

  router.get("/email/status", ...guard, (_req, res) => {
    res.json({ configured: emails !== null });
  });

  router.post("/events/:id/emails", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = emailSchema.safeParse(req.body ?? {});
    if (!id.success) return void sendValidationError(res, id.error);
    if (!body.success) return void sendValidationError(res, body.error);
    if (!emails) return void res.status(409).json({ error: "El correo no está configurado. Define SMTP_HOST en el archivo .env y reinicia el servidor." });

    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { name: true, date: true, venue: true, status: true } });
    if (!event) return void res.status(404).json({ error: "Evento no encontrado" });
    if (event.status === "ARCHIVED") return void res.status(409).json({ error: "El evento está archivado." });
    if (emails.isRunning(id.data.id)) return void res.status(409).json({ error: "Ya hay un envío en curso para este evento." });

    const { guestIds, onlyPending } = body.data;
    const found = await prisma.guest.findMany({
      where: { eventId: id.data.id, ...(guestIds ? { id: { in: guestIds } } : {}) },
      select: { id: true, email: true, firstName: true, lastName: true, code: true, totalPasses: true, active: true, emailLogs: { where: { status: "SENT" }, select: { code: true } } },
    });
    const pending = onlyPending ? found.filter((g) => !g.emailLogs.some((l) => l.code === g.code)) : found;
    const ready = pending.flatMap((g) => (g.email && g.code && g.active ? [{ id: g.id, email: g.email, firstName: g.firstName, lastName: g.lastName, code: g.code, totalPasses: g.totalPasses, event }] : []));
    if (ready.length === 0) {
      return void res.status(409).json({ error: "No hay invitados con correo a quienes enviar." });
    }
    res.status(202).json({ job: emails.start(req.user!.id, id.data.id, ready, pending.length - ready.length) });
  });

  router.get("/email-jobs/:id", ...guard, (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);
    const job = emails?.get(req.user!.id, id.data.id);
    if (!job) return void res.status(404).json({ error: "El envío no existe o el servidor se reinició." });
    res.json({ job });
  });

  return router;
}
