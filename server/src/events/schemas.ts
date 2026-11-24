import { z } from "zod";

const name = z
  .string({ error: "Ingresa el nombre del evento" })
  .trim()
  .min(3, "El nombre debe tener al menos 3 caracteres")
  .max(120, "El nombre no puede superar 120 caracteres");

const venue = z
  .string({ error: "Ingresa el lugar del evento" })
  .trim()
  .min(3, "El lugar debe tener al menos 3 caracteres")
  .max(160, "El lugar no puede superar 160 caracteres");

// Fecha y hora en ISO 8601 con zona horaria (ej. 2026-12-05T19:00:00-05:00 o ...Z)
const date = z.iso
  .datetime({ offset: true, error: "La fecha del evento no es válida" })
  .transform((v) => new Date(v))
  .refine((d) => d.getUTCFullYear() >= 2000 && d.getUTCFullYear() <= 2100, "La fecha debe estar entre los años 2000 y 2100");

export const eventStatusSchema = z.enum(["ACTIVE", "INACTIVE", "ARCHIVED"], {
  error: "Estado inválido (ACTIVE, INACTIVE o ARCHIVED)",
});

export const createEventSchema = z.object({ name, date, venue });

export const updateEventSchema = z
  .object({
    name: name.optional(),
    date: date.optional(),
    venue: venue.optional(),
    status: eventStatusSchema.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "No hay cambios que guardar");

// Sin `status`: eventos activos e inactivos. Con `status=ARCHIVED`: solo archivados.
export const listEventsQuerySchema = z.object({
  status: eventStatusSchema.optional(),
});
