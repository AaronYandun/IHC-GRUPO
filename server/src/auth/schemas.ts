import { z } from "zod";
import { PASSWORD_MAX_BYTES, PASSWORD_MIN_LENGTH } from "./password.js";

/** Usuario: se guarda en minúsculas y sin espacios en los extremos. */
const usernameField = z
  .string({ error: "Ingresa el usuario" })
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, "El usuario debe tener de 3 a 32 caracteres: letras, números, punto, guion o guion bajo");

export const loginSchema = z.object({
  // En el login no se aplican las reglas de formato: solo que no estén vacíos
  username: z.string({ error: "Ingresa tu usuario y contraseña" }).trim().toLowerCase().min(1, "Ingresa tu usuario y contraseña").max(64),
  password: z.string({ error: "Ingresa tu usuario y contraseña" }).min(1, "Ingresa tu usuario y contraseña").max(200),
});

export const createStaffSchema = z.object({
  username: usernameField,
  password: z
    .string({ error: "Ingresa la contraseña" })
    .min(PASSWORD_MIN_LENGTH, `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres`)
    .refine((v) => Buffer.byteLength(v, "utf8") <= PASSWORD_MAX_BYTES, `La contraseña es demasiado larga (máximo ${PASSWORD_MAX_BYTES} bytes)`),
});

export const setActiveSchema = z.object({
  active: z.boolean({ error: "Indica si el usuario queda activo o inactivo" }),
});

export const idParamSchema = z.object({
  id: z.uuid({ error: "Identificador inválido" }),
});

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
