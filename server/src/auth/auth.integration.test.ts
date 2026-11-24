import { randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";
import { ensureAdmin } from "./admin.js";
import { hashPassword } from "./password.js";
import { hashToken, SESSION_COOKIE } from "./sessions.js";

const prisma = await connectTestDb("autenticación");

const PASSWORD = "Clave-Segura-123";
const GENERIC = { error: "Usuario o contraseña incorrectos" };

describe.skipIf(!prisma)("login, sesiones y roles", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const names = { admin: `adm_${run}`, staff: `stf_${run}`, off: `off_${run}`, created: `nuevo_${run}` };
  const app = createApp({
    prisma: db,
    pingDb: async () => {},
    session: { idleMinutes: 30, maxHours: 12 },
    secureCookies: false,
  });

  /** Inicia sesión y devuelve la cookie lista para enviar. */
  async function login(username: string, password = PASSWORD) {
    const res = await request(app).post("/api/auth/login").send({ username, password });
    const raw = (res.headers["set-cookie"] as unknown as string[] | undefined)?.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    return { res, raw, cookie: raw ? raw.split(";")[0]! : "" };
  }
  const tokenOf = (cookie: string) => cookie.slice(SESSION_COOKIE.length + 1);
  const sessionRow = (cookie: string) => db.session.findUnique({ where: { tokenHash: hashToken(tokenOf(cookie)) } });

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({
      data: [
        { username: names.admin, passwordHash, role: "ADMIN" },
        { username: names.staff, passwordHash, role: "STAFF" },
        { username: names.off, passwordHash, role: "STAFF", active: false },
      ],
    });
  });

  afterAll(async () => {
    // Las sesiones se borran en cascada con el usuario
    await db.user.deleteMany({ where: { username: { in: Object.values(names) } } });
    await db.$disconnect();
  });

  describe("HU-01 inicio de sesión", () => {
    it("entra con credenciales correctas y devuelve el usuario sin datos sensibles", async () => {
      const { res } = await login(names.admin);
      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ username: names.admin, role: "ADMIN" });
      expect(JSON.stringify(res.body)).not.toMatch(/hash|password|\$2/i);
    });

    it("la cookie es httpOnly, SameSite=Lax y de sesión del sitio entero", async () => {
      const { raw } = await login(names.staff);
      expect(raw).toMatch(/HttpOnly/i);
      expect(raw).toMatch(/SameSite=Lax/i);
      expect(raw).toMatch(/Path=\//);
      expect(raw).not.toMatch(/Secure/i); // solo se exige en producción
    });

    it("en la base solo queda el hash del token, nunca el token", async () => {
      const { cookie } = await login(names.staff);
      const row = await sessionRow(cookie);
      expect(row).not.toBeNull();
      expect(row!.tokenHash).not.toBe(tokenOf(cookie));
      expect(row!.tokenHash).toHaveLength(64);
    });

    it("la contraseña está guardada con bcrypt, no en claro", async () => {
      const user = await db.user.findUniqueOrThrow({ where: { username: names.staff } });
      expect(user.passwordHash).not.toBe(PASSWORD);
      expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    });

    it("el error no revela qué campo falló: usuario inexistente, clave incorrecta e inactivo responden igual", async () => {
      const wrongPassword = await login(names.admin, "clave-equivocada");
      const unknownUser = await login(`no_existe_${run}`);
      const inactiveUser = await login(names.off);
      for (const { res, raw } of [wrongPassword, unknownUser, inactiveUser]) {
        expect(res.status).toBe(401);
        expect(res.body).toEqual(GENERIC);
        expect(raw).toBeUndefined();
      }
    });

    it("rechaza el cuerpo vacío o incompleto con un mensaje genérico", async () => {
      for (const body of [{}, { username: names.admin }, { password: PASSWORD }, { username: "", password: "" }]) {
        const res = await request(app).post("/api/auth/login").send(body);
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("Ingresa tu usuario y contraseña");
      }
    });

    it("no distingue mayúsculas ni espacios en el usuario", async () => {
      const { res } = await login(`  ${names.admin.toUpperCase()} `);
      expect(res.status).toBe(200);
    });

    it("no es vulnerable a inyección en el usuario", async () => {
      const { res } = await login("' OR '1'='1");
      expect(res.status).toBe(401);
      expect(res.body).toEqual(GENERIC);
    });

    it("las respuestas de la API no se guardan en caché", async () => {
      const res = await request(app).get("/api/auth/me");
      expect(res.headers["cache-control"]).toBe("no-store");
    });
  });

  describe("sesión", () => {
    it("/me sin cookie responde 401", async () => {
      const res = await request(app).get("/api/auth/me");
      expect(res.status).toBe(401);
    });

    it("/me con la cookie devuelve al usuario", async () => {
      const { cookie } = await login(names.staff);
      const res = await request(app).get("/api/auth/me").set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.user).toMatchObject({ username: names.staff, role: "STAFF" });
    });

    it("una cookie inventada no sirve", async () => {
      const res = await request(app).get("/api/auth/me").set("Cookie", `${SESSION_COOKIE}=abc123`);
      expect(res.status).toBe(401);
    });

    it("cerrar sesión borra la sesión del servidor y la cookie", async () => {
      const { cookie } = await login(names.staff);
      const out = await request(app).post("/api/auth/logout").set("Cookie", cookie);
      expect(out.status).toBe(204);
      expect(String(out.headers["set-cookie"])).toMatch(new RegExp(`${SESSION_COOKIE}=;`));
      expect(await sessionRow(cookie)).toBeNull();
      // Reusar la cookie vieja ya no funciona
      expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(401);
    });

    it("cerrar sesión sin estar autenticado no falla", async () => {
      const res = await request(app).post("/api/auth/logout");
      expect(res.status).toBe(204);
    });

    it("caduca por inactividad", async () => {
      const { cookie } = await login(names.staff);
      const old = new Date(Date.now() - 31 * 60_000);
      await db.session.update({ where: { tokenHash: hashToken(tokenOf(cookie)) }, data: { lastSeenAt: old } });
      const res = await request(app).get("/api/auth/me").set("Cookie", cookie);
      expect(res.status).toBe(401);
      expect(await sessionRow(cookie)).toBeNull();
    });

    it("caduca al pasar el límite absoluto aunque haya actividad reciente", async () => {
      const { cookie } = await login(names.staff);
      await db.session.update({
        where: { tokenHash: hashToken(tokenOf(cookie)) },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(401);
    });

    it("la actividad renueva la sesión (inactividad deslizante)", async () => {
      const { cookie } = await login(names.staff);
      const fiveMinAgo = new Date(Date.now() - 5 * 60_000);
      await db.session.update({ where: { tokenHash: hashToken(tokenOf(cookie)) }, data: { lastSeenAt: fiveMinAgo } });
      expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(200);
      const row = await sessionRow(cookie);
      expect(row!.lastSeenAt.getTime()).toBeGreaterThan(fiveMinAgo.getTime() + 60_000);
    });

    it("un usuario desactivado pierde el acceso aunque tenga sesión", async () => {
      const { cookie } = await login(names.staff);
      await db.user.update({ where: { username: names.staff }, data: { active: false } });
      try {
        expect((await request(app).get("/api/auth/me").set("Cookie", cookie)).status).toBe(401);
      } finally {
        await db.user.update({ where: { username: names.staff }, data: { active: true } });
      }
    });
  });

  describe("HU-02 roles (versión mínima)", () => {
    it("sin sesión, la gestión de usuarios responde 401", async () => {
      expect((await request(app).get("/api/users")).status).toBe(401);
      expect((await request(app).post("/api/users").send({})).status).toBe(401);
    });

    it("el Staff recibe 403 en toda la gestión de usuarios", async () => {
      const { cookie } = await login(names.staff);
      const list = await request(app).get("/api/users").set("Cookie", cookie);
      const create = await request(app).post("/api/users").set("Cookie", cookie).send({ username: "intruso_x", password: "clave-larga-1" });
      const patch = await request(app).patch(`/api/users/${randomUUID()}`).set("Cookie", cookie).send({ active: false });
      expect([list.status, create.status, patch.status]).toEqual([403, 403, 403]);
      expect(await db.user.findUnique({ where: { username: "intruso_x" } })).toBeNull();
    });

    it("el administrador lista usuarios sin exponer contraseñas", async () => {
      const { cookie } = await login(names.admin);
      const res = await request(app).get("/api/users").set("Cookie", cookie);
      expect(res.status).toBe(200);
      const usernames = res.body.users.map((u: { username: string }) => u.username);
      expect(usernames).toEqual(expect.arrayContaining([names.admin, names.staff]));
      expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|password_hash|\$2[aby]\$/);
    });

    it("el administrador crea un Staff; siempre con rol STAFF aunque envíe otro rol", async () => {
      const { cookie } = await login(names.admin);
      const res = await request(app)
        .post("/api/users")
        .set("Cookie", cookie)
        .send({ username: names.created.toUpperCase(), password: "clave-larga-1", role: "ADMIN" });
      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ username: names.created, role: "STAFF", active: true });
      expect(JSON.stringify(res.body)).not.toMatch(/hash|password/i);

      // El nuevo Staff puede iniciar sesión con su contraseña
      const nuevo = await login(names.created, "clave-larga-1");
      expect(nuevo.res.status).toBe(200);
      expect(nuevo.res.body.user.role).toBe("STAFF");
    });

    it("rechaza un usuario repetido (incluso con otras mayúsculas) con 409", async () => {
      const { cookie } = await login(names.admin);
      for (const username of [names.staff, names.staff.toUpperCase()]) {
        const res = await request(app).post("/api/users").set("Cookie", cookie).send({ username, password: "clave-larga-1" });
        expect(res.status).toBe(409);
        expect(res.body.error).toBe("Ese nombre de usuario ya existe");
      }
    });

    it.each([
      ["usuario muy corto", { username: "ab", password: "clave-larga-1" }, /usuario/i],
      ["usuario con espacios", { username: "con espacio", password: "clave-larga-1" }, /usuario/i],
      ["contraseña corta", { username: "valido_uno", password: "corta" }, /al menos 8/],
      ["contraseña de más de 72 bytes", { username: "valido_dos", password: "ñ".repeat(40) }, /demasiado larga/],
      ["sin cuerpo", {}, /./],
    ])("valida la entrada: %s → 400", async (_n, body, msg) => {
      const { cookie } = await login(names.admin);
      const res = await request(app).post("/api/users").set("Cookie", cookie).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(msg);
    });

    it("desactivar un Staff cierra sus sesiones al instante y bloquea su login; reactivar lo permite", async () => {
      const admin = await login(names.admin);
      const created = await db.user.findUniqueOrThrow({ where: { username: names.created } });
      const staff = await login(names.created, "clave-larga-1");
      expect((await request(app).get("/api/auth/me").set("Cookie", staff.cookie)).status).toBe(200);

      const off = await request(app).patch(`/api/users/${created.id}`).set("Cookie", admin.cookie).send({ active: false });
      expect(off.status).toBe(200);
      expect(off.body.user.active).toBe(false);
      expect((await request(app).get("/api/auth/me").set("Cookie", staff.cookie)).status).toBe(401);
      expect((await login(names.created, "clave-larga-1")).res.status).toBe(401);

      const on = await request(app).patch(`/api/users/${created.id}`).set("Cookie", admin.cookie).send({ active: true });
      expect(on.body.user.active).toBe(true);
      expect((await login(names.created, "clave-larga-1")).res.status).toBe(200);
    });

    it("no permite desactivar a un administrador (evita quedarse sin acceso)", async () => {
      const admin = await login(names.admin);
      const row = await db.user.findUniqueOrThrow({ where: { username: names.admin } });
      const res = await request(app).patch(`/api/users/${row.id}`).set("Cookie", admin.cookie).send({ active: false });
      expect(res.status).toBe(403);
      expect((await db.user.findUniqueOrThrow({ where: { id: row.id } })).active).toBe(true);
    });

    it("valida el identificador y el cuerpo al cambiar el estado", async () => {
      const { cookie } = await login(names.admin);
      expect((await request(app).patch("/api/users/no-es-uuid").set("Cookie", cookie).send({ active: false })).status).toBe(400);
      expect((await request(app).patch(`/api/users/${randomUUID()}`).set("Cookie", cookie).send({ active: "si" })).status).toBe(400);
      expect((await request(app).patch(`/api/users/${randomUUID()}`).set("Cookie", cookie).send({ active: false })).status).toBe(404);
    });
  });

  describe("administrador inicial (db:seed)", () => {
    const seedName = `semilla_${run}`;
    afterAll(async () => {
      await db.user.deleteMany({ where: { username: seedName } });
    });

    it("crea el administrador, y al repetirlo no cambia su contraseña", async () => {
      expect(await ensureAdmin(db, seedName, "primera-clave-1")).toBe("created");
      const before = await db.user.findUniqueOrThrow({ where: { username: seedName } });
      expect(before.role).toBe("ADMIN");

      expect(await ensureAdmin(db, seedName, "otra-clave-distinta")).toBe("exists");
      const after = await db.user.findUniqueOrThrow({ where: { username: seedName } });
      expect(after.passwordHash).toBe(before.passwordHash);
    });

    it("rechaza una contraseña débil o variables faltantes", async () => {
      await expect(ensureAdmin(db, seedName + "_2", "corta")).rejects.toThrow(/ADMIN_USERNAME/);
      await expect(ensureAdmin(db, undefined, undefined)).rejects.toThrow(/ADMIN_USERNAME/);
    });
  });
});
