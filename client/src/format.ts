const pad = (n: number) => String(n).padStart(2, "0");

/** Fecha y hora legibles en español de Ecuador, ej. "sábado, 5 de diciembre de 2026, 19:00". */
export function formatEventDate(iso: string): string {
  return new Date(iso).toLocaleString("es-EC", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** ISO (UTC) → valor para <input type="datetime-local"> en la hora local del navegador. */
export function toDateTimeInput(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Valor de <input type="datetime-local"> (hora local) → ISO con zona. Devuelve null si no es válido. */
export function fromDateTimeInput(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Tamaño de archivo legible: "850 KB", "2,4 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toLocaleString("es-EC", { maximumFractionDigits: 1 })} MB`;
}

/** Fecha y hora cortas, ej. "30/11/2026, 14:05". */
export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-EC", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}
