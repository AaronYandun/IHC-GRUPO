/**
 * Convierte un texto a una parte de nombre de archivo segura: minúsculas, sin tildes,
 * solo letras y números, con guiones entre palabras. Así un nombre jamás puede
 * contener "/", "..", comillas ni otros caracteres peligrosos o problemáticos.
 */
export function slugPart(text: string, maxLength = 40): string {
  const slug = text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug === "" ? "x" : slug;
}

/** Nombre del PNG de un invitado: `codigo_apellido_nombre.png` (HU-32). */
export function qrFileName(code: string, lastName: string, firstName: string): string {
  return `${code}_${slugPart(lastName)}_${slugPart(firstName)}.png`;
}

/** Nombre del ZIP de un evento: `qr_nombre-del-evento_AAAA-MM-DD.zip`. */
export function zipFileName(eventName: string, date: Date = new Date()): string {
  const day = date.toISOString().slice(0, 10);
  return `qr_${slugPart(eventName, 50)}_${day}.zip`;
}
