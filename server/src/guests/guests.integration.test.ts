import { randomInt, randomUUID } from "node:crypto";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { hashPassword } from "../auth/password.js";
import { SESSION_COOKIE } from "../auth/sessions.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { connectTestDb } from "../test/db.js";
import { exportFileName, safeText } from "./export.js";

const prisma = await connectTestDb("invitados");
const PASSWORD = "Clave-Segura-123";
const code10 = () => String(randomInt(0, 10_000_000_000)).padStart(10, "0");

const binary = (r: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  r.on("data", (c: Buffer) => chunks.push(c));
  r.on("end", () => cb(null, Buffer.concat(chunks)));
};

describe("exportación: utilidades", () => {
  it.each([
    ["=1+1", "'=1+1"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["+cmd|' /C calc'!A1", "'+cmd|' /C calc'!A1"],
    ["-2+3+HYPERLINK()", "'-2+3+HYPERLINK()"],
    ["\tx", "'\tx"],
  ])("neutraliza %j", (input, expected) => {
    expect(safeText(input)).toBe(expected);
  });

  it.each(["Ana", "+593 99 000 0001", "0990000001", "O'Brien", "ana@correo.test", "", "Pérez-Gómez"])("no altera %j", (value) => {
    expect(safeText(value)).toBe(value);
  });

  it("el archivo se llama como el evento", () => {
    expect(exportFileName("Gala Señorial 2026", new Date("2026-12-05T00:00:00Z"))).toBe("invitados_gala-senorial-2026_2026-12-05.xlsx");
  });
});

describe.skipIf(!prisma)("HU-07 y HU-11 invitados", () => {
  const db = prisma as PrismaClient;
  const run = randomUUID().slice(0, 8);
  const tag = `Prueba ${run}`;
  const names = { admin: `adm_gu_${run}`, staff: `stf_gu_${run}` };
  const app = createApp({ prisma: db, pingDb: async () => {}, session: { idleMinutes: 30, maxHours: 12 }, secureCookies: false, scanDuplicateSeconds: 10 });
  let adminCookie = "";
  let staffCookie = "";
  let staffId = "";

  async function login(username: string) {
    const res = await request(app).post("/api/auth/login").send({ username, password: PASSWORD });
    const raw = (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    return raw.split(";")[0]!;
  }
  const newEvent = async (suffix: string, status: "ACTIVE" | "INACTIVE" | "ARCHIVED" = "ACTIVE") =>
    (await db.event.create({ data: { name: `${tag} ${suffix}`, date: new Date("2026-12-05T19:00:00Z"), venue: "Salón ficticio", status } })).id;
  const seed = (eventId: string, over: Record<string, unknown> = {}) =>
    db.guest.create({ data: { eventId, firstName: "Ana", lastName: "Ejemplo", code: code10(), totalPasses: 3, remainingPasses: 3, ...over } });

  const api = {
    list: (ev: string, query = "") => request(app).get(`/api/events/${ev}/guests${query}`).set("Cookie", adminCookie),
    add: (ev: string, body: object) => request(app).post(`/api/events/${ev}/guests`).set("Cookie", adminCookie).send(body),
    get: (id: string) => request(app).get(`/api/guests/${id}`).set("Cookie", adminCookie),
    patch: (id: string, body: unknown) => request(app).patch(`/api/guests/${id}`).set("Cookie", adminCookie).send(body as object),
    del: (id: string) => request(app).delete(`/api/guests/${id}`).set("Cookie", adminCookie),
    scan: (eventId: string, code: string, confirm = true) =>
      request(app).post("/api/scan").set("Cookie", staffCookie).send({ eventId, code, confirmDuplicate: confirm }),
    export: (ev: string) => request(app).get(`/api/events/${ev}/export.xlsx`).set("Cookie", adminCookie).buffer(true).parse(binary),
  };
  const body = (over: Record<string, unknown> = {}) => ({ firstName: "Nuevo", lastName: "Invitado", passes: 2, ...over });
  const row = (id: string) => db.guest.findUnique({ where: { id } });

  beforeAll(async () => {
    const passwordHash = await hashPassword(PASSWORD);
    await db.user.createMany({
      data: [
        { username: names.admin, passwordHash, role: "ADMIN" },
        { username: names.staff, passwordHash, role: "STAFF" },
      ],
    });
    [adminCookie, staffCookie] = await Promise.all([login(names.admin), login(names.staff)]);
    staffId = (await db.user.findUniqueOrThrow({ where: { username: names.staff } })).id;
  });

  afterAll(async () => {
    const ids = (await db.event.findMany({ where: { name: { startsWith: tag } }, select: { id: true } })).map((e) => e.id);
    await db.scan.deleteMany({ where: { OR: [{ eventId: { in: ids } }, { staffId }] } });
    await db.guest.deleteMany({ where: { eventId: { in: ids } } });
    await db.event.deleteMany({ where: { id: { in: ids } } });
    await db.user.deleteMany({ where: { username: { in: Object.values(names) } } });
    await db.$disconnect();
  });

  describe("permisos", () => {
    it("sin sesión 401 y el Staff 403 en todas las rutas, sin cambiar nada", async () => {
      const ev = await newEvent("Permisos");
      const g = await seed(ev);
      const calls = [
        (c: string) => request(app).get(`/api/events/${ev}/guests`).set("Cookie", c),
        (c: string) => request(app).post(`/api/events/${ev}/guests`).set("Cookie", c).send(body()),
        (c: string) => request(app).get(`/api/guests/${g.id}`).set("Cookie", c),
        (c: string) => request(app).patch(`/api/guests/${g.id}`).set("Cookie", c).send({ passes: 99 }),
        (c: string) => request(app).delete(`/api/guests/${g.id}`).set("Cookie", c),
        (c: string) => request(app).get(`/api/events/${ev}/export.xlsx`).set("Cookie", c),
      ];
      for (const call of calls) {
        expect((await call("")).status).toBe(401);
        expect((await call(staffCookie)).status).toBe(403);
      }
      expect(await db.guest.count({ where: { eventId: ev } })).toBe(1);
      expect((await row(g.id))!.totalPasses).toBe(3);
    });
  });

  describe("HU-07 agregar", () => {
    it("crea al invitado con un código de 10 dígitos automático y todos sus pases", async () => {
      const ev = await newEvent("Agregar");
      const res = await api.add(ev, body({ firstName: "  María   José ", lastName: "Peña", email: "MARIA@Correo.Test", phone: " 099 000 0001 ", passes: 4 }));
      expect(res.status).toBe(201);
      expect(res.body.guest).toMatchObject({
        firstName: "María José", lastName: "Peña", email: "maria@correo.test", phone: "099 000 0001",
        totalPasses: 4, remainingPasses: 4, active: true, entered: false, qrGeneratedAt: null,
      });
      expect(res.body.guest.code).toMatch(/^[0-9]{10}$/);
      expect((await row(res.body.guest.id))!.code).toBe(res.body.guest.code);
    });

    it("correo y teléfono son opcionales (vacío o ausente)", async () => {
      const ev = await newEvent("Opcionales");
      const a = await api.add(ev, body({ firstName: "Sin" }));
      const b = await api.add(ev, body({ firstName: "Vacio", email: "", phone: "   " }));
      expect([a.status, b.status]).toEqual([201, 201]);
      expect(b.body.guest).toMatchObject({ email: null, phone: null });
    });

    it("ignora el código y los pases restantes que mande el cliente", async () => {
      const ev = await newEvent("Forzar");
      const res = await api.add(ev, body({ code: "0000000000", remainingPasses: 99, active: false }));
      expect(res.status).toBe(201);
      expect(res.body.guest.code).not.toBe("0000000000");
      expect(res.body.guest).toMatchObject({ remainingPasses: 2, active: true });
    });

    it.each([
      ["sin nombres", { firstName: undefined }, /nombres/i],
      ["nombres vacíos", { firstName: "   " }, /Nombres: Este dato es obligatorio/],
      ["apellidos de más de 80", { lastName: "x".repeat(81) }, /Máximo 80/],
      ["correo inválido", { email: "mal-correo" }, /correo no es válido/i],
      ["teléfono inválido", { phone: "abc" }, /Teléfono no válido/],
      ["sin pases", { passes: undefined }, /número de pases/i],
      ["pases en 0", { passes: 0 }, /mayor que 0/],
      ["pases negativos", { passes: -3 }, /mayor que 0/],
      ["pases con decimales", { passes: 1.5 }, /entero/],
      ["pases como texto", { passes: "3" }, /número de pases/i],
      ["más de 100 pases", { passes: 101 }, /máximo es 100/i],
    ])("rechaza %s con 400", async (_n, over, message) => {
      const ev = await newEvent("Validar");
      const res = await api.add(ev, body(over));
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(message);
      expect(await db.guest.count({ where: { eventId: ev } })).toBe(0);
    });

    it("rechaza duplicados con la misma regla que la importación (409)", async () => {
      const ev = await newEvent("Duplicados");
      await api.add(ev, body({ firstName: "Ana", lastName: "Peña", email: "ana@correo.test", phone: "0990000001" }));
      const email = await api.add(ev, body({ firstName: "Otra", lastName: "Persona", email: "ANA@correo.test" }));
      expect(email.status).toBe(409);
      expect(email.body.error).toMatch(/correo ya está registrado/);
      const identity = await api.add(ev, body({ firstName: "ANA", lastName: "pena", phone: "099-000-0001" }));
      expect(identity.status).toBe(409);
      expect(identity.body.error).toMatch(/Ya existe un invitado/);
      // Mismo nombre con otro teléfono es otra persona; en otro evento también se permite
      expect((await api.add(ev, body({ firstName: "Ana", lastName: "Peña", phone: "0990000002" }))).status).toBe(201);
      const other = await newEvent("Duplicados otro");
      expect((await api.add(other, body({ firstName: "Ana", lastName: "Peña", email: "ana@correo.test", phone: "0990000001" }))).status).toBe(201);
    });

    it("dos altas simultáneas de la misma persona crean una sola", async () => {
      const ev = await newEvent("Alta doble");
      const [a, b] = await Promise.all([api.add(ev, body()), api.add(ev, body())]);
      expect([a.status, b.status].sort()).toEqual([201, 409]);
      expect(await db.guest.count({ where: { eventId: ev } })).toBe(1);
    });

    it("evento inexistente 404, id inválido 400, archivado 409; inactivo sí permite", async () => {
      expect((await api.add(randomUUID(), body())).status).toBe(404);
      expect((await api.add("no-es-uuid", body())).status).toBe(400);
      const archived = await newEvent("Archivado alta", "ARCHIVED");
      const res = await api.add(archived, body());
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/archivado/);
      expect((await api.add(await newEvent("Inactivo alta", "INACTIVE"), body())).status).toBe(201);
    });

    it("el invitado agregado puede ingresar de inmediato con su código", async () => {
      const ev = await newEvent("Ingresa");
      const created = (await api.add(ev, body())).body.guest;
      const scan = await api.scan(ev, created.code);
      expect(scan.body).toMatchObject({ result: "VALID", guest: { passesRemaining: 1 } });
    });
  });

  describe("HU-07 editar", () => {
    it("consulta un invitado; 404 si no existe y 400 si el id es inválido", async () => {
      const ev = await newEvent("Consultar");
      const g = await seed(ev, { email: "x@correo.test" });
      const res = await api.get(g.id);
      expect(res.body.guest).toMatchObject({ id: g.id, eventId: ev, email: "x@correo.test", entered: false });
      expect((await api.get(randomUUID())).status).toBe(404);
      expect((await api.get("abc")).status).toBe(400);
    });

    it("edita datos y permite borrar correo y teléfono; el código nunca cambia", async () => {
      const ev = await newEvent("Editar");
      const g = await seed(ev, { email: "viejo@correo.test", phone: "0990000009" });
      const res = await api.patch(g.id, { firstName: "Beatriz", lastName: "Nueva", email: null, phone: "", code: "0000000000" });
      expect(res.status).toBe(200);
      expect(res.body.guest).toMatchObject({ firstName: "Beatriz", lastName: "Nueva", email: null, phone: null, code: g.code });
      expect((await row(g.id))!.code).toBe(g.code);
    });

    it("una edición parcial no toca los demás campos", async () => {
      const ev = await newEvent("Parcial");
      const g = await seed(ev, { email: "queda@correo.test", phone: "0990000001" });
      await api.patch(g.id, { firstName: "Solo" });
      expect(await row(g.id)).toMatchObject({ firstName: "Solo", lastName: "Ejemplo", email: "queda@correo.test", phone: "0990000001", totalPasses: 3 });
    });

    it("al guardar sin cambiar su correo ni nombre no se considera duplicado de sí mismo", async () => {
      const ev = await newEvent("Mismo");
      const g = await seed(ev, { email: "yo@correo.test" });
      const res = await api.patch(g.id, { firstName: "Ana", lastName: "Ejemplo", email: "yo@correo.test" });
      expect(res.status).toBe(200);
    });

    it("no permite convertirlo en duplicado de otro", async () => {
      const ev = await newEvent("Editar dup");
      await seed(ev, { firstName: "Uno", lastName: "Fijo", email: "uno@correo.test" });
      const g = await seed(ev, { firstName: "Dos", lastName: "Movil" });
      expect((await api.patch(g.id, { email: "uno@correo.test" })).status).toBe(409);
      expect((await api.patch(g.id, { firstName: "Uno", lastName: "Fijo" })).status).toBe(409);
      expect(await row(g.id)).toMatchObject({ firstName: "Dos", email: null });
    });

    it("subir o bajar el total de pases conserva los ya usados", async () => {
      const ev = await newEvent("Pases");
      const g = await seed(ev, { totalPasses: 5, remainingPasses: 3 }); // usó 2
      expect((await api.patch(g.id, { passes: 8 })).body.guest).toMatchObject({ totalPasses: 8, remainingPasses: 6 });
      expect((await api.patch(g.id, { passes: 4 })).body.guest).toMatchObject({ totalPasses: 4, remainingPasses: 2 });
      expect((await api.patch(g.id, { passes: 2 })).body.guest).toMatchObject({ totalPasses: 2, remainingPasses: 0 });
    });

    it("no permite un total menor que los pases usados (409, sin cambios, tampoco en otros campos)", async () => {
      const ev = await newEvent("Pases menor");
      const g = await seed(ev, { totalPasses: 5, remainingPasses: 1 }); // usó 4
      const res = await api.patch(g.id, { passes: 3, firstName: "NoDebeCambiar" });
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("Ya usó 4 pases: el total no puede ser menor que 4.");
      expect(await row(g.id)).toMatchObject({ totalPasses: 5, remainingPasses: 1, firstName: "Ana" });
    });

    it("editar pases mientras se escanea mantiene la cuenta exacta", async () => {
      const ev = await newEvent("Carrera pases");
      const g = await seed(ev, { totalPasses: 40, remainingPasses: 40 });
      const results = await Promise.all([
        ...Array.from({ length: 15 }, () => api.scan(ev, g.code!)),
        api.patch(g.id, { passes: 30 }),
        api.patch(g.id, { passes: 50 }),
        api.patch(g.id, { passes: 35 }),
      ]);
      expect(results.every((r) => r.status === 200)).toBe(true);
      const used = await db.scan.count({ where: { guestId: g.id, result: "VALID" } });
      const after = (await row(g.id))!;
      expect(used).toBe(15);
      expect(after.totalPasses - after.remainingPasses).toBe(used); // ni un pase perdido ni regalado
    });

    it("desactivar impide el ingreso y reactivar lo permite", async () => {
      const ev = await newEvent("Desactivar");
      const g = await seed(ev);
      expect((await api.patch(g.id, { active: false })).body.guest.active).toBe(false);
      expect((await api.scan(ev, g.code!)).body.result).toBe("REVOKED");
      expect((await api.patch(g.id, { active: true })).body.guest.active).toBe(true);
      expect((await api.scan(ev, g.code!)).body.result).toBe("VALID");
    });

    it("quien ya ingresó se puede editar y desactivar", async () => {
      const ev = await newEvent("Editar ingresado");
      const g = await seed(ev);
      await api.scan(ev, g.code!);
      const res = await api.patch(g.id, { firstName: "Corregido", active: false });
      expect(res.status).toBe(200);
      expect(res.body.guest).toMatchObject({ firstName: "Corregido", active: false, entered: true });
    });

    it("valida la entrada y el estado del evento", async () => {
      const ev = await newEvent("Editar errores");
      const g = await seed(ev);
      expect((await api.patch(g.id, {})).status).toBe(400);
      expect((await api.patch(g.id, { passes: 0 })).status).toBe(400);
      expect((await api.patch(g.id, { email: "x" })).status).toBe(400);
      expect((await api.patch(g.id, { active: "no" })).status).toBe(400);
      expect((await api.patch(g.id, { firstName: "" })).status).toBe(400);
      expect((await api.patch(randomUUID(), { active: false })).status).toBe(404);
      const arch = await newEvent("Editar archivado", "ARCHIVED");
      const a = await seed(arch);
      expect((await api.patch(a.id, { active: false })).status).toBe(409);
      expect((await row(a.id))!.active).toBe(true);
    });
  });

  describe("HU-07 eliminar", () => {
    it("elimina a quien nunca ingresó", async () => {
      const ev = await newEvent("Eliminar");
      const g = await seed(ev);
      expect((await api.del(g.id)).status).toBe(204);
      expect(await row(g.id)).toBeNull();
      expect((await api.del(g.id)).status).toBe(404);
    });

    it("no elimina a quien ya ingresó: solo se puede desactivar", async () => {
      const ev = await newEvent("No eliminar");
      const g = await seed(ev);
      await api.scan(ev, g.code!);
      const res = await api.del(g.id);
      expect(res.status).toBe(409);
      expect(res.body.error).toBe("Este invitado ya ingresó: no se puede eliminar. Puedes desactivarlo.");
      expect(await row(g.id)).not.toBeNull();
      expect((await api.patch(g.id, { active: false })).status).toBe(200);
      expect((await api.del(g.id)).status).toBe(409); // desactivado sigue sin poder borrarse
    });

    it("tampoco si tiene pases descontados aunque no haya escaneos registrados", async () => {
      const ev = await newEvent("Descontado");
      const g = await seed(ev, { remainingPasses: 2 });
      expect((await api.del(g.id)).status).toBe(409);
    });

    it("con intentos rechazados (sin ingreso) se elimina y el historial se conserva sin el vínculo", async () => {
      const ev = await newEvent("Con intentos");
      const other = await newEvent("Con intentos otro");
      const g = await seed(ev);
      await api.scan(other, g.code!); // QR de otro evento: no es un ingreso
      expect(await db.scan.count({ where: { guestId: g.id } })).toBe(1);
      expect((await api.del(g.id)).status).toBe(204);
      const kept = await db.scan.findFirst({ where: { codeEntered: g.code!, eventId: other } });
      expect(kept).toMatchObject({ guestId: null, result: "WRONG_EVENT" });
    });

    it("el código de un invitado eliminado deja de ser válido", async () => {
      const ev = await newEvent("Código muerto");
      const g = await seed(ev);
      await api.del(g.id);
      expect((await api.scan(ev, g.code!)).body.result).toBe("NOT_FOUND");
    });

    it("eliminar mientras se escanea: o entra y no se borra, o se borra y no entra (nunca ambos ni errores)", async () => {
      const ev = await newEvent("Carrera borrar");
      for (let i = 0; i < 15; i++) {
        const g = await seed(ev);
        const [scan, del] = await Promise.all([api.scan(ev, g.code!), api.del(g.id)]);
        expect(scan.status).toBe(200);
        if (del.status === 204) {
          expect(scan.body.result).toBe("NOT_FOUND");
          expect(await row(g.id)).toBeNull();
        } else {
          expect(del.status).toBe(409);
          expect(scan.body.result).toBe("VALID");
          expect((await row(g.id))!.remainingPasses).toBe(2);
        }
      }
    });

    it("no elimina de un evento archivado", async () => {
      const arch = await newEvent("Borrar archivado", "ARCHIVED");
      const g = await seed(arch);
      expect((await api.del(g.id)).status).toBe(409);
      expect(await row(g.id)).not.toBeNull();
    });
  });

  describe("listado, búsqueda y filtros", () => {
    let ev = "";
    beforeAll(async () => {
      ev = await newEvent("Listado");
      await seed(ev, { firstName: "Ana María", lastName: "Peña Núñez", email: "ana.pena@correo.test", phone: "0991112222", code: "00" + code10().slice(2) });
      await seed(ev, { firstName: "José", lastName: "Álvarez", totalPasses: 2, remainingPasses: 1 }); // ingresó (pases)
      const scanned = await seed(ev, { firstName: "Luis", lastName: "Castro" });
      await api.scan(ev, scanned.code!);
      await seed(ev, { firstName: "Rosa", lastName: "Inactiva", active: false });
      await seed(ev, { firstName: "Per_cent", lastName: "Sim%bolo" });
    });
    const found = async (query: string) => (await api.list(ev, query)).body.guests.map((g: { firstName: string }) => g.firstName).sort();

    it("busca sin importar tildes ni mayúsculas, por nombre o apellido en cualquier orden", async () => {
      for (const q of ["pena", "PEÑA", "nunez", "ana maria pena", "peña núñez ana", "alvarez", "JOSÉ"]) {
        const list = await found(`?q=${encodeURIComponent(q)}`);
        expect(list, q).toHaveLength(1);
      }
    });

    it("busca por correo, teléfono y parte del código", async () => {
      expect(await found("?q=ana.pena%40")).toEqual(["Ana María"]);
      expect(await found("?q=111222")).toEqual(["Ana María"]);
      const code = (await db.guest.findFirstOrThrow({ where: { eventId: ev, firstName: "Luis" } })).code!;
      expect(await found(`?q=${code}`)).toEqual(["Luis"]);
      expect(await found(`?q=${code.slice(2, 9)}`)).toContain("Luis");
    });

    it("trata % y _ como texto, no como comodines", async () => {
      expect(await found("?q=%25")).toEqual(["Per_cent"]);
      expect(await found("?q=_")).toEqual(["Per_cent"]);
    });

    it("no es vulnerable a inyección en la búsqueda", async () => {
      const res = await api.list(ev, `?q=${encodeURIComponent("'); DROP TABLE guests;--")}`);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(0);
      expect(await db.guest.count({ where: { eventId: ev } })).toBe(5);
    });

    it("filtra por ya ingresaron, no han ingresado e inactivos", async () => {
      expect(await found("?status=entered")).toEqual(["José", "Luis"]);
      expect(await found("?status=not_entered")).toEqual(["Ana María", "Per_cent", "Rosa"]);
      expect(await found("?status=inactive")).toEqual(["Rosa"]);
      expect(await found("?status=entered&q=luis")).toEqual(["Luis"]);
    });

    it("el total refleja el filtro y el resumen, todo el evento; marca quién ya ingresó", async () => {
      const res = await api.list(ev, "?status=entered&pageSize=1");
      expect(res.body.total).toBe(2);
      expect(res.body.guests).toHaveLength(1);
      expect(res.body.summary).toEqual({ total: 5, withCode: 5, withQr: 0, entered: 2, inactive: 1, unprinted: 5 });
      expect(res.body.guests[0].entered).toBe(true);
    });

    it("rechaza filtros inválidos y no mezcla eventos", async () => {
      expect((await api.list(ev, "?status=otro")).status).toBe(400);
      expect((await api.list(ev, `?q=${"a".repeat(101)}`)).status).toBe(400);
      const empty = await newEvent("Vacío");
      expect((await api.list(empty, "?q=pena")).body.total).toBe(0);
    });
  });

  describe("HU-11 exportar a Excel", () => {
    const load = async (buffer: Buffer) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      return wb;
    };

    it("descarga el listado con códigos, pases y estado; el código conserva sus ceros como texto", async () => {
      const ev = await newEvent("Exportar");
      const code = "00" + code10().slice(2);
      await seed(ev, { firstName: "Zoe", lastName: "Zapata", code, totalPasses: 4, remainingPasses: 1, qrGeneratedAt: new Date(), email: "zoe@correo.test", phone: "+593 99 000 0001" });
      await seed(ev, { firstName: "Abel", lastName: "Abad", active: false });
      const res = await api.export(ev);
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toContain("spreadsheetml.sheet");
      expect(res.headers["content-disposition"]).toMatch(/^attachment; filename="invitados_prueba-[a-z0-9]+-exportar_\d{4}-\d{2}-\d{2}\.xlsx"$/);

      const wb = await load(res.body as unknown as Buffer);
      expect(wb.worksheets.map((s) => s.name)).toEqual(["Invitados", "Evento"]);
      const sheet = wb.getWorksheet("Invitados")!;
      expect((sheet.getRow(1).values as string[]).slice(1)).toEqual([
        "Nombres", "Apellidos", "Correo", "Teléfono", "Código", "Pases asignados", "Pases usados", "Pases restantes", "Estado", "QR generado",
      ]);
      expect(sheet.rowCount).toBe(3);
      expect((sheet.getRow(2).values as unknown[]).slice(1)).toMatchObject(["Abel", "Abad", "", "", expect.any(String), 3, 0, 3, "Inactivo", "No"]);
      expect((sheet.getRow(3).values as unknown[]).slice(1)).toEqual(["Zoe", "Zapata", "zoe@correo.test", "+593 99 000 0001", code, 4, 3, 1, "Activo", "Sí"]);
      const cell = sheet.getRow(3).getCell(5);
      expect(typeof cell.value).toBe("string");
      expect(cell.numFmt).toBe("@");

      const info = wb.getWorksheet("Evento")!;
      expect(info.getRow(1).getCell(2).value).toBe(`${tag} Exportar`);
      expect(info.getRow(5).getCell(2).value).toBe(2);
      expect(info.getRow(6).getCell(2).value).toBe(7);
      expect(info.getRow(7).getCell(2).value).toBe(3);
    });

    it("ninguna celda queda como fórmula aunque el nombre lo parezca", async () => {
      const ev = await newEvent("Fórmulas");
      await seed(ev, { firstName: "=HYPERLINK(\"http://malo.test\")", lastName: "@SUM(1)" });
      const wb = await load((await api.export(ev)).body as unknown as Buffer);
      const sheet = wb.getWorksheet("Invitados")!;
      expect(sheet.getRow(2).getCell(1).value).toBe("'=HYPERLINK(\"http://malo.test\")");
      expect(sheet.getRow(2).getCell(2).value).toBe("'@SUM(1)");
      sheet.eachRow((r) => r.eachCell((c) => expect(c.formula).toBeFalsy()));
    });

    it("funciona con un evento sin invitados y con uno archivado; 404 si no existe", async () => {
      const empty = await newEvent("Export vacío");
      const wb = await load((await api.export(empty)).body as unknown as Buffer);
      expect(wb.getWorksheet("Invitados")!.rowCount).toBe(1);
      expect((await api.export(await newEvent("Export archivado", "ARCHIVED"))).status).toBe(200);
      expect((await api.export(randomUUID())).status).toBe(404);
      expect((await api.export("abc")).status).toBe(400);
    });

    it("exporta 5.000 invitados (HU-28)", async () => {
      const ev = await newEvent("Export grande");
      await db.guest.createMany({
        data: Array.from({ length: 5000 }, (_, i) => ({ eventId: ev, firstName: `N${i}`, lastName: `A${String(i).padStart(4, "0")}`, code: code10(), totalPasses: 1, remainingPasses: 1 })),
      });
      const started = Date.now();
      const res = await api.export(ev);
      expect(res.status).toBe(200);
      expect((await load(res.body as unknown as Buffer)).getWorksheet("Invitados")!.rowCount).toBe(5001);
      expect(Date.now() - started).toBeLessThan(40_000);
    }, 120_000);
  });
});
