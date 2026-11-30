// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventItem } from "./api";
import { asAdmin, HEALTH_OK, mockServer, renderApp, staff } from "./test-utils";

vi.mock("./QrScanner", () => ({ QrScanner: () => null }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const old: EventItem = { id: "e3", name: "Feria 2025", date: "2025-03-01T15:00:00.000Z", venue: "Coliseo", status: "ARCHIVED" };

describe("HU-29 datos personales", () => {
  it.each([
    ["Anonimizar datos", "anonymize", /Se anonimizaron los datos/],
    ["Eliminar definitivamente", "purge", /Se eliminó el evento/],
  ])("%s exige escribir el nombre del evento", async (label, path, done) => {
    const calls = mockServer({
      ...HEALTH_OK,
      ...asAdmin,
      "GET /api/events": () => ({ status: 200, json: { events: [] } }),
      "GET /api/events?status=ARCHIVED": () => ({ status: 200, json: { events: [old] } }),
      [`POST /api/events/e3/${path}`]: () => ({ status: 200, json: {} }),
    });
    renderApp("/eventos");
    fireEvent.click(await screen.findByRole("button", { name: "Archivados" }));
    fireEvent.click(await screen.findByRole("button", { name: `${label} de Feria 2025` }));
    const submit = screen.getByRole("button", { name: label }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Escribe el nombre del evento para confirmar"), { target: { value: "Feria 2025" } });
    fireEvent.click(submit);
    expect(await screen.findByText(done)).toBeTruthy();
    expect(calls.find((c) => c.key === `POST /api/events/e3/${path}`)?.body).toEqual({ confirm: "Feria 2025" });
  });
});

describe("HU-27 sin conexión", () => {
  it("avisa con texto e icono, bloquea la validación y se recupera", async () => {
    mockServer({
      ...HEALTH_OK,
      "GET /api/auth/me": () => ({ status: 200, json: { user: staff } }),
      "GET /api/scan/events": () => ({ status: 200, json: { events: [{ ...old, status: "ACTIVE" }] } }),
    });
    renderApp("/");
    fireEvent.click(await screen.findByRole("button", { name: /Feria 2025/ }));
    fireEvent.change(screen.getByLabelText("Código de 10 dígitos"), { target: { value: "1234567890" } });
    const button = screen.getByRole("button", { name: "Validar código" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(screen.getByRole("alert").textContent).toContain("✖ Sin conexión a internet");
    expect(button.disabled).toBe(true);
    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(screen.queryByText(/Sin conexión a internet/)).toBeNull();
    expect(button.disabled).toBe(false);
  });
});
