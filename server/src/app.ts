import express, { type ErrorRequestHandler, type Express } from "express";
import helmet from "helmet";

export interface AppDeps {
  /** Comprueba la conexión a la base de datos; lanza si falla. */
  pingDb: () => Promise<void>;
}

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", async (_req, res) => {
    try {
      await deps.pingDb();
      res.json({ status: "ok", database: "up" });
    } catch {
      // No se expone el detalle del error de la base al cliente
      res.status(503).json({ status: "degraded", database: "down" });
    }
  });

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
