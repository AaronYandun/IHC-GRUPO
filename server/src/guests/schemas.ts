import { z } from "zod";
import { EMAIL_PROBLEM, isValidEmail, isValidPhone, nameProblem, passesProblem, PHONE_PROBLEM, squash } from "./rules.js";

const nameField = (label: string) =>
  z.string({ error: `Ingresa ${label}` }).transform((raw, ctx) => {
    const value = squash(raw);
    const problem = nameProblem(value);
    if (problem) ctx.addIssue({ code: "custom", message: `${label === "los nombres" ? "Nombres" : "Apellidos"}: ${problem}` });
    return value;
  });

// Opcional: null o texto vacío significa "sin dato"
const emailField = z
  .string({ error: EMAIL_PROBLEM })
  .nullable()
  .transform((raw, ctx) => {
    const value = (raw ?? "").trim();
    if (value === "") return null;
    if (!isValidEmail(value)) ctx.addIssue({ code: "custom", message: EMAIL_PROBLEM });
    return value.toLowerCase();
  });

const phoneField = z
  .string({ error: PHONE_PROBLEM })
  .nullable()
  .transform((raw, ctx) => {
    const value = squash(raw ?? "");
    if (value === "") return null;
    if (!isValidPhone(value)) ctx.addIssue({ code: "custom", message: PHONE_PROBLEM });
    return value;
  });

const passesField = z
  .number({ error: "Ingresa el número de pases" })
  .int("El número de pases debe ser un número entero")
  .superRefine((value, ctx) => {
    const problem = passesProblem(value);
    if (problem) ctx.addIssue({ code: "custom", message: `Número de pases: ${problem}` });
  });

export const createGuestSchema = z.object({
  firstName: nameField("los nombres"),
  lastName: nameField("los apellidos"),
  email: emailField.optional(),
  phone: phoneField.optional(),
  passes: passesField,
});

export const updateGuestSchema = z
  .object({
    firstName: nameField("los nombres").optional(),
    lastName: nameField("los apellidos").optional(),
    email: emailField.optional(),
    phone: phoneField.optional(),
    passes: passesField.optional(),
    active: z.boolean({ error: "Indica si el invitado queda activo o inactivo" }).optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), "No hay cambios que guardar");

export const listGuestsSchema = z.object({
  page: z.coerce.number().int().min(1, "La página debe ser 1 o mayor").default(1),
  pageSize: z.coerce.number().int().min(1).max(100, "Máximo 100 invitados por página").default(50),
  /** Busca en nombres, apellidos, correo, teléfono y código, sin importar tildes. */
  q: z.string().trim().max(100, "La búsqueda es demasiado larga").default(""),
  status: z.enum(["all", "entered", "not_entered", "inactive", "unprinted"], { error: "Filtro inválido" }).default("all"),
});

export type ListGuestsQuery = z.infer<typeof listGuestsSchema>;
