// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { fetchApiState } from "./ConnectionStatus";

type Handler = (body: unknown) => { status: number; json?: unknown };
type Routes = Record<string, Handler>; // clave: "MÉTODO /ruta"

/** Reemplaza fetch por un servidor falso; las rutas no definidas responden 404. */
function mockServer(routes: Routes) {
  const calls: { key: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url}`;
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ key, body });
      const handler = routes[key] ?? (() => ({ status: 404, json: { error: "Recurso no encontrado" } }));
      const { status, json } = handler(body);
      return { ok: status < 400, status, json: async () => json } as Response;
    }),
  );
  return calls;
}

const HEALTH_OK: Routes = { "GET /api/health": () => ({ status: 200, json: { status: "ok", database: "up" } }) };
const NO_SESSION: Routes = { "GET /api/auth/me": () => ({ status: 401, json: { error: "Tu sesión no es válida o expiró." } }) };
const admin = { id: "1", username: "admin", role: "ADMIN" };
const staff = { id: "2", username: "staff1", role: "STAFF" };
const userList = [
  { ...admin, active: true, createdAt: "2026-01-01" },
  { ...staff, active: true, createdAt: "2026-01-02" },
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe("fetchApiState", () => {
  it("devuelve ok cuando la API y la base responden", async () => {
    const fetcher = (async () => ({ ok: true, json: async () => ({ status: "ok", database: "up" }) })) as unknown as typeof fetch;
    expect(await fetchApiState(fetcher)).toBe("ok");
  });

  it("devuelve degraded cuando la base no está disponible", async () => {
    const fetcher = (async () => ({ ok: false, json: async () => ({ status: "degraded", database: "down" }) })) as unknown as typeof fetch;
    expect(await fetchApiState(fetcher)).toBe("degraded");
  });

  it("devuelve down cuando no hay conexión", async () => {
    const fetcher = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await fetchApiState(fetcher)).toBe("down");
  });
});

describe("inicio de sesión", () => {
  it("sin sesión muestra el formulario y el estado del servidor con texto e icono", async () => {
    mockServer({ ...HEALTH_OK, ...NO_SESSION });
    render(<App />);
    expect(await screen.findByRole("button", { name: "Ingresar" })).toBeTruthy();
    expect(screen.getByLabelText("Usuario")).toBeTruthy();
    expect(screen.getByLabelText("Contraseña")).toBeTruthy();
    expect(await screen.findByText("Servidor y base de datos funcionando")).toBeTruthy();
    expect(screen.getByRole("status", { name: "" }).textContent).toBeTruthy();
  });

  it("muestra el mismo error genérico con icono y no revela qué campo falló", async () => {
    mockServer({
      ...HEALTH_OK,
      ...NO_SESSION,
      "POST /api/auth/login": () => ({ status: 401, json: { error: "Usuario o contraseña incorrectos" } }),
    });
    render(<App />);
    await screen.findByRole("button", { name: "Ingresar" });
    type("Usuario", "alguien");
    type("Contraseña", "mala");
    fireEvent.click(screen.getByRole("button", { name: "Ingresar" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Usuario o contraseña incorrectos");
    expect(alert.textContent).toContain("✖");
    // La contraseña escrita se limpia tras el fallo
    expect((screen.getByLabelText("Contraseña") as HTMLInputElement).value).toBe("");
  });

  it("la contraseña está oculta por defecto y se puede mostrar", async () => {
    mockServer({ ...HEALTH_OK, ...NO_SESSION });
    render(<App />);
    await screen.findByRole("button", { name: "Ingresar" });
    const input = screen.getByLabelText("Contraseña") as HTMLInputElement;
    expect(input.type).toBe("password");
    fireEvent.click(screen.getByLabelText("Mostrar contraseña"));
    expect(input.type).toBe("text");
  });

  it("envía usuario y contraseña al servidor y entra al panel del administrador", async () => {
    const calls = mockServer({
      ...HEALTH_OK,
      ...NO_SESSION,
      "POST /api/auth/login": () => ({ status: 200, json: { user: admin } }),
      "GET /api/users": () => ({ status: 200, json: { users: userList } }),
    });
    render(<App />);
    await screen.findByRole("button", { name: "Ingresar" });
    type("Usuario", "admin");
    type("Contraseña", "clave-1234");
    fireEvent.click(screen.getByRole("button", { name: "Ingresar" }));

    expect(await screen.findByRole("heading", { name: "Panel del administrador" })).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/auth/login")?.body).toEqual({ username: "admin", password: "clave-1234" });
  });
});

describe("roles", () => {
  it("el administrador ve la gestión de usuarios", async () => {
    mockServer({
      ...HEALTH_OK,
      "GET /api/auth/me": () => ({ status: 200, json: { user: admin } }),
      "GET /api/users": () => ({ status: 200, json: { users: userList } }),
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Crear usuario Staff" })).toBeTruthy();
    expect(await screen.findByText("staff1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Desactivar a staff1" })).toBeTruthy();
  });

  it("el Staff solo ve la pantalla de verificación y nunca pide la lista de usuarios", async () => {
    const calls = mockServer({
      ...HEALTH_OK,
      "GET /api/auth/me": () => ({ status: 200, json: { user: staff } }),
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Verificación de ingreso" })).toBeTruthy();
    expect(screen.queryByText("Crear usuario Staff")).toBeNull();
    expect(screen.queryByText("Panel del administrador")).toBeNull();
    expect(calls.some((c) => c.key.includes("/api/users"))).toBe(false);
  });
});

describe("sesión", () => {
  it("cerrar sesión vuelve al formulario de ingreso", async () => {
    const calls = mockServer({
      ...HEALTH_OK,
      "GET /api/auth/me": () => ({ status: 200, json: { user: staff } }),
      "POST /api/auth/logout": () => ({ status: 204 }),
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Verificación de ingreso" });
    fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByRole("button", { name: "Ingresar" })).toBeTruthy();
    expect(calls.some((c) => c.key === "POST /api/auth/logout")).toBe(true);
  });

  it("si la sesión expira mientras se usa, vuelve al ingreso con un aviso", async () => {
    mockServer({
      ...HEALTH_OK,
      "GET /api/auth/me": () => ({ status: 200, json: { user: admin } }),
      "GET /api/users": () => ({ status: 401, json: { error: "Tu sesión no es válida o expiró." } }),
    });
    render(<App />);
    expect(await screen.findByText(/Tu sesión expiró/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ingresar" })).toBeTruthy();
  });

  it("si no hay conexión al ingresar, avisa en español", async () => {
    mockServer({ ...NO_SESSION }); // sin ruta de login ni de salud: fetch responde 404
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/auth/me") return { ok: false, status: 401, json: async () => ({}) } as Response;
        throw new TypeError("Failed to fetch");
      }),
    );
    render(<App />);
    await screen.findByRole("button", { name: "Ingresar" });
    type("Usuario", "admin");
    type("Contraseña", "algo");
    fireEvent.click(screen.getByRole("button", { name: "Ingresar" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No hay conexión con el servidor");
  });
});

describe("crear usuario Staff", () => {
  const baseRoutes: Routes = {
    ...HEALTH_OK,
    "GET /api/auth/me": () => ({ status: 200, json: { user: admin } }),
    "GET /api/users": () => ({ status: 200, json: { users: userList } }),
  };

  it("crea el usuario, confirma con texto e icono y limpia el formulario", async () => {
    const calls = mockServer({
      ...baseRoutes,
      "POST /api/users": () => ({ status: 201, json: { user: { id: "3", username: "nuevo", role: "STAFF", active: true } } }),
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Crear usuario Staff" });
    type("Usuario", "nuevo");
    type("Contraseña", "clave-larga-1");
    fireEvent.click(screen.getByRole("button", { name: "Crear usuario" }));

    const ok = await screen.findByText(/Se creó el usuario Staff "nuevo"/);
    expect(ok.textContent).toContain("✔");
    expect(calls.find((c) => c.key === "POST /api/users")?.body).toEqual({ username: "nuevo", password: "clave-larga-1" });
    expect((screen.getByLabelText("Usuario") as HTMLInputElement).value).toBe("");
  });

  it("muestra el error del servidor cuando el usuario ya existe", async () => {
    mockServer({
      ...baseRoutes,
      "POST /api/users": () => ({ status: 409, json: { error: "Ese nombre de usuario ya existe" } }),
    });
    render(<App />);
    await screen.findByRole("heading", { name: "Crear usuario Staff" });
    type("Usuario", "staff1");
    type("Contraseña", "clave-larga-1");
    fireEvent.click(screen.getByRole("button", { name: "Crear usuario" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Ese nombre de usuario ya existe");
  });

  it("desactiva a un Staff y recarga la lista", async () => {
    let active = true;
    const calls = mockServer({
      ...baseRoutes,
      "GET /api/users": () => ({
        status: 200,
        json: { users: [userList[0], { ...userList[1], active }] },
      }),
      "PATCH /api/users/2": (body) => {
        active = (body as { active: boolean }).active;
        return { status: 200, json: { user: { ...staff, active } } };
      },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Desactivar a staff1" }));
    expect(await screen.findByRole("button", { name: "Activar a staff1" })).toBeTruthy();
    expect(calls.find((c) => c.key === "PATCH /api/users/2")?.body).toEqual({ active: false });
    const row = screen.getByText("staff1").closest("li")!;
    await waitFor(() => expect(within(row).getByText(/Inactivo/).textContent).toContain("✖"));
  });

  it("el administrador no tiene botón para desactivarse a sí mismo", async () => {
    mockServer(baseRoutes);
    render(<App />);
    await screen.findByText("staff1");
    expect(screen.queryByRole("button", { name: /a admin$/ })).toBeNull();
  });
});
