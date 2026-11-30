// Historias de usuario que recorre el tutorial (ver docs/historias-usuario.md y historias-nuevas.md).

/** demo: se hace en vivo · partial: se cumple con una limitación · explain: se explica. */
export type Coverage = "demo" | "partial" | "explain";

export const COVERAGE_LABEL: Record<Coverage, string> = {
  demo: "✔ En vivo",
  partial: "! Parcial",
  explain: "i Explicada",
};

export interface Story {
  id: number;
  title: string;
  coverage: Coverage;
  /** Lo que se debe decir con honestidad sobre esta historia. */
  note?: string;
}

export const STORIES: Story[] = [
  { id: 1, title: "Inicio de sesión", coverage: "demo" },
  { id: 2, title: "Roles: Administrador y Staff", coverage: "demo", note: "No incluye cambiar ni recuperar contraseñas." },
  { id: 3, title: "Crear evento", coverage: "demo" },
  { id: 4, title: "Descargar plantilla de Excel", coverage: "demo" },
  { id: 5, title: "Cargar listado", coverage: "demo" },
  { id: 6, title: "Validación de datos", coverage: "demo" },
  { id: 7, title: "Gestión manual de invitados", coverage: "demo" },
  { id: 8, title: "Código único de 10 dígitos", coverage: "demo", note: "El sistema genera siempre el código; no toma códigos desde el Excel." },
  { id: 9, title: "Generación de QR", coverage: "demo" },
  { id: 10, title: "Descarga de QR (PNG, ZIP y PDF)", coverage: "demo" },
  { id: 11, title: "Exportar listado con códigos", coverage: "demo" },
  { id: 12, title: "Envío por correo", coverage: "partial", note: "Necesita un servidor de correo configurado; falta probarlo con uno real." },
  { id: 13, title: "Revocar o reemitir código", coverage: "demo" },
  { id: 14, title: "Selección de evento", coverage: "demo" },
  { id: 15, title: "Escaneo con la cámara", coverage: "demo", note: "Requiere un dispositivo con cámara y permiso del navegador." },
  { id: 16, title: "Ingreso manual del código", coverage: "demo" },
  { id: 17, title: "Resultado de la validación", coverage: "demo" },
  { id: 18, title: "Descuento de pases", coverage: "demo" },
  { id: 19, title: "Ingreso de varias personas", coverage: "demo" },
  { id: 20, title: "Prevención de doble consumo", coverage: "demo" },
  { id: 21, title: "Reversión de ingreso", coverage: "demo" },
  { id: 22, title: "Panel en tiempo real", coverage: "demo" },
  { id: 23, title: "Historial de escaneos", coverage: "demo" },
  { id: 24, title: "Reporte final en Excel o PDF", coverage: "demo" },
  { id: 25, title: "Diseño para celular y computadora", coverage: "explain" },
  { id: 26, title: "Seguridad de códigos y datos", coverage: "explain" },
  { id: 27, title: "Conexión inestable", coverage: "partial", note: "Avisa cuando no hay red; no guarda escaneos para enviarlos después." },
  { id: 28, title: "Listas grandes", coverage: "explain" },
  { id: 29, title: "Protección de datos personales", coverage: "demo" },
  { id: 30, title: "Impresión de reportes", coverage: "demo", note: "La impresión en papel depende de la impresora." },
  { id: 31, title: "Impresión de credenciales", coverage: "demo", note: "La impresión en papel depende de la impresora." },
  { id: 32, title: "Descarga en PNG", coverage: "demo" },
];

export const huLabel = (id: number) => `HU-${String(id).padStart(2, "0")}`;
