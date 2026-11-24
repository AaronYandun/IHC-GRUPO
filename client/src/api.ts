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
  body?: unknown;
}

/** Llama a la API del servidor (misma origen; la cookie de sesión viaja sola). */
export async function api<T = void>(path: string, options: Options = {}, fetcher: typeof fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(`/api${path}`, {
      method: options.method ?? "GET",
      headers: options.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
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
