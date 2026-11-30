import cookieParser from "cookie-parser";
import express, { type ErrorRequestHandler, type Express } from "express";
import helmet from "helmet";
import { loadSession } from "./auth/middleware.js";
import type { SessionConfig } from "./auth/sessions.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import type { Mailer } from "./email/mailer.js";
import { authRouter } from "./routes/auth.js";
import { correctionsRouter } from "./routes/corrections.js";
import { credentialsRouter } from "./routes/credentials.js";
import { eventsRouter } from "./routes/events.js";
import { guestAdminRouter } from "./routes/guestAdmin.js";
import { guestImportRouter } from "./routes/guestImport.js";
import { guestsRouter } from "./routes/guests.js";
import { qrDownloadsRouter } from "./routes/qrDownloads.js";
import { reportsRouter } from "./routes/reports.js";
import { scanRouter } from "./routes/scan.js";
import { ZipJobs } from "./qr/zipJobs.js";
import { usersRouter } from "./routes/users.js";

export interface AppDeps {
  prisma: PrismaClient;
  /** Comprueba la conexión a la base de datos; lanza si falla. */
  pingDb: () => Promise<void>;
  session: SessionConfig;
  /** Enviador de correo; null o ausente si no está configurado. */
  mailer?: Mailer | null;
  /** Segundos en los que un reescaneo advierte "ya escaneado" (por defecto 10). */
  scanDuplicateSeconds?: number;
  /** Trabajos de ZIP de QR; solo se pasa en pruebas. */
  zipJobs?: ZipJobs;
  /** Cookies solo por HTTPS (producción). */
  secureCookies: boolean;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  // Las respuestas de la API llevan datos de sesión: que ningún caché las guarde
  app.use("/api", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  app.get("/api/health", async (_req, res) => {
    try {
      await deps.pingDb();
      res.json({ status: "ok", database: "up" });
    } catch {
      // No se expone el detalle del error de la base al cliente
      res.status(503).json({ status: "degraded", database: "down" });
    }
  });

  app.use("/api", loadSession(deps.prisma, deps.session, deps.secureCookies));
  app.use("/api/auth", authRouter(deps.prisma, deps.session, deps.secureCookies));
  app.use("/api/users", usersRouter(deps.prisma));
  app.use("/api/events", eventsRouter(deps.prisma));
  // Las rutas de importación declaran su propia protección (ver guestImport.ts)
  app.use("/api", guestImportRouter(deps.prisma));
  app.use("/api", guestsRouter(deps.prisma));
  app.use("/api", guestAdminRouter(deps.prisma));
  app.use("/api", scanRouter(deps.prisma, { duplicateWindowSeconds: deps.scanDuplicateSeconds ?? 10 }));
  const jobs = deps.zipJobs ?? new ZipJobs({ prisma: deps.prisma });
  app.use("/api", qrDownloadsRouter(deps.prisma, jobs));
  app.use("/api", credentialsRouter(deps.prisma, jobs));
  app.use("/api", reportsRouter(deps.prisma));
  app.use("/api", correctionsRouter(deps.prisma, deps.mailer ?? null));

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Recurso no encontrado" });
  });

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    // JSON mal formado u otros errores del cuerpo de la petición
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    res.status(status).json({
      error: status === 500 ? "Error interno del servidor" : "Solicitud inválida",
    });
  };
  app.use(onError);

  return app;
}
