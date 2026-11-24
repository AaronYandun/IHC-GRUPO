// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventItem } from "./api";
import { asAdmin, HEALTH_OK, mockServer, renderApp, staff, type Routes } from "./test-utils";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const gala: EventItem = { id: "e1", name: "Gala Aniversario", date: "2026-12-05T19:00:00.000Z", venue: "Salón Imbabura", status: "ACTIVE" };
const taller: EventItem = { id: "e2", name: "Taller de Verano", date: "2026-07-01T15:00:00.000Z", venue: "Aula 3", status: "INACTIVE" };
const viejo: EventItem = { id: "e3", name: "Feria 2025", date: "2025-03-01T15:00:00.000Z", venue: "Coliseo", status: "ARCHIVED" };

const listRoutes = (events: EventItem[] = [gala, taller]): Routes => ({
  ...HEALTH_OK,
  ...asAdmin,
  "GET /api/events": () => ({ status: 200, json: { events } }),
});

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("lista de eventos", () => {
  it("el administrador entra directo a la lista y ve navegación, datos y estado con texto e icono", async () => {
    mockServer(listRoutes());
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Eventos", level: 1 })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Secciones" })).toBeTruthy();

    const card = (await screen.findByText("Gala Aniversario")).closest("li")!;
    expect(within(card).getByText("Salón Imbabura")).toBeTruthy();
    expect(within(card).getByText(/2026/)).toBeTruthy();
    expect(within(card).getByText("✔ Activo")).toBeTruthy();
    const other = screen.getByText("Taller de Verano").closest("li")!;
    expect(within(other).getByText("⏸ Inactivo")).toBeTruthy();
  });

  it("una ruta desconocida lleva a la lista de eventos", async () => {
    mockServer(listRoutes());
    renderApp("/pagina-que-no-existe");
    expect(await screen.findByRole("heading", { name: "Eventos", level: 1 })).toBeTruthy();
  });

  it("sin eventos muestra una guía en español", async () => {
    mockServer(listRoutes([]));
    renderApp("/eventos");
    expect(await screen.findByText(/Todavía no hay eventos/)).toBeTruthy();
  });

  it("cada estado ofrece solo las acciones que le corresponden", async () => {
    mockServer(listRoutes());
    renderApp("/eventos");
    await screen.findByText("Gala Aniversario");
    // Activo: editar, desactivar y archivar
    expect(screen.getByRole("link", { name: "Editar Gala Aniversario" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Desactivar Gala Aniversario" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Archivar Gala Aniversario" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Activar Gala Aniversario" })).toBeNull();
    // Inactivo: puede activarse
    expect(screen.getByRole("button", { name: "Activar Taller de Verano" })).toBeTruthy();
  });

  it("los archivados se ven en su propio filtro, sin editar y con opción de restaurar", async () => {
    const calls = mockServer({
      ...listRoutes(),
      "GET /api/events?status=ARCHIVED": () => ({ status: 200, json: { events: [viejo] } }),
    });
    renderApp("/eventos");
    await screen.findByText("Gala Aniversario");
    fireEvent.click(screen.getByRole("button", { name: "Archivados" }));
    const card = (await screen.findByText("Feria 2025")).closest("li")!;
    expect(calls.some((c) => c.key === "GET /api/events?status=ARCHIVED")).toBe(true);
    expect(within(card).getByText("▣ Archivado")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Editar Feria/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Restaurar Feria 2025" })).toBeTruthy();
    expect(screen.queryByText("Gala Aniversario")).toBeNull();
  });

  it("desactivar envía el cambio de estado y confirma con texto e icono", async () => {
    const calls = mockServer({
      ...listRoutes(),
      "PATCH /api/events/e1": () => ({ status: 200, json: { event: { ...gala, status: "INACTIVE" } } }),
    });
    renderApp("/eventos");
    fireEvent.click(await screen.findByRole("button", { name: "Desactivar Gala Aniversario" }));
    const ok = await screen.findByText(/Evento desactivado: "Gala Aniversario"/);
    expect(ok.textContent).toContain("✔");
    expect(calls.find((c) => c.key === "PATCH /api/events/e1")?.body).toEqual({ status: "INACTIVE" });
  });

  it("archivar envía ARCHIVED", async () => {
    const calls = mockServer({
      ...listRoutes(),
      "PATCH /api/events/e1": () => ({ status: 200, json: { event: { ...gala, status: "ARCHIVED" } } }),
    });
    renderApp("/eventos");
    fireEvent.click(await screen.findByRole("button", { name: "Archivar Gala Aniversario" }));
    await screen.findByText(/Evento archivado/);
    expect(calls.find((c) => c.key === "PATCH /api/events/e1")?.body).toEqual({ status: "ARCHIVED" });
  });

  it("muestra el error del servidor si no se pudo cambiar el estado", async () => {
    mockServer({
      ...listRoutes(),
      "PATCH /api/events/e1": () => ({ status: 404, json: { error: "Evento no encontrado" } }),
    });
    renderApp("/eventos");
    fireEvent.click(await screen.findByRole("button", { name: "Desactivar Gala Aniversario" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Evento no encontrado");
    expect(alert.textContent).toContain("✖");
  });

  it("si la sesión expiró vuelve al ingreso con un aviso", async () => {
    mockServer({ ...HEALTH_OK, ...asAdmin, "GET /api/events": () => ({ status: 401, json: { error: "Sesión inválida" } }) });
    renderApp("/eventos");
    expect(await screen.findByText(/Tu sesión expiró/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ingresar" })).toBeTruthy();
  });

  it("el Staff no ve eventos aunque escriba la dirección: solo la pantalla de verificación", async () => {
    const calls = mockServer({
      ...HEALTH_OK,
      "GET /api/auth/me": () => ({ status: 200, json: { user: staff } }),
    });
    renderApp("/eventos");
    expect(await screen.findByRole("heading", { name: "Verificación de ingreso" })).toBeTruthy();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(calls.some((c) => c.key.includes("/api/events"))).toBe(false);
  });
});

describe("crear evento", () => {
  const createRoutes = (over: Routes = {}): Routes => ({
    ...listRoutes(),
    "POST /api/events": () => ({ status: 201, json: { event: gala } }),
    ...over,
  });

  it("desde «Nuevo evento» crea el evento, vuelve a la lista y avisa", async () => {
    const calls = mockServer(createRoutes());
    renderApp("/eventos");
    fireEvent.click(await screen.findByRole("link", { name: "Nuevo evento" }));
    expect(await screen.findByRole("heading", { name: "Nuevo evento" })).toBeTruthy();

    type("Nombre del evento", "Concierto de Cierre");
    type("Fecha y hora", "2026-12-05T19:00");
    type("Lugar", "Teatro Municipal");
    fireEvent.click(screen.getByRole("button", { name: "Crear evento" }));

    const ok = await screen.findByText("Evento creado.");
    expect(ok.textContent).toContain("✔");
    expect(screen.getByRole("heading", { name: "Eventos", level: 1 })).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/events")?.body).toEqual({
      name: "Concierto de Cierre",
      date: new Date("2026-12-05T19:00").toISOString(),
      venue: "Teatro Municipal",
    });
  });

  it("pide la fecha antes de enviar y no llama al servidor", async () => {
    const calls = mockServer(createRoutes());
    renderApp("/eventos/nuevo");
    await screen.findByRole("heading", { name: "Nuevo evento" });
    type("Nombre del evento", "Concierto");
    type("Lugar", "Teatro");
    fireEvent.click(await screen.findByRole("button", { name: "Crear evento" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Ingresa la fecha y hora del evento");
    expect(calls.some((c) => c.key === "POST /api/events")).toBe(false);
  });

  it("muestra el error de validación del servidor y conserva lo escrito", async () => {
    mockServer(
      createRoutes({
        "POST /api/events": () => ({ status: 400, json: { error: "El nombre debe tener al menos 3 caracteres" } }),
      }),
    );
    renderApp("/eventos/nuevo");
    await screen.findByRole("heading", { name: "Nuevo evento" });
    type("Nombre del evento", "ab");
    type("Fecha y hora", "2026-12-05T19:00");
    type("Lugar", "Teatro");
    fireEvent.click(await screen.findByRole("button", { name: "Crear evento" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("al menos 3 caracteres");
    expect((screen.getByLabelText("Nombre del evento") as HTMLInputElement).value).toBe("ab");
  });

  it("Cancelar vuelve a la lista sin guardar", async () => {
    const calls = mockServer(createRoutes());
    renderApp("/eventos/nuevo");
    fireEvent.click(await screen.findByRole("link", { name: "Cancelar" }));
    expect(await screen.findByRole("heading", { name: "Eventos", level: 1 })).toBeTruthy();
    expect(calls.some((c) => c.key === "POST /api/events")).toBe(false);
  });
});

describe("editar evento", () => {
  it("carga los datos del evento, guarda los cambios y avisa", async () => {
    const calls = mockServer({
      ...listRoutes(),
      "GET /api/events/e1": () => ({ status: 200, json: { event: gala } }),
      "PATCH /api/events/e1": () => ({ status: 200, json: { event: gala } }),
    });
    renderApp("/eventos/e1/editar");
    expect(await screen.findByRole("heading", { name: "Editar evento" })).toBeTruthy();
    await screen.findByDisplayValue("Gala Aniversario");
    expect((screen.getByLabelText("Lugar") as HTMLInputElement).value).toBe("Salón Imbabura");

    type("Lugar", "Salón Cotopaxi");
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));

    expect(await screen.findByText("Evento actualizado.")).toBeTruthy();
    const body = calls.find((c) => c.key === "PATCH /api/events/e1")?.body as { name: string; venue: string; date: string };
    expect(body).toMatchObject({ name: "Gala Aniversario", venue: "Salón Cotopaxi" });
    expect(new Date(body.date).toISOString()).toBe(gala.date);
  });

  it("un evento archivado no se edita: avisa que hay que restaurarlo", async () => {
    mockServer({ ...listRoutes(), "GET /api/events/e3": () => ({ status: 200, json: { event: viejo } }) });
    renderApp("/eventos/e3/editar");
    expect(await screen.findByText(/Este evento está archivado/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Guardar cambios" })).toBeNull();
  });

  it("si el evento no existe muestra el error y un enlace para volver", async () => {
    mockServer({ ...listRoutes(), "GET /api/events/nada": () => ({ status: 404, json: { error: "Evento no encontrado" } }) });
    renderApp("/eventos/nada/editar");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Evento no encontrado");
    expect(screen.getByRole("link", { name: "Volver a eventos" })).toBeTruthy();
  });
});
