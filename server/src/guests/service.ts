import { generateUniqueCodes, retryOnCodeCollision } from "../codes/generate.js";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import { identityKey, normalizeText } from "./rules.js";
import type { ListGuestsQuery } from "./schemas.js";

/** Error esperado de una operación con invitados; su mensaje se muestra al usuario. */
export class GuestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const guestSelect = {
  id: true,
  eventId: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  code: true,
  totalPasses: true,
  remainingPasses: true,
  active: true,
  qrGeneratedAt: true,
  // Basta saber si tiene al menos un ingreso válido
  scans: { where: { result: "VALID", revertedAt: null }, select: { id: true }, take: 1 },
  emailLogs: { orderBy: { createdAt: "desc" }, select: { status: true, code: true, createdAt: true } },
  // Última impresión vigente y cuántas veces se ha impreso (HU-31)
  printLogs: { orderBy: { printedAt: "desc" }, select: { printedAt: true, superseded: true, user: { select: { username: true } } } },
} satisfies Prisma.GuestSelect;

type GuestRow = Prisma.GuestGetPayload<{ select: typeof guestSelect }>;

/** "Ya ingresó": tiene un escaneo válido o se le descontó algún pase. */
const hasEntered = (g: { totalPasses: number; remainingPasses: number; scans: unknown[] }) =>
  g.scans.length > 0 || g.remainingPasses < g.totalPasses;

function toDto({ scans, printLogs, emailLogs, ...g }: GuestRow) {
  const last = printLogs.find((p) => !p.superseded);
  const mail = emailLogs.find((m) => m.code === g.code); // el último envío del código actual
  return {
    ...g,
    entered: hasEntered({ ...g, scans }),
    printCount: printLogs.length,
    /** true si la credencial con el código actual todavía no se ha impreso. */
    pendingPrint: !last,
    lastPrintedAt: last?.printedAt ?? null,
    lastPrintedBy: last?.user.username ?? null,
    emailStatus: mail?.status ?? null,
    lastEmailAt: mail?.createdAt ?? null,
  };
}

export type GuestDto = ReturnType<typeof toDto>;

/** Candado por evento: no se mezclan altas, ediciones, importaciones ni generación de códigos. */
const lockEvent = (tx: Prisma.TransactionClient, eventId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${eventId}))`;

/** El mismo candado que usa el escaneo: no se borra ni cambia a alguien mientras ingresa. */
const lockGuest = (tx: Prisma.TransactionClient, guestId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${guestId}))`;

function assertEditable(status: string) {
  if (status === "ARCHIVED") throw new GuestError(409, "El evento está archivado. Restáuralo para modificar sus invitados.");
}

interface Identity {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
}

/** Misma regla de duplicados que la importación: mismo correo, o mismos nombres + apellidos + teléfono. */
async function assertNotDuplicate(tx: Prisma.TransactionClient, eventId: string, candidate: Identity, excludeId?: string) {
  const others = await tx.guest.findMany({
    where: { eventId, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { firstName: true, lastName: true, email: true, phone: true },
  });
  if (candidate.email && others.some((o) => o.email?.toLowerCase() === candidate.email)) {
    throw new GuestError(409, "Ese correo ya está registrado en este evento.");
  }
  const key = identityKey(candidate.firstName, candidate.lastName, candidate.phone);
  if (others.some((o) => identityKey(o.firstName, o.lastName, o.phone) === key)) {
    throw new GuestError(409, "Ya existe un invitado con esos nombres, apellidos y teléfono. Si es otra persona, agrégale un teléfono distinto.");
  }
}

// ---------- Consulta ----------

/** Ids de los invitados que coinciden con la búsqueda, sin distinguir tildes ni mayúsculas. */
async function searchIds(prisma: PrismaClient, eventId: string, q: string): Promise<string[]> {
  // Los comodines de LIKE se escapan: "%" o "_" se buscan literalmente
  const pattern = `%${normalizeText(q).replace(/[\\%_]/g, "\\$&")}%`;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id::text AS id FROM guests
     WHERE event_id = ${eventId}::uuid
       AND translate(
             lower(concat_ws(' ', first_name, last_name, first_name, email, phone, code)),
             'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'
           ) LIKE ${pattern}`;
  return rows.map((r) => r.id);
}

const enteredWhere = (prisma: PrismaClient): Prisma.GuestWhereInput => ({
  OR: [{ remainingPasses: { lt: prisma.guest.fields.totalPasses } }, { scans: { some: { result: "VALID", revertedAt: null } } }],
});
const unprintedWhere: Prisma.GuestWhereInput = { printLogs: { none: { superseded: false } } };

/** Condición de la búsqueda y el filtro: la comparten el listado y la impresión. */
export async function guestFilter(prisma: PrismaClient, eventId: string, query: Pick<ListGuestsQuery, "q" | "status">): Promise<Prisma.GuestWhereInput> {
  return {
    eventId,
    ...(query.q ? { id: { in: await searchIds(prisma, eventId, query.q) } } : {}),
    ...(query.status === "entered" ? enteredWhere(prisma) : {}),
    ...(query.status === "not_entered" ? { NOT: enteredWhere(prisma) } : {}),
    ...(query.status === "inactive" ? { active: false } : {}),
    ...(query.status === "unprinted" ? unprintedWhere : {}),
  };
}

export async function listGuests(prisma: PrismaClient, eventId: string, query: ListGuestsQuery) {
  const where = await guestFilter(prisma, eventId, query);
  const all: Prisma.GuestWhereInput = { eventId };

  const [guests, total, count, withCode, withQr, enteredCount, inactive, unprinted] = await Promise.all([
    prisma.guest.findMany({
      where,
      select: guestSelect,
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.guest.count({ where }),
    prisma.guest.count({ where: all }),
    prisma.guest.count({ where: { ...all, code: { not: null } } }),
    prisma.guest.count({ where: { ...all, qrGeneratedAt: { not: null } } }),
    prisma.guest.count({ where: { ...all, ...enteredWhere(prisma) } }),
    prisma.guest.count({ where: { ...all, active: false } }),
    prisma.guest.count({ where: { ...all, ...unprintedWhere } }),
  ]);

  return {
    guests: guests.map(toDto),
    page: query.page,
    pageSize: query.pageSize,
    /** Cuántos coinciden con la búsqueda y el filtro. */
    total,
    /** Totales de todo el evento. */
    summary: { total: count, withCode, withQr, entered: enteredCount, inactive, unprinted },
  };
}

export async function getGuest(prisma: PrismaClient, id: string): Promise<GuestDto> {
  const guest = await prisma.guest.findUnique({ where: { id }, select: guestSelect });
  if (!guest) throw new GuestError(404, "Invitado no encontrado");
  return toDto(guest);
}

// ---------- Alta, edición y eliminación (HU-07) ----------

export async function addGuest(
  prisma: PrismaClient,
  eventId: string,
  input: { firstName: string; lastName: string; email?: string | null; phone?: string | null; passes: number },
): Promise<GuestDto> {
  return retryOnCodeCollision(() =>
    prisma.$transaction(async (tx) => {
      await lockEvent(tx, eventId);
      const event = await tx.event.findUnique({ where: { id: eventId }, select: { status: true } });
      if (!event) throw new GuestError(404, "Evento no encontrado");
      assertEditable(event.status);

      const identity = { firstName: input.firstName, lastName: input.lastName, email: input.email ?? null, phone: input.phone ?? null };
      await assertNotDuplicate(tx, eventId, identity);

      // El código de 10 dígitos se asigna automáticamente al agregarlo
      const [code] = await generateUniqueCodes(tx, 1);
      const guest = await tx.guest.create({
        data: { ...identity, eventId, code: code!, totalPasses: input.passes, remainingPasses: input.passes },
        select: guestSelect,
      });
      return toDto(guest);
    }),
  );
}

export async function updateGuest(
  prisma: PrismaClient,
  id: string,
  changes: { firstName?: string; lastName?: string; email?: string | null; phone?: string | null; passes?: number; active?: boolean },
): Promise<GuestDto> {
  return prisma.$transaction(async (tx) => {
    const found = await tx.guest.findUnique({ where: { id }, select: { eventId: true } });
    if (!found) throw new GuestError(404, "Invitado no encontrado");
    await lockEvent(tx, found.eventId);

    const current = await tx.guest.findUnique({
      where: { id },
      select: { firstName: true, lastName: true, email: true, phone: true, event: { select: { status: true } } },
    });
    if (!current) throw new GuestError(404, "Invitado no encontrado");
    assertEditable(current.event.status);

    const { passes, ...fields } = changes;
    const changesIdentity = ["firstName", "lastName", "email", "phone"].some((k) => fields[k as keyof typeof fields] !== undefined);
    if (changesIdentity) {
      await assertNotDuplicate(
        tx,
        found.eventId,
        {
          firstName: fields.firstName ?? current.firstName,
          lastName: fields.lastName ?? current.lastName,
          email: fields.email === undefined ? current.email : fields.email,
          phone: fields.phone === undefined ? current.phone : fields.phone,
        },
        id,
      );
    }

    if (passes !== undefined) {
      // Cambiar el total conserva los pases ya usados. Una sola sentencia atómica:
      // si alguien escanea a la vez, la cuenta sigue cuadrando.
      const updated = await tx.$executeRaw`
        UPDATE guests
           SET total_passes = ${passes}::int,
               remaining_passes = remaining_passes + (${passes}::int - total_passes),
               updated_at = now()
         WHERE id = ${id}::uuid AND remaining_passes + (${passes}::int - total_passes) >= 0`;
      if (updated === 0) {
        const now = await tx.guest.findUniqueOrThrow({ where: { id }, select: { totalPasses: true, remainingPasses: true } });
        const used = now.totalPasses - now.remainingPasses;
        throw new GuestError(409, `Ya usó ${used} ${used === 1 ? "pase" : "pases"}: el total no puede ser menor que ${used}.`);
      }
    }

    // `code` nunca se modifica aquí (la reemisión de códigos es otra historia)
    const guest = await tx.guest.update({ where: { id }, data: fields, select: guestSelect });
    return toDto(guest);
  });
}

/** Elimina a un invitado que nunca ingresó. Quien ya ingresó solo se puede desactivar (HU-07). */
export async function deleteGuest(prisma: PrismaClient, id: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockGuest(tx, id); // si lo están escaneando, se espera a que termine
    const guest = await tx.guest.findUnique({
      where: { id },
      select: { ...guestSelect, event: { select: { status: true } } },
    });
    if (!guest) throw new GuestError(404, "Invitado no encontrado");
    assertEditable(guest.event.status);
    if (hasEntered(guest)) {
      throw new GuestError(409, "Este invitado ya ingresó: no se puede eliminar. Puedes desactivarlo.");
    }
    // Los intentos rechazados quedan en el historial (con el código leído), sin el vínculo
    await tx.scan.updateMany({ where: { guestId: id }, data: { guestId: null } });
    await tx.guest.delete({ where: { id } });
  });
}

// ---------- Correcciones (HU-13, HU-21) ----------

/** Invalida el código actual (deja de servir de inmediato) y emite uno nuevo. */
export async function reissueCode(prisma: PrismaClient, id: string, userId: string, reason: string): Promise<GuestDto> {
  return retryOnCodeCollision(() =>
    prisma.$transaction(async (tx) => {
      await lockGuest(tx, id); // no se reemite mientras se está escaneando
      const guest = await tx.guest.findUnique({ where: { id }, select: { code: true, event: { select: { status: true } } } });
      if (!guest) throw new GuestError(404, "Invitado no encontrado");
      assertEditable(guest.event.status);
      if (!guest.code) throw new GuestError(409, "Este invitado todavía no tiene código.");

      const [code] = await generateUniqueCodes(tx, 1);
      await tx.revokedCode.create({ data: { code: guest.code, guestId: id, revokedById: userId, reason } });
      // La credencial anterior ya no sirve: vuelve a estar pendiente de imprimir
      await tx.printLog.updateMany({ where: { guestId: id }, data: { superseded: true } });
      const updated = await tx.guest.update({ where: { id }, data: { code: code!, qrGeneratedAt: new Date() }, select: guestSelect });
      return toDto(updated);
    }),
  );
}

/** Revierte un ingreso registrado por error y devuelve los pases; queda quién, cuándo y por qué. */
export async function revertScan(prisma: PrismaClient, scanId: string, userId: string, reason: string) {
  return prisma.$transaction(async (tx) => {
    const scan = await tx.scan.findUnique({ where: { id: scanId }, select: { guestId: true, result: true, event: { select: { status: true } } } });
    if (!scan) throw new GuestError(404, "Escaneo no encontrado");
    if (scan.result !== "VALID" || !scan.guestId) throw new GuestError(409, "Solo se puede revertir un ingreso permitido.");
    if (scan.event) assertEditable(scan.event.status);
    await lockGuest(tx, scan.guestId);

    // Marca atómica: dos reversiones a la vez solo devuelven los pases una vez
    const rows = await tx.$queryRaw<{ persons: number }[]>`
      UPDATE scans SET reverted_at = (now() AT TIME ZONE 'UTC'), reverted_by_id = ${userId}::uuid, revert_reason = ${reason}
       WHERE id = ${scanId}::uuid AND reverted_at IS NULL
   RETURNING persons`;
    if (rows.length === 0) throw new GuestError(409, "Este ingreso ya fue revertido.");
    const [guest] = await tx.$queryRaw<{ remaining_passes: number; total_passes: number }[]>`
      UPDATE guests SET remaining_passes = LEAST(total_passes, remaining_passes + ${rows[0]!.persons}::int), updated_at = now()
       WHERE id = ${scan.guestId}::uuid
   RETURNING remaining_passes, total_passes`;
    return { returned: rows[0]!.persons, passesRemaining: guest!.remaining_passes, passesTotal: guest!.total_passes };
  });
}
