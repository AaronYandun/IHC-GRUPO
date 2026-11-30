export type Role = "ADMIN" | "STAFF";

export interface SessionUser {
  id: string;
  username: string;
  role: Role;
}

export interface ManagedUser extends SessionUser {
  active: boolean;
  createdAt: string;
}

export type EventStatus = "ACTIVE" | "INACTIVE" | "ARCHIVED";

export interface EventItem {
  id: string;
  name: string;
  /** Fecha y hora en ISO 8601 (UTC). */
  date: string;
  venue: string;
  status: EventStatus;
  /** Cantidad de invitados importados al evento. */
  guestCount?: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Options {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** Objeto (se envía como JSON) o FormData (para subir archivos). */
  body?: unknown;
}

/** Llama a la API del servidor (misma origen; la cookie de sesión viaja sola). */
export async function api<T = void>(path: string, options: Options = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const isForm = typeof FormData !== "undefined" && options.body instanceof FormData;
  let res: Response;
  try {
    res = await fetcher(`/api${path}`, {
      method: options.method ?? "GET",
      // Con FormData el navegador pone solo el Content-Type (multipart) y su separador
      headers: options.body === undefined || isForm ? undefined : { "Content-Type": "application/json" },
      body: options.body === undefined ? undefined : isForm ? (options.body as FormData) : JSON.stringify(options.body),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.");
  }

  if (res.status === 204) return undefined as T;
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* respuesta sin cuerpo JSON */
  }
  if (!res.ok) {
    const message = (data as { error?: string } | null)?.error ?? "Ocurrió un error inesperado. Intenta de nuevo.";
    throw new ApiError(res.status, message);
  }
  return data as T;
}

export interface ImportIssue {
  row: number;
  column: string;
  message: string;
}

export interface ImportPreviewRow {
  row: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  passes: string;
  ok: boolean;
}

export interface ImportReport {
  sheetName: string;
  totalRows: number;
  validRows: number;
  invalidRows: number;
  totalPasses: number;
  emptyRows: number[];
  issues: ImportIssue[];
  issuesTruncated: boolean;
  preview: ImportPreviewRow[];
}

export interface CodeGuest {
  id: string;
  firstName: string;
  lastName: string;
  /** Código de 10 dígitos (texto); null si aún no se asignó. */
  code: string | null;
  totalPasses: number;
  remainingPasses: number;
  /** Cuándo se generó el QR; null si aún no hay QR. */
  qrGeneratedAt: string | null;
}

export interface GuestPage {
  guests: CodeGuest[];
  page: number;
  pageSize: number;
  total: number;
  summary: { total: number; withCode: number; withQr: number };
}

/** Invitado completo, como lo ve el administrador. */
export interface GuestItem extends CodeGuest {
  eventId: string;
  email: string | null;
  phone: string | null;
  active: boolean;
  /** Ya ingresó: no se puede eliminar, solo desactivar. */
  entered: boolean;
  printCount: number;
  /** La credencial con el código actual todavía no se ha impreso. */
  pendingPrint: boolean;
  lastPrintedAt: string | null;
  lastPrintedBy: string | null;
  /** Resultado del último envío por correo del código actual; null si no se ha enviado. */
  emailStatus: "SENT" | "FAILED" | null;
  lastEmailAt: string | null;
}

export interface EmailJob {
  id: string;
  status: "running" | "done";
  total: number;
  done: number;
  sent: number;
  failed: number;
  skipped: number;
}

export interface GuestList {
  guests: GuestItem[];
  page: number;
  pageSize: number;
  /** Cuántos coinciden con la búsqueda y el filtro. */
  total: number;
  /** Totales de todo el evento. */
  summary: { total: number; withCode: number; withQr: number; entered: number; inactive: number; unprinted: number };
}

export interface ZipJob {
  id: string;
  status: "running" | "done" | "failed";
  /** QR que entrarán al ZIP. */
  total: number;
  /** QR ya incluidos. */
  done: number;
  /** Invitados pedidos que no entran (sin QR generado u otro motivo). */
  skipped: number;
  fileName?: string;
  /** Bytes del ZIP, cuando está listo. */
  size?: number;
  error?: string;
}

export type ScanResultKind = "VALID" | "NO_PASSES" | "NOT_FOUND" | "INVALID" | "WRONG_EVENT" | "REVOKED" | "DUPLICATE";

export interface ScanGuestInfo {
  firstName: string;
  lastName: string;
  passesRemaining: number;
  passesTotal: number;
}

/** Respuesta del servidor al validar un código en la entrada. */
export interface ScanOutcome {
  result: ScanResultKind;
  message: string;
  guest?: ScanGuestInfo;
  /** Solo en DUPLICATE: hace cuántos segundos se registró el ingreso anterior. */
  secondsAgo?: number;
  canConfirm?: boolean;
  /** Consulta previa para grupos: todavía no se descontó nada. */
  preview?: boolean;
}

export interface EventStats {
  guests: number;
  guestsEntered: number;
  passes: number;
  consumed: number;
  pending: number;
  attendance: number;
  rejected: number;
}

export interface ScanRecord {
  id: string;
  createdAt: string;
  code: string;
  result: ScanResultKind;
  persons: number;
  guestName: string | null;
  staff: string;
  revertedAt?: string | null;
  revertedBy?: string | null;
  revertReason?: string | null;
}

export interface ScanEvent {
  id: string;
  name: string;
  date: string;
  venue: string;
}
