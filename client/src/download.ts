/** Cada cuánto se consulta el avance de un ZIP en segundo plano. */
export const POLL_MS = 600;

/** Inicia la descarga de un archivo del servidor sin salir de la pantalla. */
export function triggerDownload(url: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
