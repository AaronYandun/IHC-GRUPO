import type { PrismaClient } from "../generated/prisma/client.js";
import { hashPassword } from "./password.js";
import { createStaffSchema } from "./schemas.js";

export type EnsureAdminResult = "created" | "exists";

/**
 * Crea el administrador inicial si no existe. Es idempotente: si el usuario ya
 * existe NO cambia su contraseña. Valida usuario y contraseña con las mismas
 * reglas que el resto del sistema.
 */
export async function ensureAdmin(
  prisma: PrismaClient,
  usernameInput: string | undefined,
  passwordInput: string | undefined,
): Promise<EnsureAdminResult> {
  const parsed = createStaffSchema.safeParse({ username: usernameInput, password: passwordInput });
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `- ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`ADMIN_USERNAME / ADMIN_PASSWORD inválidos en .env:\n${detail}`);
  }
  const { username, password } = parsed.data;

  const existing = await prisma.user.findUnique({ where: { username } });
  if (existing) return "exists";

  await prisma.user.create({
    data: { username, passwordHash: await hashPassword(password), role: "ADMIN" },
  });
  return "created";
}
