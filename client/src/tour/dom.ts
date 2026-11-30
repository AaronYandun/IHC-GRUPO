// Utilidades del tutorial para leer y rellenar la pantalla como lo haría una persona.

/** Primer elemento que exista, probando los selectores en orden. */
export function find(selectors: string | string[]): HTMLElement | null {
  for (const selector of Array.isArray(selectors) ? selectors : [selectors]) {
    const el = document.querySelector<HTMLElement>(selector);
    if (el) return el;
  }
  return null;
}

export const exists = (selector: string) => document.querySelector(selector) !== null;

/** true si algún elemento del selector contiene ese texto. */
export function hasText(selector: string, part: string): boolean {
  return [...document.querySelectorAll(selector)].some((el) => el.textContent?.includes(part));
}

/**
 * Escribe en un campo o lista como si fuera el usuario. Se usa el «setter» nativo y se
 * disparan los eventos para que React se entere del cambio.
 */
export function setValue(selector: string, value: string): boolean {
  const el = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
  if (!el) return false;
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

/** Marca o desmarca una casilla (solo hace clic si hace falta). */
export function setChecked(selector: string, checked: boolean): boolean {
  const el = document.querySelector<HTMLInputElement>(selector);
  if (!el) return false;
  if (el.checked !== checked) el.click();
  return true;
}

/** Coloca un archivo generado en memoria dentro de un selector de archivos. */
export function setFile(selector: string, name: string, content: string): boolean {
  const el = document.querySelector<HTMLInputElement>(selector);
  if (!el || typeof DataTransfer === "undefined") return false;
  const transfer = new DataTransfer();
  transfer.items.add(new File([content], name, { type: "text/csv" }));
  el.files = transfer.files;
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}
