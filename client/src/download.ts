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

/** Abre el diálogo de impresión para un PDF del servidor. */
export function printFile(url: string): void {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.onload = () => {
    try {
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
    } catch {
      window.open(url, "_blank");
    }
  };
  frame.src = url;
  document.body.appendChild(frame);
}
