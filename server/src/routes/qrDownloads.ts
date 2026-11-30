import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { idParamSchema, sendValidationError } from "../http.js";
import { qrFileName } from "../qr/filenames.js";
import { QR_DOWNLOAD_SIZE, QR_MAX_SIZE, QR_MIN_SIZE, renderQrPng } from "../qr/render.js";
import { MAX_ZIP_SELECTION, ZipJobError, type ZipJobs } from "../qr/zipJobs.js";

const guard = [requireAuth, requireRole("ADMIN")];

const downloadQuerySchema = z.object({
  size: z.coerce
    .number({ error: "El tamaño debe ser un número" })
    .int()
    .min(QR_MIN_SIZE, `El tamaño mínimo es ${QR_MIN_SIZE} píxeles`)
    .max(QR_MAX_SIZE, `El tamaño máximo es ${QR_MAX_SIZE} píxeles`)
    .default(QR_DOWNLOAD_SIZE),
});

// Sin `guestIds` se incluyen todos los invitados del evento con QR generado
const zipBodySchema = z.object({
  guestIds: z
    .array(z.uuid({ error: "Hay un identificador de invitado inválido" }), { error: "guestIds debe ser una lista" })
    .min(1, "Selecciona al menos un invitado")
    .max(MAX_ZIP_SELECTION, `Puedes elegir hasta ${MAX_ZIP_SELECTION.toLocaleString("es-EC")} invitados; para más, descarga todos`)
    .optional(),
  /** "qr" (solo el QR) o "credential" (credencial completa). */
  content: z.enum(["qr", "credential"], { error: "Contenido inválido" }).default("qr"),
});

/** Descarga de QR en PNG y ZIP (HU-10a, HU-32). Solo administrador. */
export function qrDownloadsRouter(prisma: PrismaClient, zipJobs: ZipJobs): Router {
  const router = Router();

  // PNG de un invitado, en alta resolución y con el nombre codigo_apellido_nombre.png
  router.get("/guests/:id/qr/download", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const query = downloadQuerySchema.safeParse(req.query);
    if (!id.success) return void sendValidationError(res, id.error);
    if (!query.success) return void sendValidationError(res, query.error);

    const guest = await prisma.guest.findUnique({
      where: { id: id.data.id },
      select: { code: true, firstName: true, lastName: true, qrGeneratedAt: true },
    });
    if (!guest) return void res.status(404).json({ error: "Invitado no encontrado" });
    if (!guest.code) return void res.status(404).json({ error: "Este invitado todavía no tiene código." });
    if (!guest.qrGeneratedAt) return void res.status(404).json({ error: "El QR de este invitado aún no se generó." });

    const png = await renderQrPng(guest.code, query.data.size);
    res.set({
      "Content-Type": "image/png",
      "Content-Disposition": `attachment; filename="${qrFileName(guest.code, guest.lastName, guest.firstName)}"`,
      "Content-Length": String(png.length),
    });
    res.send(png);
  });

  // Pide un ZIP de QR (varios o todos). Responde 202 con el trabajo; se arma en segundo plano.
  router.post("/events/:id/qr-zip", ...guard, async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = zipBodySchema.safeParse(req.body ?? {});
    if (!id.success) return void sendValidationError(res, id.error);
    if (!body.success) return void sendValidationError(res, body.error);

    try {
      const job = await zipJobs.start(req.user!.id, id.data.id, body.data.guestIds ?? null, body.data.content);
      res.status(202).json({ job });
    } catch (err) {
      if (err instanceof ZipJobError) return void res.status(err.status).json({ error: err.message });
      throw err;
    }
  });

  // Avance del ZIP: `done` de `total`
  router.get(["/qr-zip/:id", "/jobs/:id"], ...guard, (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);
    const job = zipJobs.get(req.user!.id, id.data.id);
    if (!job) return void res.status(404).json({ error: "La descarga no existe o ya venció. Pídela de nuevo." });
    res.json({ job });
  });

  // Entrega el ZIP terminado
  router.get(["/qr-zip/:id/download", "/jobs/:id/download"], ...guard, (req, res, next) => {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) return void sendValidationError(res, id.error);
    const file = zipJobs.file(req.user!.id, id.data.id);
    if (file === "running") return void res.status(409).json({ error: "El archivo todavía se está generando." });
    if (!file) return void res.status(404).json({ error: "La descarga no existe o ya venció. Pídela de nuevo." });
    // ?inline=1: se abre en el navegador para imprimirlo, en vez de descargarse
    if (req.query.inline === "1") {
      res.set({ "Content-Type": file.contentType, "Content-Disposition": `inline; filename="${file.fileName}"` });
      return void res.sendFile(file.path, (err) => {
        if (err && !res.headersSent) res.status(404).json({ error: "La descarga ya venció. Pídela de nuevo." });
      });
    }
    res.download(file.path, file.fileName, (err) => {
      // Si el archivo ya se borró, se responde 404; si hubo otro error se delega
      if (err && !res.headersSent) {
        const gone = (err as NodeJS.ErrnoException).code === "ENOENT";
        if (gone) res.status(404).json({ error: "La descarga ya venció. Pídela de nuevo." });
        else next(err);
      }
    });
  });

  return router;
}
