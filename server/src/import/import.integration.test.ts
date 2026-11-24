import { randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";
import { makeXlsx, sample } from "./test-helpers.js";

const prisma = await connectTestDb("importación");
const PASSWORD = "Clave-Segura-123";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

describe.skipIf(!prisma)("HU-04, HU-05, HU-06 importación de invitados", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const adminName = `adm_im_${run}`;
  const staffName = `stf_im_${run}`;
  const app = createApp({ prisma: db, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false });
  let adminCookie = "";
  let staffCookie = "";

  async function login(username: string) {
    const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
    const raw = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    return raw.split(";")[0]!;
  }
  const newEvent = async (suffix: string, status: "ACTIVE" | "ARCHIVED" = "ACTIVE") =>
    (await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date("2026-12-05T19:00:00Z"), venue: "Salón ficticio", status } })).id;
  const guestsOf = (eventId: string) => db.guest.findMany({ where: { eventId }, orderBy: { createdAt: "asc" } });

  const preview = (eventId: string, file: Buffer, filename = "lista.xlsx", cookie = adminCookie) =>
    request(app).post(`/api/events/${eventId}/import/preview`).set("Cookie", cookie).attach("file", file, { filename, contentType: XLSX });
  const doImport = (eventId: string, file: Buffer, filename = "lista.xlsx", cookie = adminCookie) =>
    request(app).post(`/api/events/${eventId}/import`).set("Cookie", cookie).attach("file", file, { filename, contentType: XLSX });

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({
      data: [
        { username: adminName, passwordHash, role: "ADMIN" },
        { username: staffName, passwordHash, role: "STAFF" },
      ],
    });
    adminCookie = await login(adminName);
    staffCookie = await login(staffName);
  });

  afterAll(async () => {
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: [adminName, staffName] } } });
    await db.$disconnect();
  });

  describe("HU-04 plantilla", () => {
    it("el administrador descarga un .xlsx válido con el nombre correcto", async () => {
      const res = await request(app).get("/api/import-template").set("Cookie", adminCookie).buffer(true).parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain(XLSX);
      expect(res.headers["content-disposition"]).toBe('attachment; filename="plantilla-invitados.xlsx"');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as ArrayBuffer);
      expect(wb.getWorksheet("Invitados")!.getRow(1).getCell(1).value).toBe("Nombres");
    });

    it("sin sesión 401 y para el Staff 403", async () => {
      expect((await request(app).get("/api/import-template")).status).toBe(401);
      expect((await request(app).get("/api/import-template").set("Cookie", staffCookie)).status).toBe(403);
    });
  });

  describe("permisos y entradas inválidas", () => {
    it("sin sesión 401; el Staff 403 y no se importa nada", async () => {
      const id = await newEvent("Permisos");
      const file = await makeXlsx(sample(["Ana", "Ejemplo", "", "", 1]));
      const anon = await request(app).post(`/api/events/${id}/import`).attach("file", file, "lista.xlsx");
      expect(anon.status).toBe(401);
      expect((await preview(id, file, "lista.xlsx", staffCookie)).status).toBe(403);
      expect((await doImport(id, file, "lista.xlsx", staffCookie)).status).toBe(403);
      expect(await guestsOf(id)).toHaveLength(0);
    });

    it("evento inexistente 404, id inválido 400, evento archivado 409", async () => {
      const file = await makeXlsx(sample(["Ana", "Ejemplo", "", "", 1]));
      expect((await preview(randomUUID(), file)).status).toBe(404);
      expect((await preview("no-es-uuid", file)).status).toBe(400);
      const archived = await newEvent("Archivado", "ARCHIVED");
      const res = await doImport(archived, file);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/archivado/i);
      expect(await guestsOf(archived)).toHaveLength(0);
    });

    it("pide un archivo si no se envía ninguno", async () => {
      const id = await newEvent("Sin archivo");
      const res = await request(app).post(`/api/events/${id}/import/preview`).set("Cookie", adminCookie);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Selecciona un archivo/);
    });

    it("rechaza formatos no admitidos y archivos falsos con mensajes claros", async () => {
      const id = await newEvent("Formatos");
      const bad = await preview(id, Buffer.from("hola"), "lista.xls");
      expect(bad.status).toBe(400);
      expect(bad.body.error).toMatch(/Formato no admitido/);
      const fake = await preview(id, Buffer.from("Nombres,Apellidos,Pases\nAna,Ejemplo,1"), "falso.xlsx");
      expect(fake.status).toBe(400);
      expect(fake.body.error).toMatch(/no es un Excel/);
    });

    it("rechaza archivos de más de 5 MB con 413", async () => {
      const id = await newEvent("Grande");
      const big = Buffer.alloc(5 * 1024 * 1024 + 1024, "a");
      const res = await preview(id, big, "enorme.csv");
      expect(res.status).toBe(413);
      expect(res.body.error).toMatch(/5 MB/);
    });

    it("avisa si el archivo no trae las columnas obligatorias", async () => {
      const id = await newEvent("Columnas");
      const res = await preview(id, await makeXlsx([["Nombre completo", "Edad"], ["Ana", 30]]));
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Nombres, Apellidos y Número de pases/);
    });
  });

  describe("HU-05 y HU-06 vista previa", () => {
    it("muestra el reporte y NO guarda nada", async () => {
      const id = await newEvent("Vista previa");
      const file = await makeXlsx(
        sample(
          ["Ana", "Ejemplo", "ana@correo.test", "0990000001", 2],
          ["Luis", "Ejemplo", "mal-correo", "", 1],
          ["", "", "", "", ""],
          ["Eva", "Ejemplo", "", "", 0],
        ),
      );
      const res = await preview(id, file);
      expect(res.status).toBe(200);
      expect(res.body.fileName).toBe("lista.xlsx");
      expect(res.body.report).toMatchObject({ totalRows: 3, validRows: 1, invalidRows: 2, totalPasses: 2, emptyRows: [4] });
      expect(res.body.report.issues).toEqual([
        { row: 3, column: "Correo", message: "El correo no es válido (ejemplo: nombre@dominio.com)" },
        { row: 5, column: "Número de pases", message: "Debe ser mayor que 0" },
      ]);
      expect(res.body.report.preview).toHaveLength(3);
      expect(await guestsOf(id)).toHaveLength(0);
    });

    it("marca como duplicados a quienes ya están en el evento", async () => {
      const id = await newEvent("Duplicados previos");
      await doImport(id, await makeXlsx(sample(["Ana", "Ejemplo", "ana@correo.test", "", 1])));
      const res = await preview(id, await makeXlsx(sample(["Ana", "Ejemplo", "ana@correo.test", "", 1], ["Nuevo", "Invitado", "", "", 1])));
      expect(res.body.report).toMatchObject({ validRows: 1, invalidRows: 1 });
      expect(res.body.report.issues[0].message).toMatch(/ya está registrado en el evento/);
    });
  });

  describe("importación", () => {
    it("importa solo las filas válidas, con los pases completos y un código de 10 dígitos cada una", async () => {
      const id = await newEvent("Importar");
      const file = await makeXlsx(
        sample(
          ["  María ", "Peña", "MARIA@Correo.Test", "0990000001", 3],
          ["Luis", "Ejemplo", "", "", 1],
          ["Eva", "Mala", "no-es-correo", "", 1],
          ["Zoe", "Cero", "", "", 0],
        ),
      );
      const res = await doImport(id, file);
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ imported: 2, codesAssigned: 2, skipped: 2, totalPasses: 4 });

      const guests = await guestsOf(id);
      expect(guests.map((g) => `${g.firstName} ${g.lastName}`)).toEqual(["María Peña", "Luis Ejemplo"]);
      expect(guests[0]).toMatchObject({ email: "maria@correo.test", phone: "0990000001", totalPasses: 3, remainingPasses: 3, active: true, qrGeneratedAt: null });
      for (const g of guests) expect(g.code).toMatch(/^[0-9]{10}$/);
      expect(new Set(guests.map((g) => g.code)).size).toBe(guests.length);
      expect(guests[1]).toMatchObject({ email: null, phone: null, totalPasses: 1, remainingPasses: 1 });
    });

    it("el evento cuenta sus invitados en la API de eventos", async () => {
      const id = await newEvent("Conteo");
      await doImport(id, await makeXlsx(sample(["Ana", "Uno", "", "", 1], ["Luis", "Dos", "", "", 1], ["Eva", "Tres", "", "", 1])));
      const res = await request(app).get(`/api/events/${id}`).set("Cookie", adminCookie);
      expect(res.body.event.guestCount).toBe(3);
    });

    it("volver a importar el mismo archivo no duplica nada", async () => {
      const id = await newEvent("Reimportar");
      const file = await makeXlsx(sample(["Ana", "Uno", "ana@correo.test", "", 1], ["Luis", "Dos", "", "", 2]));
      expect((await doImport(id, file)).status).toBe(201);
      const again = await doImport(id, file);
      expect(again.status).toBe(400);
      expect(again.body.error).toMatch(/No hay filas válidas/);
      expect(again.body.report.invalidRows).toBe(2);
      expect(await guestsOf(id)).toHaveLength(2);
    });

    it("dos envíos simultáneos del mismo archivo importan una sola vez", async () => {
      const id = await newEvent("Doble clic");
      const file = await makeXlsx(sample(...Array.from({ length: 30 }, (_, i) => [`Persona${i}`, "Ejemplo", `p${i}@correo.test`, "", 1])));
      const [a, b] = await Promise.all([doImport(id, file), doImport(id, file)]);
      expect([a.status, b.status].sort()).toEqual([201, 400]);
      expect(await guestsOf(id)).toHaveLength(30);
    });

    it("cada evento tiene su propia lista: el mismo invitado puede estar en dos eventos", async () => {
      const a = await newEvent("Lista A");
      const b = await newEvent("Lista B");
      const file = await makeXlsx(sample(["Ana", "Uno", "ana@correo.test", "", 1]));
      expect((await doImport(a, file)).status).toBe(201);
      expect((await doImport(b, file)).status).toBe(201);
    });

    it("importa un CSV con punto y coma y tildes en ANSI, como lo guarda Excel", async () => {
      const id = await newEvent("CSV");
      const csv = Buffer.from("Nombres;Apellidos;Correo;Teléfono;Número de pases\nMaría;Peña;;0990000001;2\nJosé;Núñez;;;1\n", "latin1");
      const res = await request(app).post(`/api/events/${id}/import`).set("Cookie", adminCookie).attach("file", csv, { filename: "lista.csv", contentType: "text/csv" });
      expect(res.status).toBe(201);
      expect((await guestsOf(id)).map((g) => g.firstName)).toEqual(["María", "José"]);
    });

    it("acepta nombres de archivo con tildes y espacios", async () => {
      const id = await newEvent("Nombre archivo");
      const res = await preview(id, await makeXlsx(sample(["Ana", "Uno", "", "", 1])), "lista de niños (final).xlsx");
      expect(res.status).toBe(200);
      expect(res.body.fileName).toBe("lista de niños (final).xlsx");
    });

    it("no ejecuta fórmulas ni inyecta SQL: guarda el texto tal cual", async () => {
      const id = await newEvent("Texto raro");
      const res = await doImport(id, await makeXlsx(sample(["Robert'); DROP TABLE guests;--", "Tablas", "", "", 1])));
      expect(res.status).toBe(201);
      expect((await guestsOf(id))[0]!.firstName).toBe("Robert'); DROP TABLE guests;--");
    });

    it("importa 5.000 invitados sin bloquearse (HU-28)", async () => {
      const id = await newEvent("Lista grande");
      const rows = Array.from({ length: 5000 }, (_, i) => [`Persona${i}`, `Apellido${i}`, `p${i}@correo.test`, "", (i % 4) + 1]);
      const file = await makeXlsx(sample(...rows));
      const started = Date.now();
      const res = await doImport(id, file);
      expect(res.status).toBe(201);
      expect(res.body.imported).toBe(5000);
      expect(await db.guest.count({ where: { eventId: id } })).toBe(5000);
      expect(Date.now() - started).toBeLessThan(30_000);
    }, 90_000);
  });
});
