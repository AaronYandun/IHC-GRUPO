import { randomInt, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";
import { decodeQr } from "../test/qr.js";
import { renderQrPng } from "./render.js";
import { ZipJobs, type ZipJobView } from "./zipJobs.js";

const prisma = await connectTestDb("descargas de QR");
type Target = Parameters<typeof request>[0];
const PASSWORD = "Clave-Segura-123";

const binary = (r: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  r.on("data", (c: Buffer) => chunks.push(c));
  r.on("end", () => cb(null, Buffer.concat(chunks)));
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const code10 = () => String(randomInt(0, 10_000_000_000)).padStart(10, "0");

describe.skipIf(!prisma)("HU-10a y HU-32 descarga de QR en PNG y ZIP", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const names = { admin: `adm_dl_${run}`, admin2: `adm2_dl_${run}`, staff: `stf_dl_${run}` };
  const tmpDir = path.join(os.tmpdir(), `qr-test-${run}`);
  const baseDeps = { prisma: undefined as unknown as PrismaClient, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false };
  const zipJobs = new ZipJobs({ prisma: db, dir: tmpDir });
  const app = createApp({ ...baseDeps, prisma: db, zipJobs });
  let adminCookie = "";
  let admin2Cookie = "";
  let staffCookie = "";

  async function login(username: string) {
    const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
    const raw = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    return raw.split(";")[0]!;
  }
  const newEvent = async (suffix: string, status: "ACTIVE" | "ARCHIVED" = "ACTIVE") =>
    (await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date("2026-12-05T19:00:00Z"), venue: "Salón ficticio", status } })).id;
  const newGuest = (eventId: string, i: number, over: Record<string, unknown> = {}) => ({
    eventId,
    firstName: `Nombre${String(i).padStart(4, "0")}`,
    lastName: `Apellido${String(i).padStart(4, "0")}`,
    totalPasses: 1,
    remainingPasses: 1,
    code: code10(),
    qrGeneratedAt: new Date(),
    ...over,
  });
  const guestsWithQr = async (eventId: string, count: number) => {
    await db.guest.createMany({ data: Array.from({ length: count }, (_, i) => newGuest(eventId, i)) });
    return db.guest.findMany({ where: { eventId }, orderBy: { lastName: "asc" } });
  };

  const startZip = (eventId: string, body?: object, cookie = adminCookie, a: Target = app) => request(a).post(`/api/events/${eventId}/qr-zip`).set("Cookie", cookie).send(body ?? {});
  const status = (jobId: string, cookie = adminCookie, a: Target = app) => request(a).get(`/api/qr-zip/${jobId}`).set("Cookie", cookie);
  const download = (jobId: string, cookie = adminCookie, a: Target = app) => request(a).get(`/api/qr-zip/${jobId}/download`).set("Cookie", cookie).buffer(true).parse(binary);
  /** Espera a que el trabajo termine y devuelve su estado final. */
  async function waitDone(jobId: string, cookie = adminCookie, a: Target = app, timeout = 60_000): Promise<ZipJobView> {
    const limit = Date.now() + timeout;
    for (;;) {
      const job = (await status(jobId, cookie, a)).body.job as ZipJobView;
      if (job.status !== "running") return job;
      if (Date.now() > limit) throw new Error("El ZIP tardó demasiado");
      await sleep(25);
    }
  }
  const unzip = (buf: Buffer) => unzipSync(new Uint8Array(buf));

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({
      data: [
        { username: names.admin, passwordHash, role: "ADMIN" },
        { username: names.admin2, passwordHash, role: "ADMIN" },
        { username: names.staff, passwordHash, role: "STAFF" },
      ],
    });
    [adminCookie, admin2Cookie, staffCookie] = await Promise.all([login(names.admin), login(names.admin2), login(names.staff)]);
  });

  afterAll(async () => {
    zipJobs.dispose();
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: Object.values(names) } } });
    await db.$disconnect();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe("permisos", () => {
    it("sin sesión 401 y para el Staff 403 en todas las rutas", async () => {
      const ev = await newEvent("Permisos");
      const [g] = await guestsWithQr(ev, 1);
      const calls = [
        (c: string) => request(app).get(`/api/guests/${g!.id}/qr/download`).set("Cookie", c),
        (c: string) => request(app).post(`/api/events/${ev}/qr-zip`).set("Cookie", c).send({}),
        (c: string) => request(app).get(`/api/qr-zip/${randomUUID()}`).set("Cookie", c),
        (c: string) => request(app).get(`/api/qr-zip/${randomUUID()}/download`).set("Cookie", c),
      ];
      for (const call of calls) {
        expect((await call("")).status).toBe(401);
        expect((await call(staffCookie)).status).toBe(403);
      }
    });
  });

  describe("PNG de un invitado", () => {
    it("se descarga en alta resolución con el nombre codigo_apellido_nombre.png", async () => {
      const ev = await newEvent("PNG");
      const g = await db.guest.create({ data: newGuest(ev, 1, { code: "0012345678", firstName: "María José", lastName: "Peña Núñez" }) }).catch(async () => {
        await db.guest.deleteMany({ where: { code: "0012345678" } });
        return db.guest.create({ data: newGuest(ev, 1, { code: "0012345678", firstName: "María José", lastName: "Peña Núñez" }) });
      });
      const res = await request(app).get(`/api/guests/${g.id}/qr/download`).set("Cookie", adminCookie).buffer(true).parse(binary);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toBe("image/png");
      expect(res.headers["content-disposition"]).toBe('attachment; filename="0012345678_pena-nunez_maria-jose.png"');
      const png = res.body as unknown as Buffer;
      expect(png.readUInt32BE(16)).toBe(1024); // ancho
      expect(png.readUInt32BE(20)).toBe(1024); // alto
      expect(decodeQr(png)).toBe("0012345678");
    });

    it("acepta ?size= (hasta 2048) y rechaza tamaños inválidos", async () => {
      const ev = await newEvent("PNG tamaño");
      const [g] = await guestsWithQr(ev, 1);
      const big = await request(app).get(`/api/guests/${g!.id}/qr/download?size=2048`).set("Cookie", adminCookie).buffer(true).parse(binary);
      expect((big.body as unknown as Buffer).readUInt32BE(16)).toBe(2048);
      for (const q of ["size=50", "size=9999", "size=abc"]) {
        expect((await request(app).get(`/api/guests/${g!.id}/qr/download?${q}`).set("Cookie", adminCookie)).status).toBe(400);
      }
    });

    it("no se descarga si no hay código o no se generó el QR; 404 si no existe; 400 si el id es inválido", async () => {
      const ev = await newEvent("PNG errores");
      const noCode = await db.guest.create({ data: newGuest(ev, 1, { code: null, qrGeneratedAt: null }) });
      const noQr = await db.guest.create({ data: newGuest(ev, 2, { qrGeneratedAt: null }) });
      expect((await request(app).get(`/api/guests/${noCode.id}/qr/download`).set("Cookie", adminCookie)).status).toBe(404);
      expect((await request(app).get(`/api/guests/${noQr.id}/qr/download`).set("Cookie", adminCookie)).status).toBe(404);
      expect((await request(app).get(`/api/guests/${randomUUID()}/qr/download`).set("Cookie", adminCookie)).status).toBe(404);
      expect((await request(app).get("/api/guests/no-es-uuid/qr/download").set("Cookie", adminCookie)).status).toBe(400);
    });
  });

  describe("ZIP en segundo plano", () => {
    it("responde de inmediato con 202 y un trabajo; al terminar entrega un ZIP con un PNG por invitado", async () => {
      const ev = await newEvent("ZIP todos");
      const guests = await guestsWithQr(ev, 12);
      const res = await startZip(ev);
      expect(res.status).toBe(202);
      expect(res.body.job).toMatchObject({ status: "running", total: 12, skipped: 0 });
      expect(res.body.job.id).toMatch(/^[0-9a-f-]{36}$/);

      const job = await waitDone(res.body.job.id);
      expect(job).toMatchObject({ status: "done", total: 12, done: 12 });
      expect(job.size).toBeGreaterThan(0);

      const file = await download(job.id);
      expect(file.status).toBe(200);
      expect(file.headers["content-type"]).toBe("application/zip");
      expect(file.headers["content-disposition"]).toMatch(/^attachment; filename="?qr_prueba-[a-z0-9]+-zip-todos_\d{4}-\d{2}-\d{2}\.zip"?$/);

      const entries = unzip(file.body as unknown as Buffer);
      expect(Object.keys(entries)).toHaveLength(12);
      for (const g of guests) {
        const name = `${g.code}_${g.lastName.toLowerCase()}_${g.firstName.toLowerCase()}.png`;
        expect(entries[name], `falta ${name}`).toBeDefined();
        // Cada imagen es de alta resolución y contiene solo el código de su invitado
        const png = Buffer.from(entries[name]!);
        expect(png.readUInt32BE(16)).toBe(1024);
        expect(decodeQr(png)).toBe(g.code);
      }
    });

    it("con guestIds incluye solo a los seleccionados y cuenta los omitidos", async () => {
      const ev = await newEvent("ZIP selección");
      const other = await newEvent("ZIP otro evento");
      const guests = await guestsWithQr(ev, 5);
      const [foreign] = await guestsWithQr(other, 1);
      const noQr = await db.guest.create({ data: newGuest(ev, 99, { qrGeneratedAt: null }) });

      const picked = [guests[0]!.id, guests[2]!.id, guests[4]!.id];
      const res = await startZip(ev, { guestIds: [...picked, foreign!.id, noQr.id, picked[0]] });
      expect(res.status).toBe(202);
      // El repetido no cuenta doble; el de otro evento y el que no tiene QR se omiten
      expect(res.body.job).toMatchObject({ total: 3, skipped: 2 });

      const job = await waitDone(res.body.job.id);
      const entries = unzip((await download(job.id)).body as unknown as Buffer);
      expect(Object.keys(entries).sort()).toEqual(
        picked.map((id) => guests.find((g) => g.id === id)!).map((g) => `${g.code}_${g.lastName.toLowerCase()}_${g.firstName.toLowerCase()}.png`).sort(),
      );
      // Nunca entra el QR de un invitado de otro evento
      expect(Object.keys(entries).some((n) => n.startsWith(foreign!.code!))).toBe(false);
    });

    it("solo incluye invitados con QR ya generado y el ZIP se llama como el evento", async () => {
      const ev = await newEvent("Mezcla");
      await guestsWithQr(ev, 3);
      await db.guest.create({ data: newGuest(ev, 50, { qrGeneratedAt: null }) });
      await db.guest.create({ data: newGuest(ev, 51, { code: null, qrGeneratedAt: null }) });
      const res = await startZip(ev);
      expect(res.body.job.total).toBe(3);
      const job = await waitDone(res.body.job.id);
      expect(job.fileName).toMatch(/^qr_prueba-.*-mezcla_\d{4}-\d{2}-\d{2}\.zip$/);
    });

    it("sanea los nombres: tildes, espacios y rutas no pueden salirse del ZIP", async () => {
      const ev = await newEvent("Nombres raros");
      await db.guest.createMany({
        data: [
          newGuest(ev, 1, { firstName: "José Ñandú", lastName: "O'Brien ../../etc" }),
          newGuest(ev, 2, { firstName: "日本", lastName: "Ω" }),
        ],
      });
      const job = await waitDone((await startZip(ev)).body.job.id);
      const names = Object.keys(unzip((await download(job.id)).body as unknown as Buffer));
      expect(names).toHaveLength(2);
      for (const n of names) expect(n).toMatch(/^\d{10}_[a-z0-9-]+_[a-z0-9-]+\.png$/);
      expect(names.some((n) => n.includes("jose-nandu") && n.includes("o-brien-etc"))).toBe(true);
    });

    it("se puede descargar de un evento archivado", async () => {
      const ev = await newEvent("Archivado", "ARCHIVED");
      await guestsWithQr(ev, 2);
      const res = await startZip(ev);
      expect(res.status).toBe(202);
      expect((await waitDone(res.body.job.id)).status).toBe("done");
    });

    it("errores de entrada: evento inexistente 404, id inválido 400, nada que descargar 409", async () => {
      expect((await startZip(randomUUID())).status).toBe(404);
      expect((await startZip("no-es-uuid")).status).toBe(400);
      const empty = await newEvent("Sin QR");
      await db.guest.create({ data: newGuest(empty, 1, { qrGeneratedAt: null }) });
      const none = await startZip(empty);
      expect(none.status).toBe(409);
      expect(none.body.error).toMatch(/Genera los QR primero/);
      const ev = await newEvent("Cuerpo");
      await guestsWithQr(ev, 1);
      for (const body of [{ guestIds: [] }, { guestIds: ["no-es-uuid"] }, { guestIds: "x" }, { guestIds: Array.from({ length: 2001 }, () => randomUUID()) }]) {
        expect((await startZip(ev, body)).status).toBe(400);
      }
    });

    it("el avance se puede consultar mientras corre y nunca retrocede", async () => {
      const ev = await newEvent("Avance");
      await guestsWithQr(ev, 40);
      const slow = new ZipJobs({
        prisma: db,
        dir: tmpDir,
        render: async (c, s) => {
          await sleep(15);
          return renderQrPng(c, s);
        },
      });
      const slowApp = createApp({ ...baseDeps, prisma: db, zipJobs: slow });
      try {
        const res = await startZip(ev, {}, adminCookie, slowApp);
        const seen: number[] = [];
        for (;;) {
          const job = (await status(res.body.job.id, adminCookie, slowApp)).body.job as ZipJobView;
          seen.push(job.done);
          expect(job.total).toBe(40);
          if (job.status === "done") break;
          await sleep(30);
        }
        expect(seen).toEqual([...seen].sort((a, b) => a - b));
        expect(seen.some((d) => d > 0 && d < 40)).toBe(true); // se vio avance parcial
        expect(seen.at(-1)).toBe(40);
      } finally {
        slow.dispose();
      }
    });

    it("el ZIP no está disponible hasta terminar (409) y un id desconocido da 404", async () => {
      const ev = await newEvent("Todavía no");
      await guestsWithQr(ev, 2);
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const jobs = new ZipJobs({ prisma: db, dir: tmpDir, render: async (c, s) => (await gate, renderQrPng(c, s)) });
      const a = createApp({ ...baseDeps, prisma: db, zipJobs: jobs });
      try {
        const res = await startZip(ev, {}, adminCookie, a);
        const early = await download(res.body.job.id, adminCookie, a);
        expect(early.status).toBe(409);
        release();
        expect((await waitDone(res.body.job.id, adminCookie, a)).status).toBe("done");
        expect((await download(res.body.job.id, adminCookie, a)).status).toBe(200);
      } finally {
        release();
        jobs.dispose();
      }
      expect((await status(randomUUID())).status).toBe(404);
      expect((await download(randomUUID())).status).toBe(404);
      expect((await status("no-es-uuid")).status).toBe(400);
    });

    it("otro administrador no puede ver ni descargar el trabajo de alguien más", async () => {
      const ev = await newEvent("Privado");
      await guestsWithQr(ev, 2);
      const res = await startZip(ev);
      await waitDone(res.body.job.id);
      expect((await status(res.body.job.id, admin2Cookie)).status).toBe(404);
      expect((await download(res.body.job.id, admin2Cookie)).status).toBe(404);
    });

    it("limita a una descarga en curso por usuario y a un tope global (429)", async () => {
      const ev = await newEvent("Límites");
      await guestsWithQr(ev, 2);
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const jobs = new ZipJobs({ prisma: db, dir: tmpDir, maxRunningTotal: 1, render: async (c, s) => (await gate, renderQrPng(c, s)) });
      const a = createApp({ ...baseDeps, prisma: db, zipJobs: jobs });
      try {
        const first = await startZip(ev, {}, adminCookie, a);
        expect(first.status).toBe(202);
        const again = await startZip(ev, {}, adminCookie, a);
        expect(again.status).toBe(409);
        expect(again.body.error).toMatch(/descarga en curso/);
        // Otro usuario choca con el tope global
        const other = await startZip(ev, {}, admin2Cookie, a);
        expect(other.status).toBe(429);
        release();
        await waitDone(first.body.job.id, adminCookie, a);
        // Terminado el primero, ya se puede pedir otro
        expect((await startZip(ev, {}, adminCookie, a)).status).toBe(202);
      } finally {
        release();
        jobs.dispose();
      }
    });

    it("si falla la generación el trabajo queda en «failed» con mensaje en español y libera al usuario", async () => {
      const ev = await newEvent("Falla");
      await guestsWithQr(ev, 3);
      let calls = 0;
      const jobs = new ZipJobs({
        prisma: db,
        dir: tmpDir,
        render: async (c, s) => {
          if (++calls === 2) throw new Error("fallo de prueba");
          return renderQrPng(c, s);
        },
      });
      const a = createApp({ ...baseDeps, prisma: db, zipJobs: jobs });
      try {
        const res = await startZip(ev, {}, adminCookie, a);
        const job = await waitDone(res.body.job.id, adminCookie, a);
        expect(job.status).toBe("failed");
        expect(job.error).toBe("No se pudo generar el ZIP. Inténtalo de nuevo.");
        expect(JSON.stringify(job)).not.toContain("fallo de prueba");
        expect((await download(res.body.job.id, adminCookie, a)).status).toBe(404);
        expect(fs.existsSync(path.join(tmpDir, `${res.body.job.id}.zip`))).toBe(false);
        calls = 10; // ya no falla
        expect((await startZip(ev, {}, adminCookie, a)).status).toBe(202);
      } finally {
        jobs.dispose();
      }
    });

    it("los ZIP vencidos se borran del disco y dejan de existir", async () => {
      const ev = await newEvent("Vence");
      await guestsWithQr(ev, 2);
      const jobs = new ZipJobs({ prisma: db, dir: tmpDir, ttlMs: 1000 });
      const a = createApp({ ...baseDeps, prisma: db, zipJobs: jobs });
      try {
        const res = await startZip(ev, {}, adminCookie, a);
        await waitDone(res.body.job.id, adminCookie, a);
        const file = path.join(tmpDir, `${res.body.job.id}.zip`);
        expect(fs.existsSync(file)).toBe(true);
        expect(await jobs.cleanup(Date.now() + 500)).toBe(0); // aún no vence
        expect(await jobs.cleanup(Date.now() + 5000)).toBe(1);
        expect(fs.existsSync(file)).toBe(false);
        expect((await status(res.body.job.id, adminCookie, a)).status).toBe(404);
      } finally {
        jobs.dispose();
      }
    });

    it("un ZIP de 5.000 invitados se arma en segundo plano sin bloquear el servidor (HU-28)", async () => {
      const ev = await newEvent("Lista grande");
      await guestsWithQr(ev, 5000);
      const server = app.listen(0);
      onTestFinished(() => void server.close());
      const started = Date.now();
      const res = await startZip(ev, {}, adminCookie, server);
      expect(res.status).toBe(202);
      expect(Date.now() - started).toBeLessThan(5000); // la petición no espera al ZIP

      // Mientras se genera, el servidor sigue atendiendo otras peticiones rápido
      const pings: number[] = [];
      for (;;) {
        const t = Date.now();
        const job = (await status(res.body.job.id, adminCookie, server)).body.job as ZipJobView;
        pings.push(Date.now() - t);
        if (job.status !== "running") break;
        await sleep(50);
      }
      expect(Math.max(...pings)).toBeLessThan(2000);

      const job = await waitDone(res.body.job.id, adminCookie, server);
      expect(job).toMatchObject({ status: "done", total: 5000, done: 5000 });
      expect(Date.now() - started).toBeLessThan(60_000);

      const entries = unzip((await download(job.id, adminCookie, server)).body as unknown as Buffer);
      const names = Object.keys(entries);
      expect(names).toHaveLength(5000);
      expect(new Set(names).size).toBe(5000);
      // Muestra: las imágenes se leen y contienen su código
      for (const name of [names[0]!, names[2500]!, names[4999]!]) {
        expect(decodeQr(Buffer.from(entries[name]!))).toBe(name.slice(0, 10));
      }
    }, 120_000);
  });
});
