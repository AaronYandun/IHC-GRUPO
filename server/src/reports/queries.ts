import { z } from "zod";
import type { Prisma, PrismaClient, ScanResult } from "../generated/prisma/client.js";

/** Nombre de cada resultado de escaneo, para historial y reportes. */
export const RESULT_LABEL: Record<ScanResult, string> = {
  VALID: "Ingreso permitido",
  NO_PASSES: "Pases agotados",
  NOT_FOUND: "Código inexistente",
  INVALID: "QR no válido",
  WRONG_EVENT: "Otro evento",
  REVOKED: "Código revocado",
  DUPLICATE: "Ya escaneado",
};

const isoDate = z.iso.datetime({ offset: true, error: "Fecha u hora inválida" }).transform((v) => new Date(v));

export const scanFilterSchema = z.object({
  result: z.enum(["VALID", "NO_PASSES", "NOT_FOUND", "INVALID", "WRONG_EVENT", "REVOKED", "DUPLICATE"], { error: "Resultado inválido" }).optional(),
  staffId: z.uuid({ error: "Usuario inválido" }).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type ScanFilter = z.infer<typeof scanFilterSchema>;

export const scanPageSchema = scanFilterSchema.extend({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

export function scanWhere(eventId: string, f: ScanFilter): Prisma.ScanWhereInput {
  return {
    eventId,
    ...(f.result ? { result: f.result } : {}),
    ...(f.staffId ? { staffId: f.staffId } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
  };
}

const scanSelect = {
  id: true,
  createdAt: true,
  codeEntered: true,
  result: true,
  persons: true,
  guest: { select: { firstName: true, lastName: true, eventId: true } },
  staff: { select: { username: true } },
  revertedAt: true,
  revertReason: true,
  revertedBy: { select: { username: true } },
} satisfies Prisma.ScanSelect;

export async function findScans(prisma: PrismaClient, eventId: string, filter: ScanFilter, page?: { skip: number; take: number }) {
  const rows = await prisma.scan.findMany({
    where: scanWhere(eventId, filter),
    select: scanSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...page,
  });
  return rows.map(({ guest, staff, codeEntered, revertedBy, ...s }) => ({
    ...s,
    revertedBy: revertedBy?.username ?? null,
    code: codeEntered,
    // Un código de otro evento no muestra el nombre de aquel invitado
    guestName: guest && guest.eventId === eventId ? `${guest.firstName} ${guest.lastName}` : null,
    staff: staff.username,
  }));
}

/** Cifras del panel (HU-22). */
export async function eventStats(prisma: PrismaClient, eventId: string) {
  const where = { eventId };
  const [totals, guests, entered, rejected] = await Promise.all([
    prisma.guest.aggregate({ where, _sum: { totalPasses: true, remainingPasses: true } }),
    prisma.guest.count({ where }),
    prisma.guest.count({ where: { ...where, remainingPasses: { lt: prisma.guest.fields.totalPasses } } }),
    prisma.scan.count({ where: { eventId, result: { not: "VALID" } } }),
  ]);
  const passes = totals._sum.totalPasses ?? 0;
  const pending = totals._sum.remainingPasses ?? 0;
  const consumed = passes - pending;
  return {
    guests,
    guestsEntered: entered,
    passes,
    consumed,
    pending,
    /** Porcentaje de pases consumidos, con un decimal. */
    attendance: passes === 0 ? 0 : Math.round((consumed / passes) * 1000) / 10,
    rejected,
  };
}
