import bcrypt from "bcrypt";

// Costo de bcrypt: ~250 ms por hash en un equipo normal
const BCRYPT_COST = 12;

/** bcrypt solo usa los primeros 72 bytes de la contraseña; se rechazan las más largas. */
export const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_LENGTH = 8;

export function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

// Hash de relleno: si el usuario no existe se compara contra este valor para que
// la respuesta tarde igual y no se pueda deducir qué usuarios existen.
let dummyHash: Promise<string> | undefined;
export function getDummyHash(): Promise<string> {
  dummyHash ??= bcrypt.hash("relleno-no-es-una-clave-real", BCRYPT_COST);
  return dummyHash;
}
