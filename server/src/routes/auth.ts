import { Router } from "express";
import { clearSessionCookie, cookieOptions, requireAuth } from "../auth/middleware.js";
import { getDummyHash, verifyPassword } from "../auth/password.js";
import { loginSchema } from "../auth/schemas.js";
import { createSession, destroySession, SESSION_COOKIE, type SessionConfig } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { sendValidationError } from "../http.js";
import type { LoginLimiter } from "../security.js";

// Mensaje único: no revela si falló el usuario o la contraseña
const INVALID_CREDENTIALS = "Usuario o contraseña incorrectos";

export function authRouter(prisma: PrismaClient, config: SessionConfig, secure: boolean, limiter: LoginLimiter): Router {
  const router = Router();

  router.post("/login", async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error, "Ingresa tu usuario y contraseña");
      return;
    }
    const { username, password } = parsed.data;

    const key = `${req.ip}|${username}`;
    if (limiter.isBlocked(key)) {
      res.status(429).json({ error: "Demasiados intentos fallidos. Espera unos minutos e inténtalo de nuevo." });
      return;
    }

    const user = await prisma.user.findUnique({ where: { username } });
    // Siempre se ejecuta una comparación bcrypt, exista o no el usuario
    const passwordOk = await verifyPassword(password, user?.passwordHash ?? (await getDummyHash()));

    if (!user || !passwordOk || !user.active) {
      limiter.fail(key);
      res.status(401).json({ error: INVALID_CREDENTIALS });
      return;
    }
    limiter.success(key);

    const { token } = await createSession(prisma, user.id, config);
    res.cookie(SESSION_COOKIE, token, cookieOptions(secure, config));
    res.json({ user: { id: user.id, username: user.username, role: user.role } });
  });

  router.post("/logout", async (req, res) => {
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string" && token.length > 0) await destroySession(prisma, token);
    clearSessionCookie(res, secure, config);
    res.status(204).end();
  });

  router.get("/me", requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
