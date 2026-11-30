// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventItem, ScanRecord } from "./api";
import { asAdmin, HEALTH_OK, mockServer, renderApp, staff, type Routes } from "./test-utils";

vi.mock("./QrScanner", () => ({ QrScanner: () => null }));
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const gala: EventItem = { id: "e1", name: "Gala", date: "2026-12-05T19:00:00.000Z", venue: "Salón", status: "ACTIVE" };
const stats = { guests: 2, guestsEntered: 1, passes: 10, consumed: 3, pending: 7, attendance: 30, rejected: 1 };
const scans: ScanRecord[] = [
  { id: "s1", createdAt: "2026-11-30T14:00:00.000Z", code: "0012345678", result: "VALID", persons: 3, guestName: "Ana Uno", staff: "staff1" },
  { id: "s2", createdAt: "2026-11-30T14:01:00.000Z", code: "9999999999", result: "NOT_FOUND", persons: 1, guestName: null, staff: "staff1" },
];
const history = { scans, page: 1, pageSize: 50, total: 2, staff: [{ id: "u1", username: "staff1" }] };
const base = (over: Routes = {}): Routes => ({
  ...HEALTH_OK,
  ...asAdmin,
  "GET /api/events": () => ({ status: 200, json: { events: [gala] } }),
  "GET /api/events/e1": () => ({ status: 200, json: { event: gala } }),
  "GET /api/events/e1/dashboard": () => ({ status: 200, json: { stats, recent: scans, generatedAt: "2026-11-30T14:02:00.000Z" } }),
  "GET /api/events/e1/scans?page=1&pageSize=50": () => ({ status: 200, json: history }),
  ...over,
});

describe("HU-22 panel en vivo", () => {
  it("se abre desde el evento y muestra totales, consumidos, pendientes y porcentaje", async () => {
    mockServer(base());
    renderApp("/eventos");
    fireEvent.click(await screen.findByRole("link", { name: "Panel de Gala" }));
    const list = await screen.findByRole("list", { name: "Cifras del evento" });
    const value = (label: string) => within(list).getByText(label).previousElementSibling!.textContent;
    expect([value("Pases totales"), value("Consumidos"), value("Pendientes"), value("Asistencia")]).toEqual(["10", "3", "7", "30 %"]);
    expect(value("Invitados que ingresaron")).toBe("1 de 2");
    expect((screen.getByLabelText("Pases consumidos") as HTMLProgressElement).value).toBe(3);
    expect(screen.getByText("✔ Ingreso permitido")).toBeTruthy();
  });

  it("si el panel no carga muestra el error", async () => {
    mockServer(base({ "GET /api/events/e1/dashboard": () => ({ status: 500, json: { error: "Error interno del servidor" } }) }));
    renderApp("/eventos/e1/panel");
    expect((await screen.findByRole("alert")).textContent).toContain("Error interno");
  });
});

describe("HU-23 historial", () => {
  it("muestra cada escaneo y filtra por resultado y staff", async () => {
    const calls = mockServer(
      base({
        "GET /api/events/e1/scans?page=1&pageSize=50&result=NOT_FOUND": () => ({ status: 200, json: { ...history, scans: [scans[1]], total: 1 } }),
        "GET /api/events/e1/scans?page=1&pageSize=50&result=NOT_FOUND&staffId=u1": () => ({ status: 200, json: { ...history, scans: [], total: 0 } }),
      }),
    );
    renderApp("/eventos/e1/historial");
    expect(await screen.findByText("Ana Uno")).toBeTruthy();
    expect(screen.getByText("0012345678")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Resultado"), { target: { value: "NOT_FOUND" } });
    expect(await screen.findByText("1 escaneo")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Staff"), { target: { value: "u1" } });
    expect(await screen.findByText("0 escaneos")).toBeTruthy();
    expect(calls.some((c) => c.key.includes("staffId=u1"))).toBe(true);
  });

  it("revertir pide motivo y confirma", async () => {
    const calls = mockServer(base({ "POST /api/scans/s1/revert": () => ({ status: 200, json: {} }) }));
    renderApp("/eventos/e1/historial");
    fireEvent.click(await screen.findByRole("button", { name: "Revertir ingreso de Ana Uno" }));
    const confirm = screen.getByRole("button", { name: "Confirmar reversión" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Error del staff" } });
    fireEvent.click(confirm);
    expect(await screen.findByText("Ingreso revertido: se devolvieron 3 pases.")).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/scans/s1/revert")?.body).toEqual({ reason: "Error del staff" });
    expect(screen.queryByRole("button", { name: /Revertir ingreso de —/ })).toBeNull();
  });
});

describe("HU-19 varias personas por escaneo", () => {
  const preview = { result: "VALID", preview: true, message: "¿Cuántas personas ingresan?", guest: { firstName: "Ana", lastName: "Grupo", passesRemaining: 3, passesTotal: 5 } };
  async function openGroup(first: object = preview) {
    let n = 0;
    localStorage.clear(); // sin evento ni preferencias recordadas
    const calls = mockServer({
      ...HEALTH_OK,
      "GET /api/auth/me": () => ({ status: 200, json: { user: staff } }),
      "GET /api/scan/events": () => ({ status: 200, json: { events: [gala] } }),
      "POST /api/scan": () => ({ status: 200, json: ++n === 1 ? first : { result: "VALID", message: "Ingreso permitido", guest: { ...preview.guest, passesRemaining: 0 } } }),
    });
    renderApp("/");
    fireEvent.click(await screen.findByRole("button", { name: /Gala/ }));
    fireEvent.click(await screen.findByLabelText("Preguntar cuántas personas ingresan (grupos)"));
    fireEvent.change(screen.getByLabelText("Código de 10 dígitos"), { target: { value: "1234567890" } });
    fireEvent.click(screen.getByRole("button", { name: "Validar código" }));
    return calls;
  }
  const bodies = (calls: { key: string; body: unknown }[]) => calls.filter((c) => c.key === "POST /api/scan").map((c) => c.body);

  it("consulta primero, no deja pasar de los disponibles y confirma antes de registrar", async () => {
    const calls = await openGroup();
    await screen.findByRole("heading", { name: "¿Cuántas personas ingresan?" });
    expect(bodies(calls)).toEqual([{ eventId: "e1", code: "1234567890", confirmDuplicate: false, preview: true }]);
    const more = screen.getByRole("button", { name: "Una persona más" }) as HTMLButtonElement;
    fireEvent.click(more);
    fireEvent.click(more);
    expect(more.disabled).toBe(true); // 3 disponibles
    fireEvent.click(screen.getByRole("button", { name: "Confirmar ingreso de 3" }));
    expect(await screen.findByRole("heading", { name: "Ingreso permitido" })).toBeTruthy();
    expect(bodies(calls)[1]).toEqual({ eventId: "e1", code: "1234567890", confirmDuplicate: false, persons: 3 });
  });

  it("cancelar no registra nada; con aviso de reescaneo confirma el duplicado", async () => {
    const calls = await openGroup({ ...preview, secondsAgo: 4 });
    expect(await screen.findByText(/hace 4 s/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar ingreso de 1" }));
    await screen.findByRole("heading", { name: "Ingreso permitido" });
    expect(bodies(calls)[1]).toMatchObject({ confirmDuplicate: true, persons: 1 });
    cleanup();
    const other = await openGroup();
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    expect(bodies(other)).toHaveLength(1);
  });
});
