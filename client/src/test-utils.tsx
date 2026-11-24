import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { App } from "./App";

export type Handler = (body: unknown) => { status: number; json?: unknown };
export type Routes = Record<string, Handler>; // clave: "MÉTODO /ruta"

/** Reemplaza fetch por un servidor falso; las rutas no definidas responden 404. */
export function mockServer(routes: Routes) {
  const calls: { key: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      // JSON se interpreta; un FormData (subida de archivos) se entrega tal cual
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
      calls.push({ key, body });
      const handler = routes[key] ?? (() => ({ status: 404, json: { error: "Recurso no encontrado" } }));
      const { status, json } = handler(body);
      return { ok: status < 400, status, json: async () => json } as Response;
    }),
  );
  return calls;
}

export const HEALTH_OK: Routes = { "GET /api/health": () => ({ status: 200, json: { status: "ok", database: "up" } }) };
export const NO_SESSION: Routes = { "GET /api/auth/me": () => ({ status: 401, json: { error: "Tu sesión no es válida o expiró." } }) };

export const admin = { id: "1", username: "admin", role: "ADMIN" };
export const staff = { id: "2", username: "staff1", role: "STAFF" };
export const asAdmin: Routes = { "GET /api/auth/me": () => ({ status: 200, json: { user: admin } }) };

/** Dibuja la app como si el navegador estuviera en `path`. */
export function renderApp(path = "/") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}
