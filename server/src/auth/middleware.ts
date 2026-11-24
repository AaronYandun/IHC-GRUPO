import type { CookieOptions, Request, RequestHandler, Response } from "express";
import type { PrismaClient, UserRole } from "../generated/prisma/client.js";
import { resolveSession, SESSION_COOKIE, type SessionConfig, type SessionUser } from "./sessions.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Usuario autenticado; solo existe si la sesión es vigente. */
      user?: SessionUser;
    }
  }
}

export function cookieOptions(secure: boolean, config: SessionConfig): CookieOptions {
  return {
    httpOnly: true, // JavaScript del navegador no puede leerla
    sameSite: "lax",
    secure, // solo HTTPS en producción
    path: "/",
    maxAge: config.maxHours * 3600_000,
  };
}

export function clearSessionCookie(res: Response, secure: boolean, config: SessionConfig) {
  const { maxAge: _maxAge, ...opts } = cookieOptions(secure, config);
  res.clearCookie(SESSION_COOKIE, opts);
}

/** Si la cookie trae una sesión vigente, deja el usuario en `req.user`. No rechaza nada por sí solo. */
export function loadSession(
  prisma: PrismaClient,
  config: SessionConfig,
  secure: boolean,
): RequestHandler {
  return async (req, res, next) => {
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token === "string" && token.length > 0) {
      const user = await resolveSession(prisma, token, config);
      if (user) req.user = user;
      else clearSessionCookie(res, secure, config); // cookie vencida o inválida
    }
    next();
  };
}

export const requireAuth: RequestHandler = (req: Request, res, next) => {
  if (!req.user) {
    res.status(401).json({ error: "Tu sesión no es válida o expiró. Inicia sesión de nuevo." });
    return;
  }
  next();
};

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ error: "No tienes permiso para realizar esta acción." });
      return;
    }
    next();
  };
}
