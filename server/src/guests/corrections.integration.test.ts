import { randomInt, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import { generateUniqueCodes } from "../codes/generate.js";
import { createMailer, type Mail } from "../email/mailer.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";
import { decodeQr } from "../test/qr.js";

const prisma = await connectTestDb("correcciones y correo");
const PASSWORD = "Clave-Segura-123";

describe.skipIf(!prisma)("HU-13, HU-21 y HU-12", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const names = { admin: `adm_co_${run}`, staff: `stf_co_${run}` };
  const outbox: Mail[] = [];
  // Correo de mentira: nada sale a internet. Las direcciones con "falla" dan error.
  const mailer = {
    send: async (m: Mail) => {
      if (m.to.includes("falla")) throw new Error("Buzón no disponible");
      outbox.push(m);
    },
  };
  const deps = { prisma: undefined as unknown as PrismaClient, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false };
  const app = createApp({ ...deps, prisma: db, mailer });
  let admin = "";
  let staff = "";
  let adminId = "";

  const login = async (username: string) => {
    const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
    return (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(SESSION_COOKIE))!.split(";")[0]!;
  };
  const event = async (suffix: string) => (await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date(), venue: "Salón" } })).id;
  const guest = (eventId: string, i = 1, over: Record<string, unknown> = {}) =>
    db.guest.create({ data: { eventId, firstName: `Nombre${i}`, lastName: "Corr", code: String(randomInt(0, 1e10)).padStart(10, "0"), totalPasses: 3, remainingPasses: 3, ...over } });
  const post = (url: string, body: object = {}, cookie = admin) => request(app).post(url).set("Cookie", cookie).send(body);
  const scan = (eventId: string, code: string, over: object = {}) => post("/api/scan", { eventId, code, ...over }, staff);
  const getGuest = async (id: string) => (await request(app).get(`/api/guests/${id}`).set("Cookie", admin)).body.guest;

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({ data: [{ username: names.admin, passwordHash, role: "ADMIN" }, { username: names.staff, passwordHash, role: "STAFF" }] });
    [admin, staff] = await Promise.all([login(names.admin), login(names.staff)]);
    adminId = (await db.user.findUniqueOrThrow({ where: { username: names.admin } })).id;
  });

  afterAll(async () => {
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.scan.deleteMany({ where: { eventId: { in: ids } } });
    await db.revokedCode.deleteMany({ where: { revokedById: adminId } });
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: Object.values(names) } } });
    await db.$disconnect();
  });

  describe("HU-13 reemitir código", () => {
    it("el código anterior deja de valer de inmediato y el nuevo funciona; los pases se conservan", async () => {
      const ev = await event("Reemitir");
      const g = await guest(ev);
      await scan(ev, g.code!);
      await db.printLog.create({ data: { guestId: g.id, userId: adminId, design: "card", code: g.code! } });
      const res = await post(`/api/guests/${g.id}/reissue`, { reason: "Perdió la credencial" });
      expect(res.status).toBe(200);
      const fresh = res.body.guest;
      expect(fresh.code).toMatch(/^[0-9]{10}$/);
      expect(fresh.code).not.toBe(g.code);
      expect(fresh).toMatchObject({ remainingPasses: 2, pendingPrint: true, printCount: 1 });
      expect((await scan(ev, g.code!)).body).toEqual({ result: "REVOKED", message: "Este código fue revocado. Pide el código nuevo." });
      // Acaba de ingresar hace un instante, así que se confirma el aviso de reescaneo
      expect((await scan(ev, fresh.code, { confirmDuplicate: true })).body.result).toBe("VALID");
      expect(await db.revokedCode.findUnique({ where: { code: g.code! } })).toMatchObject({ reason: "Perdió la credencial", revokedById: adminId, guestId: g.id });
    });

    it("un código revocado nunca se vuelve a asignar", async () => {
      const ev = await event("No reusar");
      const g = await guest(ev);
      await post(`/api/guests/${g.id}/reissue`, { reason: "Filtrado" });
      const queue = [g.code!, "0000000009"];
      expect(await generateUniqueCodes(db, 1, () => queue.shift() ?? "0000000008")).not.toContain(g.code);
    });

    it("exige motivo, evento no archivado y administrador", async () => {
      const ev = await event("Reemitir errores");
      const g = await guest(ev);
      expect((await post(`/api/guests/${g.id}/reissue`, {})).status).toBe(400);
      expect((await post(`/api/guests/${g.id}/reissue`, { reason: "x" })).status).toBe(400);
      expect((await post(`/api/guests/${g.id}/reissue`, { reason: "motivo" }, staff)).status).toBe(403);
      expect((await post(`/api/guests/${randomUUID()}/reissue`, { reason: "motivo" })).status).toBe(404);
      await db.event.update({ where: { id: ev }, data: { status: "ARCHIVED" } });
      expect((await post(`/api/guests/${g.id}/reissue`, { reason: "motivo" })).status).toBe(409);
    });
  });

  describe("HU-21 revertir un ingreso", () => {
    it("devuelve los pases y registra usuario, fecha y motivo", async () => {
      const ev = await event("Revertir");
      const g = await guest(ev);
      await scan(ev, g.code!, { persons: 2 });
      const row = await db.scan.findFirstOrThrow({ where: { guestId: g.id } });
      const res = await post(`/api/scans/${row.id}/revert`, { reason: "Se equivocó el staff" });
      expect(res.body).toEqual({ returned: 2, passesRemaining: 3, passesTotal: 3 });
      const after = await db.scan.findUniqueOrThrow({ where: { id: row.id } });
      expect(after).toMatchObject({ revertedById: adminId, revertReason: "Se equivocó el staff" });
      expect(Math.abs(after.revertedAt!.getTime() - Date.now())).toBeLessThan(60_000);
      const history = await request(app).get(`/api/events/${ev}/scans`).set("Cookie", admin);
      expect(history.body.scans[0]).toMatchObject({ revertedBy: names.admin, revertReason: "Se equivocó el staff" });
      // Ya no cuenta como ingresado: se puede escanear sin aviso y se podría eliminar
      expect((await getGuest(g.id)).entered).toBe(false);
      expect((await scan(ev, g.code!)).body.result).toBe("VALID");
    });

    it("no se revierte dos veces, ni a la vez, ni un rechazo", async () => {
      const ev = await event("Doble reversión");
      const g = await guest(ev);
      await scan(ev, g.code!);
      await scan(ev, g.code!); // duplicado: no es ingreso
      const rows = await db.scan.findMany({ where: { guestId: g.id }, orderBy: { createdAt: "asc" } });
      const results = await Promise.all(Array.from({ length: 5 }, () => post(`/api/scans/${rows[0]!.id}/revert`, { reason: "motivo" })));
      expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409, 409, 409]);
      expect((await getGuest(g.id)).remainingPasses).toBe(3);
      expect((await post(`/api/scans/${rows[1]!.id}/revert`, { reason: "motivo" })).status).toBe(409);
      expect((await post(`/api/scans/${randomUUID()}/revert`, { reason: "motivo" })).status).toBe(404);
      expect((await post(`/api/scans/${rows[0]!.id}/revert`, { reason: "motivo" }, staff)).status).toBe(403);
    });
  });

  describe("HU-12 envío por correo", () => {
    const wait = async (id: string) => {
      for (;;) {
        const job = (await request(app).get(`/api/email-jobs/${id}`).set("Cookie", admin)).body.job;
        if (job.status === "done") return job;
        await new Promise((r) => setTimeout(r, 25));
      }
    };

    it("envía el QR con el código, registra enviado o fallido y omite a quien no tiene correo", async () => {
      const ev = await event("Correo");
      const ok = await guest(ev, 1, { email: "uno@correo.test", firstName: "<Ana>" });
      const bad = await guest(ev, 2, { email: "falla@correo.test" });
      await guest(ev, 3);
      outbox.length = 0;
      const res = await post(`/api/events/${ev}/emails`);
      expect(res.status).toBe(202);
      expect(await wait(res.body.job.id)).toMatchObject({ total: 2, sent: 1, failed: 1, skipped: 1 });
      expect(outbox).toHaveLength(1);
      expect(outbox[0]!.to).toBe("uno@correo.test");
      expect(outbox[0]!.text).toContain(ok.code!);
      expect(outbox[0]!.html).not.toContain("<Ana>"); // se escapa el HTML
      expect(decodeQr(outbox[0]!.attachments[0]!.content)).toBe(ok.code);
      expect((await getGuest(ok.id)).emailStatus).toBe("SENT");
      expect((await getGuest(bad.id)).emailStatus).toBe("FAILED");
      expect((await db.emailLog.findFirstOrThrow({ where: { guestId: bad.id } })).error).toContain("Buzón no disponible");
    });

    it("reenvía a uno específico y «solo pendientes» no repite a quien ya recibió", async () => {
      const ev = await event("Reenviar");
      const a = await guest(ev, 1, { email: "a@correo.test" });
      await wait((await post(`/api/events/${ev}/emails`, { guestIds: [a.id] })).body.job.id);
      outbox.length = 0;
      expect((await post(`/api/events/${ev}/emails`, { onlyPending: true })).status).toBe(409);
      await wait((await post(`/api/events/${ev}/emails`, { guestIds: [a.id] })).body.job.id);
      expect(outbox).toHaveLength(1);
      // Tras reemitir el código vuelve a estar pendiente
      await post(`/api/guests/${a.id}/reissue`, { reason: "nuevo código" });
      expect((await getGuest(a.id)).emailStatus).toBeNull();
      expect((await post(`/api/events/${ev}/emails`, { onlyPending: true })).status).toBe(202);
    });

    it("sin servidor de correo lo dice con claridad", async () => {
      const off = createApp({ ...deps, prisma: db });
      const ev = await event("Sin correo");
      const res = await request(off).post(`/api/events/${ev}/emails`).set("Cookie", admin).send({});
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/no está configurado/);
      expect((await request(off).get("/api/email/status").set("Cookie", admin)).body).toEqual({ configured: false });
      expect(createMailer({ port: 25, secure: false, from: "x@y.test" })).toBeNull();
      expect((await post(`/api/events/${ev}/emails`, {}, staff)).status).toBe(403);
    });
  });
});
