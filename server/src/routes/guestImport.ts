import { Router, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import multer from "multer";
import { requireAuth, requireRole } from "../auth/middleware.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { generateUniqueCodes, retryOnCodeCollision } from "../codes/generate.js";
import { idParamSchema, sendValidationError } from "../http.js";
import { MAX_FILE_BYTES, MAX_FILE_LABEL } from "../import/limits.js";
import { buildTemplate, TEMPLATE_FILENAME, XLSX_CONTENT_TYPE } from "../import/template.js";
import { ImportFileError, readTabular, type Tabular } from "../import/tabular.js";
import { analyzeGuests } from "../import/validate.js";

const IMPORT_CHUNK = 1000;
const guard: RequestHandler[] = [requireAuth, requireRole("ADMIN")];

// El archivo se mantiene en memoria (máx. 5 MB); no se guarda en disco
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 5, parts: 10 } }).single("file");

/** Recibe el archivo y traduce los errores de multer a mensajes en español. */
function receiveFile(req: Request, res: Response, next: NextFunction) {
  upload(req, res, (err?: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: `El archivo supera el tamaño máximo de ${MAX_FILE_LABEL}.` });
      return;
    }
    res.status(400).json({ error: "No se pudo recibir el archivo. Inténtalo de nuevo." });
  });
}

/**
 * Importación de invitados desde Excel/CSV (HU-04, HU-05, HU-06). Solo administrador.
 * No hay estado en el servidor: la vista previa y la importación reciben el mismo
 * archivo y lo validan de nuevo, así lo que se importa siempre está validado.
 */
export function guestImportRouter(prisma: PrismaClient): Router {
  const router = Router();

  router.get("/import-template", ...guard, async (_req, res) => {
    const buffer = await buildTemplate();
    res.set({
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${TEMPLATE_FILENAME}"`,
    });
    res.send(buffer);
  });

  /** Lee y valida el evento y el archivo; responde el error y devuelve null si algo falla. */
  async function prepare(req: Request, res: Response): Promise<{ eventId: string; tab: Tabular; fileName: string } | null> {
    const id = idParamSchema.safeParse(req.params);
    if (!id.success) {
      sendValidationError(res, id.error);
      return null;
    }
    const event = await prisma.event.findUnique({ where: { id: id.data.id }, select: { id: true, status: true } });
    if (!event) {
      res.status(404).json({ error: "Evento no encontrado" });
      return null;
    }
    if (event.status === "ARCHIVED") {
      res.status(409).json({ error: "No se puede importar a un evento archivado. Restáuralo primero." });
      return null;
    }
    const file = req.file;
    if (!file || file.size === 0) {
      res.status(400).json({ error: "Selecciona un archivo .xlsx o .csv." });
      return null;
    }
    try {
      // multer entrega el nombre en latin1; se usa solo para leer la extensión y mostrarlo
      const fileName = Buffer.from(file.originalname, "latin1").toString("utf8");
      return { eventId: event.id, tab: await readTabular(file.buffer, fileName), fileName };
    } catch (err) {
      if (err instanceof ImportFileError) {
        res.status(400).json({ error: err.message });
        return null;
      }
      throw err;
    }
  }

  // Vista previa: valida y muestra el reporte; no guarda nada
  router.post("/events/:id/import/preview", ...guard, receiveFile, async (req, res) => {
    const ctx = await prepare(req, res);
    if (!ctx) return;
    const existing = await prisma.guest.findMany({
      where: { eventId: ctx.eventId },
      select: { firstName: true, lastName: true, email: true, phone: true },
    });
    let report;
    try {
      ({ report } = analyzeGuests(ctx.tab, existing));
    } catch (err) {
      if (err instanceof ImportFileError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
    res.json({ fileName: ctx.fileName, report });
  });

  // Importación: guarda solo las filas válidas, todas o ninguna (una transacción)
  router.post("/events/:id/import", ...guard, receiveFile, async (req, res) => {
    const ctx = await prepare(req, res);
    if (!ctx) return;

    try {
      const result = await retryOnCodeCollision(() =>
        prisma.$transaction(
          async (tx) => {
            // Un solo import a la vez por evento: evita duplicados si se envía dos veces
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${ctx.eventId}))`;
            const existing = await tx.guest.findMany({
              where: { eventId: ctx.eventId },
              select: { firstName: true, lastName: true, email: true, phone: true },
            });
            const { report, valid } = analyzeGuests(ctx.tab, existing);
            if (valid.length === 0) return { report, imported: 0 };
  
            // Cada invitado recibe su código único de 10 dígitos al crearse (HU-08)
            const codes = await generateUniqueCodes(tx, valid.length);
  
            for (let i = 0; i < valid.length; i += IMPORT_CHUNK) {
              await tx.guest.createMany({
                data: valid.slice(i, i + IMPORT_CHUNK).map((g, n) => ({
                  code: codes[i + n]!,
                  eventId: ctx.eventId,
                  firstName: g.firstName,
                  lastName: g.lastName,
                  email: g.email,
                  phone: g.phone,
                  totalPasses: g.passes,
                  remainingPasses: g.passes,
                })),
              });
            }
            return { report, imported: valid.length };
          },
          { timeout: 60_000, maxWait: 10_000 },
        ),
      );

      if (result.imported === 0) {
        res.status(400).json({ error: "No hay filas válidas para importar. Corrige el archivo y vuelve a intentarlo.", report: result.report });
        return;
      }
      res.status(201).json({
        imported: result.imported,
        codesAssigned: result.imported,
        skipped: result.report.invalidRows,
        totalPasses: result.report.totalPasses,
      });
    } catch (err) {
      if (err instanceof ImportFileError) {
        res.status(400).json({ error: err.message });
        return;
      }
      throw err;
    }
  });

  return router;
}
