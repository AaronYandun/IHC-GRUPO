import { z } from "zod";
import { MAX_PASSES } from "../import/limits.js";

/**
 * Reglas de un invitado, compartidas por la importación de Excel (HU-06) y la gestión
 * manual (HU-07), para que ambas acepten y rechacen exactamente lo mismo.
 */

export const MAX_NAME = 80;
export const EMAIL_PROBLEM = "El correo no es válido (ejemplo: nombre@dominio.com)";
export const PHONE_PROBLEM = "Teléfono no válido: solo números, espacios, + o guiones, entre 7 y 15 dígitos";

const emailSchema = z.email();

/** Quita espacios sobrantes (inicio, final y repetidos). */
export const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Para comparar: sin tildes, en minúsculas y con espacios simples. */
export const normalizeText = (s: string) => squash(s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase());

export const digitsOf = (s: string) => s.replace(/\D/g, "");

/** Clave de "mismo invitado": nombre y apellido sin tildes ni mayúsculas, más el teléfono (solo dígitos). */
export const identityKey = (first: string, last: string, phone: string | null) =>
  `${normalizeText(first)}|${normalizeText(last)}|${digitsOf(phone ?? "")}`;

/** Problema de un nombre o apellido ya sin espacios sobrantes, o null si está bien. */
export function nameProblem(value: string): string | null {
  if (value === "") return "Este dato es obligatorio";
  if (value.length > MAX_NAME) return `Máximo ${MAX_NAME} caracteres`;
  if (/[\u0000-\u001f\u007f]/.test(value)) return "Contiene caracteres no permitidos";
  return null;
}

export function isValidEmail(value: string): boolean {
  return value.length <= 254 && emailSchema.safeParse(value).success;
}

export function isValidPhone(value: string): boolean {
  const digits = digitsOf(value).length;
  return /^\+?[0-9 ()-]+$/.test(value) && digits >= 7 && digits <= 15;
}

/** Problema del número de pases, o null si está bien. */
export function passesProblem(passes: number): string | null {
  if (passes < 1) return "Debe ser mayor que 0";
  if (passes > MAX_PASSES) return `El máximo es ${MAX_PASSES} pases por invitado`;
  return null;
}
