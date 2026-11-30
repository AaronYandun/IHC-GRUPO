// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeGuest, EventItem, GuestPage } from "./api";
import { triggerDownload } from "./download";
import { asAdmin, HEALTH_OK, mockServer, renderApp, type Routes } from "./test-utils";

vi.mock("./download", () => ({ POLL_MS: 10, triggerDownload: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(triggerDownload).mockClear();
});

const gala: EventItem = { id: "e1", name: "Gala Aniversario", date: "2026-12-05T19:00:00.000Z", venue: "Salón Imbabura", status: "ACTIVE", guestCount: 3 };
const viejo: EventItem = { ...gala, id: "e3", name: "Feria 2025", status: "ARCHIVED" };

const ana: CodeGuest = { id: "g1", firstName: "Ana", lastName: "Ejemplo", code: "0012345678", totalPasses: 2, remainingPasses: 2, qrGeneratedAt: "2026-11-24T10:00:00.000Z" };
const luis: CodeGuest = { id: "g2", firstName: "Luis", lastName: "Prueba", code: "4829105736", totalPasses: 1, remainingPasses: 1, qrGeneratedAt: null };
const eva: CodeGuest = { id: "g3", firstName: "Eva", lastName: "Sinc", code: null, totalPasses: 3, remainingPasses: 3, qrGeneratedAt: null };

const page = (guests: CodeGuest[], over: Partial<GuestPage> = {}): { status: number; json: GuestPage } => ({
  status: 200,
  json: {
    guests,
    page: 1,
    pageSize: 20,
    total: guests.length,
    summary: { total: guests.length, withCode: guests.filter((g) => g.code).length, withQr: guests.filter((g) => g.qrGeneratedAt).length },
    ...over,
  },
});

const routes = (over: Routes = {}): Routes => ({
  ...HEALTH_OK,
  ...asAdmin,
  "GET /api/events": () => ({ status: 200, json: { events: [gala] } }),
  "GET /api/events/e1": () => ({ status: 200, json: { event: gala } }),
  "GET /api/events/e1/guests?page=1&pageSize=20": () => page([ana, luis, eva]),
  ...over,
});

async function openCodes(over: Routes = {}) {
  const calls = mockServer(routes(over));
  renderApp("/eventos/e1/codigos");
  await screen.findByText("Evento: Gala Aniversario");
  await screen.findByText("Ejemplo, Ana");
  return calls;
}

describe("acceso", () => {
  it("la lista de eventos ofrece «Códigos y QR» (no para archivados)", async () => {
    mockServer(routes({ "GET /api/events?status=ARCHIVED": () => ({ status: 200, json: { events: [viejo] } }) }));
    renderApp("/eventos");
    const card = (await screen.findByText("Gala Aniversario")).closest("li")!;
    expect(within(card).getByRole("link", { name: "Códigos y QR de Gala Aniversario" }).getAttribute("href")).toBe("/eventos/e1/codigos");
    fireEvent.click(screen.getByRole("button", { name: "Archivados" }));
    await screen.findByText("Feria 2025");
    expect(screen.queryByRole("link", { name: /Códigos y QR de Feria/ })).toBeNull();
  });
});

describe("HU-08 y HU-09 pantalla de códigos y QR", () => {
  it("muestra el resumen con texto e icono y cuántos están pendientes", async () => {
    await openCodes();
    const summary = screen.getByRole("list", { name: "Resumen de códigos y QR" });
    expect(within(summary).getByText("invitados").previousElementSibling!.textContent).toBe("3");
    expect(within(summary).getByText("con código").previousElementSibling!.textContent).toBe("2");
    expect(within(summary).getByText("con QR").previousElementSibling!.textContent).toBe("✖ 1");
    expect(screen.getByRole("button", { name: "Generar códigos y QR (2 pendientes)" })).toBeTruthy();
  });

  it("cada invitado muestra su código de 10 dígitos completo, con ceros a la izquierda", async () => {
    await openCodes();
    const card = screen.getByText("Ejemplo, Ana").closest("li")!;
    expect(within(card).getByText("0012345678")).toBeTruthy();
    expect(within(card).getByText("2 pases")).toBeTruthy();
    expect(within(screen.getByText("Prueba, Luis").closest("li")!).getByText("4829105736")).toBeTruthy();
  });

  it("muestra la imagen del QR solo si ya se generó, con texto alternativo", async () => {
    await openCodes();
    const img = screen.getByAltText("Código QR de Ana Ejemplo") as HTMLImageElement;
    expect(img.getAttribute("src")).toMatch(/^\/api\/guests\/g1\/qr\.png\?size=\d+&v=/);
    // Sin QR todavía: aviso en texto, sin imagen
    const luisCard = screen.getByText("Prueba, Luis").closest("li")!;
    expect(within(luisCard).getByText("✖ Sin QR")).toBeTruthy();
    expect(within(luisCard).queryByRole("img")).toBeNull();
    // Sin código: también se dice con texto
    expect(within(screen.getByText("Sinc, Eva").closest("li")!).getByText("✖ Sin código")).toBeTruthy();
  });

  it("genera en lote, informa el resultado y recarga la lista", async () => {
    let generated = false;
    const calls = await openCodes({
      "GET /api/events/e1/guests?page=1&pageSize=20": () =>
        generated ? page([ana, { ...luis, qrGeneratedAt: "2026-11-24T11:00:00.000Z" }, { ...eva, code: "9988776655", qrGeneratedAt: "2026-11-24T11:00:00.000Z" }]) : page([ana, luis, eva]),
      "POST /api/events/e1/generate": () => {
        generated = true;
        return { status: 200, json: { codesAssigned: 1, qrGenerated: 2 } };
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Generar códigos y QR/ }));
    const ok = await screen.findByText("Se asignaron 1 código y se generaron 2 QR.");
    expect(ok.textContent).toContain("✔");
    expect(calls.some((c) => c.key === "POST /api/events/e1/generate")).toBe(true);
    expect(await screen.findByText("Todos los invitados tienen código y QR.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Generar códigos y QR/ })).toBeNull();
    expect(screen.getByText("9988776655")).toBeTruthy();
  });

  it("si todo está listo no hay botón de generar", async () => {
    await openCodes({ "GET /api/events/e1/guests?page=1&pageSize=20": () => page([ana]) });
    expect(screen.getByText("Todos los invitados tienen código y QR.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Generar códigos y QR/ })).toBeNull();
  });

  it("regenera el QR de una persona y avisa que el código no cambió", async () => {
    const calls = await openCodes({
      "POST /api/guests/g1/qr/regenerate": () => ({ status: 200, json: { guest: { ...ana, qrGeneratedAt: "2026-11-24T12:00:00.000Z" } } }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Regenerar QR de Ana Ejemplo" }));
    expect(await screen.findByText("Se regeneró el QR de Ana Ejemplo. Su código no cambió.")).toBeTruthy();
    expect(calls.some((c) => c.key === "POST /api/guests/g1/qr/regenerate")).toBe(true);
    // Quien no tiene código no puede regenerar
    expect(screen.queryByRole("button", { name: "Regenerar QR de Eva Sinc" })).toBeNull();
  });

  it("muestra el error del servidor al generar", async () => {
    await openCodes({ "POST /api/events/e1/generate": () => ({ status: 409, json: { error: "No se pueden generar códigos en un evento archivado." } }) });
    fireEvent.click(screen.getByRole("button", { name: /Generar códigos y QR/ }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("✖");
    expect(alert.textContent).toContain("evento archivado");
  });

  it("pagina de 20 en 20", async () => {
    const calls = await openCodes({
      "GET /api/events/e1/guests?page=1&pageSize=20": () => page([ana], { total: 45, summary: { total: 45, withCode: 45, withQr: 45 } }),
      "GET /api/events/e1/guests?page=2&pageSize=20": () => page([luis], { page: 2, total: 45, summary: { total: 45, withCode: 45, withQr: 45 } }),
    });
    expect(screen.getByText("Página 1 de 3")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Anterior" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(await screen.findByText("Prueba, Luis")).toBeTruthy();
    expect(screen.getByText("Página 2 de 3")).toBeTruthy();
    expect(calls.some((c) => c.key === "GET /api/events/e1/guests?page=2&pageSize=20")).toBe(true);
  });

  it("sin invitados invita a importar una lista", async () => {
    mockServer(routes({ "GET /api/events/e1/guests?page=1&pageSize=20": () => page([]) }));
    renderApp("/eventos/e1/codigos");
    expect(await screen.findByText(/todavía no tiene invitados/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Importar invitados" }).getAttribute("href")).toBe("/eventos/e1/importar");
  });

  it("un evento archivado no permite generar ni regenerar", async () => {
    mockServer(
      routes({
        "GET /api/events/e3": () => ({ status: 200, json: { event: viejo } }),
        "GET /api/events/e3/guests?page=1&pageSize=20": () => page([ana, luis]),
      }),
    );
    renderApp("/eventos/e3/codigos");
    await screen.findByText("Ejemplo, Ana");
    expect((screen.getByRole("button", { name: /Generar códigos y QR/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/está archivado/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Regenerar QR/ })).toBeNull();
  });

  it("si el evento no existe muestra el error", async () => {
    mockServer(routes({ "GET /api/events/nada": () => ({ status: 404, json: { error: "Evento no encontrado" } }) }));
    renderApp("/eventos/nada/codigos");
    expect((await screen.findByRole("alert")).textContent).toContain("Evento no encontrado");
  });

  it("si la lista no se puede cargar lo dice, en vez de quedarse cargando", async () => {
    mockServer(routes({ "GET /api/events/e1/guests?page=1&pageSize=20": () => ({ status: 500, json: { error: "Error interno del servidor" } }) }));
    renderApp("/eventos/e1/codigos");
    expect((await screen.findByRole("alert")).textContent).toContain("Error interno del servidor");
    expect(screen.queryByText("Cargando…")).toBeNull();
  });

  it("si la sesión expiró vuelve al ingreso con un aviso", async () => {
    mockServer(routes({ "GET /api/events/e1/guests?page=1&pageSize=20": () => ({ status: 401, json: { error: "Sesión inválida" } }) }));
    renderApp("/eventos/e1/codigos");
    expect(await screen.findByText(/Tu sesión expiró/)).toBeTruthy();
  });
});
