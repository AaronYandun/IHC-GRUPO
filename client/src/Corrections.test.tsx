// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventItem, GuestItem } from "./api";
import { asAdmin, HEALTH_OK, mockServer, renderApp, type Routes } from "./test-utils";

vi.mock("./download", () => ({ POLL_MS: 10, triggerDownload: vi.fn(), printFile: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const gala: EventItem = { id: "e1", name: "Gala", date: "2026-12-05T19:00:00.000Z", venue: "Salón", status: "ACTIVE" };
const ana: GuestItem = {
  id: "g1", eventId: "e1", firstName: "Ana", lastName: "Ejemplo", email: "ana@correo.test", phone: null, code: "0012345678",
  totalPasses: 2, remainingPasses: 2, active: true, entered: false, qrGeneratedAt: null,
  printCount: 0, pendingPrint: true, lastPrintedAt: null, lastPrintedBy: null, emailStatus: null, lastEmailAt: null,
};
const list = (g: GuestItem) => ({ status: 200, json: { guests: [g], page: 1, pageSize: 20, total: 1, summary: { total: 1, withCode: 1, withQr: 0, entered: 0, inactive: 0, unprinted: 1 } } });

async function open(over: Routes, guest = ana) {
  const calls = mockServer({
    ...HEALTH_OK,
    ...asAdmin,
    "GET /api/events/e1": () => ({ status: 200, json: { event: gala } }),
    "GET /api/events/e1/guests?page=1&pageSize=20": () => list(guest),
    ...over,
  });
  renderApp("/eventos/e1/invitados");
  await screen.findByText("Ejemplo, Ana");
  return calls;
}

describe("HU-13 reemitir código", () => {
  it("pide motivo, advierte y muestra el código nuevo", async () => {
    const calls = await open({ "POST /api/guests/g1/reissue": () => ({ status: 200, json: { guest: { ...ana, code: "5555555555" } } }) });
    fireEvent.click(screen.getByRole("button", { name: "Reemitir código de Ana Ejemplo" }));
    expect(screen.getByText(/dejará de servir de inmediato/)).toBeTruthy();
    const confirm = screen.getByRole("button", { name: "Confirmar nuevo código" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Motivo"), { target: { value: "Extravío" } });
    fireEvent.click(confirm);
    expect(await screen.findByText(/El nuevo es 5555555555; el anterior ya no es válido/)).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/guests/g1/reissue")?.body).toEqual({ reason: "Extravío" });
  });
});

describe("HU-12 correo", () => {
  it("envía a uno, muestra avance y resultado", async () => {
    const job = { id: "m1", status: "running", total: 1, done: 0, sent: 0, failed: 0, skipped: 0 };
    const calls = await open({
      "POST /api/events/e1/emails": () => ({ status: 202, json: { job } }),
      "GET /api/email-jobs/m1": () => ({ status: 200, json: { job: { ...job, status: "done", done: 1, sent: 1 } } }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Enviar correo a Ana Ejemplo" }));
    expect(await screen.findByText(/Correos enviados: 1. Fallidos: 0/)).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/events/e1/emails")?.body).toEqual({ guestIds: ["g1"] });
  });

  it("muestra el estado del envío y ofrece reenviar", async () => {
    await open({}, { ...ana, emailStatus: "FAILED", lastEmailAt: "2026-11-30T14:00:00.000Z" });
    expect(screen.getByText(/✖ Falló el envío del correo/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Enviar correo a Ana Ejemplo" }).textContent).toBe("Reenviar correo");
  });

  it("avisa si el correo no está configurado", async () => {
    await open({ "POST /api/events/e1/emails": () => ({ status: 409, json: { error: "El correo no está configurado." } }) });
    fireEvent.click(screen.getByRole("button", { name: "Enviar correo a los pendientes" }));
    expect((await screen.findByRole("alert")).textContent).toContain("no está configurado");
  });
});
