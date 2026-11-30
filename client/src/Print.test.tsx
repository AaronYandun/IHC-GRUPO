// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventItem, GuestItem } from "./api";
import { printFile } from "./download";
import { asAdmin, HEALTH_OK, mockServer, renderApp, type Routes } from "./test-utils";

vi.mock("./download", () => ({ POLL_MS: 10, triggerDownload: vi.fn(), printFile: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(printFile).mockClear();
});

const gala: EventItem = { id: "e1", name: "Gala", date: "2026-12-05T19:00:00.000Z", venue: "Salón", status: "ACTIVE" };
const ana: GuestItem = {
  id: "g1", eventId: "e1", firstName: "Ana", lastName: "Ejemplo", email: null, phone: null, code: "0012345678",
  totalPasses: 2, remainingPasses: 2, active: true, entered: false, qrGeneratedAt: null,
  printCount: 0, pendingPrint: true, lastPrintedAt: null, lastPrintedBy: null, emailStatus: null, lastEmailAt: null,
};
const luis: GuestItem = { ...ana, id: "g2", firstName: "Luis", printCount: 2, pendingPrint: false, lastPrintedAt: "2026-11-30T14:00:00.000Z", lastPrintedBy: "admin" };
const list = { status: 200, json: { guests: [ana, luis], page: 1, pageSize: 20, total: 2, summary: { total: 2, withCode: 2, withQr: 0, entered: 0, inactive: 0, unprinted: 1 } } };

const routes = (over: Routes = {}): Routes => ({
  ...HEALTH_OK,
  ...asAdmin,
  "GET /api/events/e1": () => ({ status: 200, json: { event: gala } }),
  "GET /api/events/e1/guests?page=1&pageSize=20": () => list,
  "GET /api/events/e1/guests?page=1&pageSize=4": () => list,
  "GET /api/guests/g1": () => ({ status: 200, json: { guest: ana } }),
  ...over,
});
const job = (over = {}) => ({ id: "j1", status: "running", total: 2, done: 0, skipped: 0, ...over });
const pdfRoutes = (final: object = { status: "done", done: 2, size: 20480 }): Routes => ({
  "POST /api/events/e1/credentials": () => ({ status: 202, json: { job: job() } }),
  "GET /api/jobs/j1": () => ({ status: 200, json: { job: job(final) } }),
  "POST /api/jobs/j1/printed": () => ({ status: 200, json: { recorded: 2 } }),
});

async function openGuests(over: Routes = {}) {
  const calls = mockServer(routes(over));
  renderApp("/eventos/e1/invitados");
  await screen.findByText("Ejemplo, Ana");
  return calls;
}

describe("HU-31 lista de impresión", () => {
  it("indica quién está pendiente y cuántas veces, cuándo y por quién se imprimió", async () => {
    await openGuests();
    expect(screen.getByText("Pendiente de imprimir")).toBeTruthy();
    expect(screen.getByText(/Impresa 2 veces · última: .* por admin/)).toBeTruthy();
    expect(screen.getByRole("option", { name: "Pendientes de imprimir" })).toBeTruthy();
  });

  it("imprime uno, varios seleccionados o todos", async () => {
    const calls = await openGuests(pdfRoutes());
    expect((screen.getByRole("button", { name: "Imprimir seleccionados (0)" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Seleccionar a Ana Ejemplo"));
    fireEvent.click(screen.getByRole("button", { name: "Imprimir seleccionados (1)" }));
    expect(await screen.findByText("invitado seleccionado.", { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Generar PDF" }));
    await screen.findByText(/PDF listo/);
    expect(calls.find((c) => c.key === "POST /api/events/e1/credentials")?.body).toEqual({ design: "grid8", guestIds: ["g1"] });
  });

  it("«Imprimir todos» envía el filtro; el botón por invitado envía solo el suyo", async () => {
    const calls = await openGuests(pdfRoutes());
    fireEvent.click(screen.getByRole("button", { name: "Imprimir todos (2)" }));
    fireEvent.click(await screen.findByRole("button", { name: "Generar PDF" }));
    await screen.findByText(/PDF listo/);
    expect(calls.find((c) => c.key === "POST /api/events/e1/credentials")?.body).toEqual({ design: "grid8", q: "", status: "all" });
  });

  it("vista previa según el diseño, PDF con avance, guardar e imprimir con registro", async () => {
    const calls = await openGuests(pdfRoutes());
    fireEvent.click(screen.getByRole("button", { name: "Credencial de Ana Ejemplo" }));
    const img = (await screen.findByAltText("Vista previa de la credencial de Ana Ejemplo")) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("/api/guests/g1/credential.png?design=grid8");
    fireEvent.click(screen.getByLabelText("Tarjeta de 85 × 54 mm"));
    expect(img.getAttribute("src")).toBe("/api/guests/g1/credential.png?design=card");

    fireEvent.click(screen.getByRole("button", { name: "Generar PDF" }));
    await screen.findByText(/PDF listo: 2 credenciales \(20 KB\)/);
    expect(screen.getByRole("link", { name: "Guardar como PDF" }).getAttribute("href")).toBe("/api/jobs/j1/download");
    expect(calls.some((c) => c.key === "POST /api/jobs/j1/printed")).toBe(false); // generar no registra
    fireEvent.click(screen.getByRole("button", { name: "Imprimir" }));
    await screen.findByText("Se registró la impresión de 2 credenciales.");
    expect(printFile).toHaveBeenCalledWith("/api/jobs/j1/download?inline=1");
  });

  it("muestra los errores del servidor", async () => {
    await openGuests({ "POST /api/events/e1/credentials": () => ({ status: 409, json: { error: "No hay credenciales para imprimir con esa selección." } }) });
    fireEvent.click(screen.getByRole("button", { name: "Imprimir todos (2)" }));
    fireEvent.click(await screen.findByRole("button", { name: "Generar PDF" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No hay credenciales");
  });

  it("si el PDF falla no ofrece imprimir", async () => {
    await openGuests(pdfRoutes({ status: "failed", error: "No se pudo generar el PDF. Inténtalo de nuevo." }));
    fireEvent.click(screen.getByRole("button", { name: "Imprimir todos (2)" }));
    fireEvent.click(await screen.findByRole("button", { name: "Generar PDF" }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo generar el PDF");
    expect(screen.queryByRole("button", { name: "Imprimir" })).toBeNull();
  });
});
