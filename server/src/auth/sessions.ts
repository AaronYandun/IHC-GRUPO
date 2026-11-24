import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient, UserRole } from "../generated/prisma/client.js";

export interface SessionConfig {
  idleMinutes: number;
  maxHours: number;
}

export interface SessionUser {
  id: string;
  username: string;
  role: UserRole;
}

export const SESSION_COOKIE = "qr_session";

/** Solo se guarda el hash: si la base se filtra, los tokens no sirven. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Crea una sesión y devuelve el token en claro (para la cookie). */
export async function createSession(
  prisma: PrismaClient,
  userId: string,
  config: SessionConfig,
  now = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(now.getTime() + config.maxHours * 3600_000);
  await prisma.session.create({
    data: { tokenHash: hashToken(token), userId, createdAt: now, lastSeenAt: now, expiresAt },
  });
  // Limpieza oportunista de sesiones vencidas
  await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } });
  return { token, expiresAt };
}

// Para no escribir en la base en cada petición, la actividad se renueva como máximo cada minuto
const TOUCH_INTERVAL_MS = 60_000;

/**
 * Devuelve el usuario de una sesión vigente, o null si no existe, caducó por
 * inactividad, pasó el límite absoluto o el usuario está desactivado.
 */
export async function resolveSession(
  prisma: PrismaClient,
  token: string,
  config: SessionConfig,
  now = new Date(),
): Promise<SessionUser | null> {
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session) return null;

  const idleLimit = session.lastSeenAt.getTime() + config.idleMinutes * 60_000;
  const expired = now.getTime() > idleLimit || now.getTime() > session.expiresAt.getTime();
  if (expired || !session.user.active) {
    await prisma.session.deleteMany({ where: { id: session.id } });
    return null;
  }

  if (now.getTime() - session.lastSeenAt.getTime() > TOUCH_INTERVAL_MS) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
  }
  return { id: session.user.id, username: session.user.username, role: session.user.role };
}

export async function destroySession(prisma: PrismaClient, token: string): Promise<void> {
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

export async function destroyUserSessions(prisma: PrismaClient, userId: string): Promise<void> {
  await prisma.session.deleteMany({ where: { userId } });
}
