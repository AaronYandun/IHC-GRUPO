import { CODE_PATTERN } from "../codes/generate.js";
import type { Prisma, PrismaClient, ScanResult } from "../generated/prisma/client.js";

/** Datos del invitado que ve quien escanea (nada más: ni correo, ni teléfono). */
export interface ScanGuest {
  firstName: string;
  lastName: string;
  passesRemaining: number;
  passesTotal: number;
}

export interface ScanOutcome {
  result: ScanResult;
  /** Mensaje corto en español para mostrar tal cual. */
  message: string;
  guest?: ScanGuest;
  /** Solo en DUPLICATE: hace cuántos segundos se registró el ingreso anterior. */
  secondsAgo?: number;
  /** Solo en DUPLICATE: el Staff puede confirmar que sí quiere registrar otro ingreso. */
  canConfirm?: boolean;
  /** true: solo consulta (ingreso de grupos); todavía no se descontó nada. */
  preview?: boolean;
}

export const MESSAGES: Record<ScanResult, string> = {
  VALID: "Ingreso permitido",
  NO_PASSES: "Pases agotados",
  NOT_FOUND: "El código no existe",
  INVALID: "El QR no es un código de entrada válido",
  WRONG_EVENT: "Este código pertenece a otro evento",
  REVOKED: "Código revocado o invitado desactivado",
  DUPLICATE: "Ya escaneado",
};

export interface ScanInput {
  eventId: string;
  /** Lo que leyó la cámara o digitó el Staff, sin validar. */
  rawCode: string;
  staffId: string;
  /** El Staff confirmó que quiere registrar otro ingreso aunque acaba de escanear este código. */
  confirmDuplicate?: boolean;
  /** Ventana (en segundos) en la que un reescaneo advierte «ya escaneado». 0 la desactiva. */
  duplicateWindowSeconds: number;
  /** Cuántos pases se descuentan. Por defecto 1 por escaneo. */
  persons?: number;
  /** Solo comprueba el código para preguntar cuántas personas ingresan; no descuenta. */
  preview?: boolean;
}

const MAX_LOGGED_CODE = 64;

interface DecrementRow {
  remaining_passes: number;
  total_passes: number;
  first_name: string;
  last_name: string;
}

/**
 * Valida un código leído en la entrada y, si corresponde, descuenta un pase.
 * Todo intento queda registrado en `scans` (HU-23 lo mostrará en el historial).
 *
 * Reglas:
 * - El descuento es UNA sola sentencia SQL atómica (`UPDATE ... WHERE remaining_passes >= n
 *   RETURNING`): nunca se lee, se calcula y se escribe por separado. Aunque dos Staff
 *   escaneen a la vez, la base nunca entrega más pases de los que hay.
 * - Además, los escaneos del mismo invitado se serializan con un candado de transacción
 *   para que el segundo vea al primero y pueda advertir «ya escaneado» (HU-20).
 */
export async function scanCode(prisma: PrismaClient, input: ScanInput): Promise<ScanOutcome> {
  const persons = input.persons ?? 1;
  const code = input.rawCode.trim();

  const log = (tx: Prisma.TransactionClient | PrismaClient, result: ScanResult, guestId: string | null) =>
    tx.scan.create({
      data: {
        codeEntered: input.rawCode.slice(0, MAX_LOGGED_CODE),
        guestId,
        eventId: input.eventId,
        staffId: input.staffId,
        result,
        persons,
        createdAt: new Date(),
      },
    });

  // Un QR ajeno (una URL, texto cualquiera…) no es un código de entrada
  if (!CODE_PATTERN.test(code)) {
    await log(prisma, "INVALID", null);
    return { result: "INVALID", message: MESSAGES.INVALID };
  }

  return prisma.$transaction(async (tx) => {
    const found = await tx.guest.findUnique({ where: { code }, select: { id: true, eventId: true } });
    if (!found) {
      if (await tx.revokedCode.findUnique({ where: { code }, select: { code: true } })) {
        await log(tx, "REVOKED", null);
        return { result: "REVOKED", message: "Este código fue revocado. Pide el código nuevo." };
      }
      await log(tx, "NOT_FOUND", null);
      return { result: "NOT_FOUND", message: MESSAGES.NOT_FOUND };
    }
    // Un escaneo a la vez por invitado (se libera solo al terminar la transacción).
    // El administrador usa el mismo candado al eliminar a un invitado.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${found.id}))`;

    const guest = await tx.guest.findUnique({
      where: { id: found.id },
      select: { id: true, firstName: true, lastName: true, active: true, remainingPasses: true, totalPasses: true },
    });
    if (!guest) {
      // Lo eliminaron mientras se leía su código
      await log(tx, "NOT_FOUND", null);
      return { result: "NOT_FOUND", message: MESSAGES.NOT_FOUND };
    }
    // No se revela nada del otro evento: ni su nombre ni el del invitado
    if (found.eventId !== input.eventId) {
      await log(tx, "WRONG_EVENT", guest.id);
      return { result: "WRONG_EVENT", message: MESSAGES.WRONG_EVENT };
    }
    const info = (remaining: number): ScanGuest => ({
      firstName: guest.firstName,
      lastName: guest.lastName,
      passesRemaining: remaining,
      passesTotal: guest.totalPasses,
    });

    const refuse = async (result: ScanResult, remaining: number): Promise<ScanOutcome> => {
      await log(tx, result, guest.id);
      // Si quedan pases pero menos de los pedidos, se dice cuántos
      const message =
        result === "NO_PASSES" && remaining > 0 ? `Solo ${remaining === 1 ? "queda 1 pase" : `quedan ${remaining} pases`}` : MESSAGES[result];
      return { result, message, guest: info(remaining) };
    };

    if (!guest.active) return refuse("REVOKED", guest.remainingPasses);
    if (guest.remainingPasses < persons) return refuse("NO_PASSES", guest.remainingPasses);

    if (input.preview) {
      const since = new Date(Date.now() - input.duplicateWindowSeconds * 1000);
      const recent =
        input.duplicateWindowSeconds > 0
          ? await tx.scan.findFirst({ where: { guestId: guest.id, result: "VALID", revertedAt: null, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } })
          : null;
      return {
        result: "VALID",
        preview: true,
        message: "¿Cuántas personas ingresan?",
        guest: info(guest.remainingPasses),
        ...(recent ? { secondsAgo: Math.max(0, Math.round((Date.now() - recent.createdAt.getTime()) / 1000)) } : {}),
      };
    }

    // ¿Se acaba de registrar este mismo código? Se avisa ANTES de descontar
    if (!input.confirmDuplicate && input.duplicateWindowSeconds > 0) {
      const since = new Date(Date.now() - input.duplicateWindowSeconds * 1000);
      const recent = await tx.scan.findFirst({
        where: { guestId: guest.id, result: "VALID", revertedAt: null, createdAt: { gte: since } },
        orderBy: { createdAt: "desc" },
        select: { createdAt: true },
      });
      if (recent) {
        await log(tx, "DUPLICATE", guest.id);
        const secondsAgo = Math.max(0, Math.round((Date.now() - recent.createdAt.getTime()) / 1000));
        return {
          result: "DUPLICATE",
          message: MESSAGES.DUPLICATE,
          guest: info(guest.remainingPasses),
          secondsAgo,
          canConfirm: true,
        };
      }
    }

    // El descuento: una sola operación atómica en la base de datos
    const rows = await tx.$queryRaw<DecrementRow[]>`
      UPDATE guests
         SET remaining_passes = remaining_passes - ${persons}::int, updated_at = now()
       WHERE id = ${guest.id}::uuid AND active = true AND remaining_passes >= ${persons}::int
   RETURNING remaining_passes, total_passes, first_name, last_name`;

    if (rows.length === 0) {
      // Otro proceso (por ejemplo, el administrador) cambió al invitado justo ahora
      const now = await tx.guest.findUniqueOrThrow({ where: { id: guest.id }, select: { active: true, remainingPasses: true } });
      return refuse(now.active ? "NO_PASSES" : "REVOKED", now.remainingPasses);
    }

    await log(tx, "VALID", guest.id);
    const row = rows[0]!;
    return {
      result: "VALID",
      message: MESSAGES.VALID,
      guest: { firstName: row.first_name, lastName: row.last_name, passesRemaining: row.remaining_passes, passesTotal: row.total_passes },
    };
  });
}
