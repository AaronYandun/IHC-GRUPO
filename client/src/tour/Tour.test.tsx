import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asAdmin, HEALTH_OK, mockServer, NO_SESSION, renderApp, staff } from "../test-utils";
import { collect, SEEN_KEY, STATE_KEY } from "./Tour";
import { SAMPLE_CSV, STEPS, stepForStory } from "./steps";
import { STORIES } from "./stories";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

const tutorial = () => screen.getByRole("region", { name: "Tutorial" });
const stored = () => JSON.parse(localStorage.getItem(STATE_KEY) ?? "{}");
const press = (name: string | RegExp, scope: HTMLElement = document.body) => fireEvent.click(within(scope).getByRole("button", { name }));

const EVENT_ID = "11111111-2222-3333-4444-555555555555";

/** Abre el tutorial y salta a una historia desde el índice. */
async function openAt(story: number) {
  fireEvent.click(await screen.findByRole("button", { name: "Empezar tutorial" }));
  press("Índice", tutorial());
  press(new RegExp(`HU-${String(story).padStart(2, "0")}`), screen.getByRole("dialog", { name: "Historias de usuario" }));
}

describe("contenido del tutorial", () => {
  it("cubre las 32 historias de usuario", () => {
    expect(STORIES.map((s) => s.id)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
    for (const story of STORIES) expect(stepForStory(story.id), `HU-${story.id}`).toBeGreaterThanOrEqual(0);
  });

  it("no repite identificadores de paso", () => {
    expect(new Set(STEPS.map((s) => s.id)).size).toBe(STEPS.length);
  });

  it("declara los clics y apariciones que cada paso espera", () => {
    for (const step of STEPS) {
      const source = String(step.done);
      if (source.includes(".clicked(")) expect(step.clicks?.length, step.id).toBeGreaterThan(0);
      if (source.includes(".seen(")) expect(step.watch?.length, step.id).toBeGreaterThan(0);
    }
  });

  it("la lista de ejemplo usa solo datos ficticios y trae una fila con errores", () => {
    expect(SAMPLE_CSV).not.toMatch(/@(?!example\.com)/);
    expect(SAMPLE_CSV.split("\n")).toHaveLength(5);
  });
});

describe("modo tutorial", () => {
  it("se ofrece la primera vez y después solo con el botón", async () => {
    mockServer({ ...HEALTH_OK, ...NO_SESSION });
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Ahora no" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(localStorage.getItem(SEEN_KEY)).toBe("1");

    cleanup();
    renderApp();
    await screen.findByRole("button", { name: "Ver tutorial" });
    expect(screen.queryByRole("dialog")).toBeNull();
    press("Ver tutorial");
    expect(within(tutorial()).getByRole("heading", { name: "Bienvenido a QR Eventos" })).toBeTruthy();
    press("Salir", tutorial());
    expect(screen.queryByRole("region", { name: "Tutorial" })).toBeNull();
  });

  it("muestra la historia del paso y avanza solo cuando se hace la acción", async () => {
    let events: unknown[] = [];
    mockServer({
      ...asAdmin,
      "GET /api/events": () => ({ status: 200, json: { events } }),
      "POST /api/events": (body) => {
        events = [{ id: EVENT_ID, ...(body as object), status: "ACTIVE", guestCount: 0 }];
        return { status: 201, json: { event: events[0] } };
      },
    });
    renderApp("/eventos");
    await openAt(3);

    expect(within(tutorial()).getByText("HU-03")).toBeTruthy();
    expect(within(tutorial()).getByRole("button", { name: "Saltar paso" })).toBeTruthy();
    press("Llévame allí", tutorial());
    await screen.findByRole("heading", { name: "Nuevo evento" });
    press("Rellenar por mí", tutorial());
    const name = (screen.getByLabelText("Nombre del evento") as HTMLInputElement).value;
    expect(name).toMatch(/^Demo QR \d{4}$/);
    expect((screen.getByLabelText("Lugar") as HTMLInputElement).value).toBe("Aula de demostración");

    press("Crear evento");
    await within(tutorial()).findByRole("heading", { name: "Descarga la plantilla" });
    expect(stored().data).toMatchObject({ eventId: EVENT_ID, eventName: name });
    expect(stored().completed).toContain("event");
  });

  it("no guarda la contraseña del Staff de prueba en el dispositivo", async () => {
    mockServer({ ...asAdmin, "GET /api/users": () => ({ status: 200, json: { users: [] } }), "GET /api/events": () => ({ status: 200, json: { events: [] } }) });
    renderApp("/usuarios");
    await openAt(2);
    await screen.findByRole("heading", { name: "Crear usuario Staff" });
    await waitFor(() => expect(within(tutorial()).getByRole("button", { name: "Rellenar por mí" })).toBeTruthy());
    press("Rellenar por mí", tutorial());
    const password = (screen.getByLabelText("Contraseña") as HTMLInputElement).value;
    expect(password.length).toBeGreaterThanOrEqual(8);
    await waitFor(() => expect(stored().data.staffUsername).toMatch(/^staff\.demo\.\d{4}$/));
    expect(localStorage.getItem(STATE_KEY)).not.toContain(password);
  });

  it("al Staff le empieza en su parte y le avisa en los pasos del administrador", async () => {
    mockServer({ "GET /api/auth/me": () => ({ status: 200, json: { user: staff } }), "GET /api/scan/events": () => ({ status: 200, json: { events: [] } }) });
    renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Empezar tutorial" }));
    expect(within(tutorial()).getByRole("heading", { name: "El Staff solo escanea" })).toBeTruthy();

    press("Índice", tutorial());
    press(/HU-22/, screen.getByRole("dialog", { name: "Historias de usuario" }));
    expect(within(tutorial()).getByText(/Este paso es del perfil Administrador/)).toBeTruthy();
  });

  it("dice con claridad lo que se cumple solo en parte", async () => {
    mockServer({ ...asAdmin, "GET /api/events": () => ({ status: 200, json: { events: [] } }) });
    renderApp("/eventos");
    await openAt(27);
    expect(within(tutorial()).getByText("! Parcial")).toBeTruthy();
    expect(within(tutorial()).getByText(/no guarda escaneos para enviarlos después/)).toBeTruthy();
  });
});

describe("datos de la demostración", () => {
  it("recuerda los códigos de los invitados y el que se está reemitiendo", () => {
    document.body.innerHTML = `
      <ul>
        <li class="guest"><strong class="guest__name">Demo, María</strong><p class="code"><span>Código: </span>0012345678</p></li>
        <li class="guest"><strong class="guest__name">Demo, Pedro</strong><p class="code">9999999999</p><form></form></li>
        <li class="guest"><strong class="guest__name">Real, Persona</strong><p class="code">1111111111</p></li>
      </ul>`;
    const data = { eventId: EVENT_ID, codes: {} };
    expect(collect(data, `/eventos/${EVENT_ID}/invitados`, { current: "" })).toEqual({
      codes: { maria: "0012345678", pedro: "9999999999" },
      revokedCode: "9999999999",
    });
  });

  it("no toma códigos de otro evento", () => {
    document.body.innerHTML = `<li class="guest"><strong class="guest__name">Demo, Ana</strong><p class="code">1234567890</p></li>`;
    const other = "99999999-2222-3333-4444-555555555555";
    expect(collect({ eventId: EVENT_ID, codes: {} }, `/eventos/${other}/invitados`, { current: "" })).toBeNull();
  });
});
