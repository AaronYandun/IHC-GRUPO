import { Router } from "express";
import { requireAuth, requireRole } from "../auth/middleware.js";
import { hashPassword } from "../auth/password.js";
import { createStaffSchema, setActiveSchema } from "../auth/schemas.js";
import { destroyUserSessions } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { idParamSchema, isUniqueViolation, sendValidationError } from "../http.js";

// Nunca se devuelve el hash de la contraseña
const publicUser = { id: true, username: true, role: true, active: true, createdAt: true } as const;

/** Gestión mínima de usuarios (HU-02): solo el administrador, y solo crea cuentas de Staff. */
export function usersRouter(prisma: PrismaClient): Router {
  const router = Router();
  router.use(requireAuth, requireRole("ADMIN"));

  router.get("/", async (_req, res) => {
    const users = await prisma.user.findMany({
      select: publicUser,
      orderBy: [{ role: "asc" }, { username: "asc" }],
    });
    res.json({ users });
  });

  router.post("/", async (req, res) => {
    const parsed = createStaffSchema.safeParse(req.body);
    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }
    try {
      const user = await prisma.user.create({
        data: {
          username: parsed.data.username,
          passwordHash: await hashPassword(parsed.data.password),
          role: "STAFF",
        },
        select: publicUser,
      });
      res.status(201).json({ user });
    } catch (err) {
      if (isUniqueViolation(err)) {
        res.status(409).json({ error: "Ese nombre de usuario ya existe" });
        return;
      }
      throw err;
    }
  });

  // Activar o desactivar una cuenta de Staff. Desactivar cierra sus sesiones al instante.
  router.patch("/:id", async (req, res) => {
    const id = idParamSchema.safeParse(req.params);
    const body = setActiveSchema.safeParse(req.body);
    if (!id.success) {
      sendValidationError(res, id.error);
      return;
    }
    if (!body.success) {
      sendValidationError(res, body.error);
      return;
    }

    const target = await prisma.user.findUnique({ where: { id: id.data.id } });
    if (!target) {
      res.status(404).json({ error: "Usuario no encontrado" });
      return;
    }
    // Evita dejar el sistema sin administradores
    if (target.role !== "STAFF") {
      res.status(403).json({ error: "Solo se pueden activar o desactivar cuentas de Staff" });
      return;
    }

    const user = await prisma.user.update({
      where: { id: target.id },
      data: { active: body.data.active },
      select: publicUser,
    });
    if (!body.data.active) await destroyUserSessions(prisma, target.id);
    res.json({ user });
  });

  return router;
}
