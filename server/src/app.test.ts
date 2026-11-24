import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp, type AppDeps } from "./app.js";
import type { PrismaClient } from "./generated/prisma/client.js";

// Estas pruebas no tocan la base: el cliente de Prisma es un relleno
function testApp(pingDb: AppDeps["pingDb"]) {
  return createApp({
    prisma: {} as PrismaClient,
    pingDb,
    session: { idleMinutes: 30, maxHours: 12 },
    secureCookies: false,
  });
}

describe("GET /api/health", () => {
  it("responde 200 cuando la base de datos está disponible", async () => {
    const app = testApp(async () => {});
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", database: "up" });
  });

  it("responde 503 sin exponer detalles cuando la base falla", async () => {
    const app = testApp(async () => {
      throw new Error("password authentication failed for user qr_admin");
    });
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "degraded", database: "down" });
    expect(JSON.stringify(res.body)).not.toMatch(/password|qr_admin/);
  });

  it("no revela el framework en las cabeceras", async () => {
    const app = testApp(async () => {});
    const res = await request(app).get("/api/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("rutas desconocidas y errores", () => {
  const app = testApp(async () => {});

  it("devuelve 404 en español para una ruta de API inexistente", async () => {
    const res = await request(app).get("/api/no-existe");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Recurso no encontrado" });
  });

  it("devuelve 400 ante JSON mal formado", async () => {
    const res = await request(app)
      .post("/api/health")
      .set("Content-Type", "application/json")
      .send("{ esto no es json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "Solicitud inválida" });
  });
});
