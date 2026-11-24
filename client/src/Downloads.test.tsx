// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodeGuest, EventItem, GuestPage } from "./api";
import { triggerDownload } from "./download";
import { asAdmin, HEALTH_OK, mockServer, renderApp, type Routes } from "./test-utils";

// Sin navegación real y con consulta de avance rápida
vi.mock("./download", () => ({ POLL_MS: 10, triggerDownload: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(triggerDownload).mockClear();
});

const gala: EventItem = { id: "e1", name: "Gala Aniversario", date: "2026-12-05T19:00:00.000Z", venue: "Salón Imbabura", status: "ACTIVE", guestCount: 3 };
const ana: CodeGuest = { id: "g1", firstName: "Ana", lastName: "Ejemplo", code: "0012345678", totalPasses: 2, remainingPasses: 2, qrGeneratedAt: "2026-11-24T10:00:00.000Z" };
const luis: CodeGuest = { id: "g2", firstName: "Luis", lastName: "Prueba", code: "4829105736", totalPasses: 1, remainingPasses: 1, qrGeneratedAt: "2026-11-24T10:05:00.000Z" };
const eva: CodeGuest = { id: "g3", firstName: "Eva", lastName: "Sinc", code: null, totalPasses: 3, remainingPasses: 3, qrGeneratedAt: null };
const noQr: CodeGuest = { ...luis, qrGeneratedAt: null };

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

const LIST = "GET /api/events/e1/guests?page=1&pageSize=20";
const baseRoutes = (guests: CodeGuest[] = [ana, luis, eva]): Routes => ({
  ...HEALTH_OK,
  ...asAdmin,
  "GET /api/events/e1": () => ({ status: 200, json: { event: gala } }),
  [LIST]: () => page(guests),
});

const runningJob = (over = {}) => ({ id: "j1", status: "running", total: 5, done: 0, skipped: 0, ...over });

/** Servidor falso de ZIP: el avance sube con cada consulta hasta terminar. */
function zipRoutes(finalJob: object = { status: "done", done: 5, size: 2_516_582, fileName: "qr_gala.zip" }): Routes {
  let polls = 0;
  return {
    "POST /api/events/e1/qr-zip": () => ({ status: 202, json: { job: runningJob() } }),
    "GET /api/qr-zip/j1": () => {
      polls++;
      return { status: 200, json: { job: polls < 3 ? runningJob({ done: polls * 2 }) : runningJob(finalJob) } };
    },
  };
}

async function openCodes(routes: Routes) {
  const calls = mockServer(routes);
  renderApp("/eventos/e1/codigos");
  await screen.findByText("Evento: Gala Aniversario");
  await screen.findByText("Ejemplo, Ana");
  return calls;
}

const downloadAll = () => fireEvent.click(screen.getByRole("button", { name: /Descargar todos/ }));
const downloadSelected = () => screen.getByRole("button", { name: /Descargar seleccionados/ }) as HTMLButtonElement;

describe("descarga de PNG individual (HU-10a)", () => {
  it("cada invitado con QR tiene su botón de descarga; los demás no", async () => {
    await openCodes(baseRoutes());
    const link = screen.getByRole("link", { name: "Descargar PNG de Ana Ejemplo" });
    expect(link.getAttribute("href")).toBe("/api/guests/g1/qr/download");
    expect(link.hasAttribute("download")).toBe(true);
    expect(screen.getByRole("link", { name: "Descargar PNG de Luis Prueba" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Descargar PNG de Eva/ })).toBeNull();
  });

  it("explica el nombre y la calidad de los archivos", async () => {
    await openCodes(baseRoutes());
    expect(screen.getByText(/código_apellido_nombre\.png/)).toBeTruthy();
    expect(screen.getByText(/alta resolución/)).toBeTruthy();
  });

  it("el panel de descarga no aparece si todavía no hay QR generados", async () => {
    await openCodes(baseRoutes([{ ...ana, qrGeneratedAt: null }, noQr, eva]));
    expect(screen.queryByRole("heading", { name: "Descargar QR" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Descargar PNG/ })).toBeNull();
  });
});

describe("selección de varios (HU-32)", () => {
  it("«Descargar seleccionados» se habilita con la cantidad elegida", async () => {
    await openCodes(baseRoutes());
    expect(downloadSelected().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Seleccionar a Ana Ejemplo"));
    expect(downloadSelected().textContent).toBe("Descargar seleccionados (1)");
    expect(downloadSelected().disabled).toBe(false);
    fireEvent.click(screen.getByLabelText("Seleccionar a Luis Prueba"));
    expect(downloadSelected().textContent).toBe("Descargar seleccionados (2)");
    fireEvent.click(screen.getByRole("button", { name: "Quitar selección" }));
    expect(downloadSelected().textContent).toBe("Descargar seleccionados (0)");
  });

  it("«Seleccionar los de esta página» marca solo a quienes tienen QR y se puede desmarcar", async () => {
    await openCodes(baseRoutes());
    const all = screen.getByLabelText("Seleccionar los de esta página");
    fireEvent.click(all);
    expect((screen.getByLabelText("Seleccionar a Ana Ejemplo") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Seleccionar a Luis Prueba") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText("Seleccionar a Eva Sinc")).toBeNull();
    expect(downloadSelected().textContent).toBe("Descargar seleccionados (2)");
    fireEvent.click(all);
    expect(downloadSelected().textContent).toBe("Descargar seleccionados (0)");
  });

  it("la selección se conserva al cambiar de página", async () => {
    const withTotal = (guests: CodeGuest[], p: number) => page(guests, { page: p, total: 45, summary: { total: 45, withCode: 45, withQr: 45 } });
    await openCodes({
      ...baseRoutes(),
      [LIST]: () => withTotal([ana], 1),
      "GET /api/events/e1/guests?page=2&pageSize=20": () => withTotal([luis], 2),
    });
    fireEvent.click(screen.getByLabelText("Seleccionar a Ana Ejemplo"));
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    await screen.findByText("Prueba, Luis");
    fireEvent.click(screen.getByLabelText("Seleccionar a Luis Prueba"));
    expect(downloadSelected().textContent).toBe("Descargar seleccionados (2)");
    fireEvent.click(screen.getByRole("button", { name: "Anterior" }));
    await screen.findByText("Ejemplo, Ana");
    expect((screen.getByLabelText("Seleccionar a Ana Ejemplo") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Descargar todos (45)" })).toBeTruthy();
  });
});

describe("ZIP en segundo plano con aviso de progreso (HU-32)", () => {
  it("descarga los seleccionados: envía sus ids, muestra el avance y al terminar inicia la descarga", async () => {
    const calls = await openCodes({ ...baseRoutes(), ...zipRoutes() });
    fireEvent.click(screen.getByLabelText("Seleccionar a Ana Ejemplo"));
    fireEvent.click(downloadSelected());

    // Avance visible con texto, porcentaje y barra (no depende solo del color)
    const progress = await screen.findByText(/Preparando el ZIP: \d de 5 QR/);
    expect(progress.textContent).toMatch(/\(\d+ %\)/);
    const bar = screen.getByLabelText("Avance del ZIP") as HTMLProgressElement;
    expect(bar.max).toBe(5);

    // Al terminar: mensaje con tamaño y la descarga automática
    const ok = await screen.findByText(/ZIP listo: 5 QR \(2,4 MB\)/);
    expect(ok.closest("[role=status]")!.textContent).toContain("✔");
    expect(screen.getByRole("link", { name: "Descargar ZIP" }).getAttribute("href")).toBe("/api/qr-zip/j1/download");
    expect(calls.find((c) => c.key === "POST /api/events/e1/qr-zip")?.body).toEqual({ guestIds: ["g1"] });
    expect(triggerDownload).toHaveBeenCalledTimes(1);
    expect(triggerDownload).toHaveBeenCalledWith("/api/qr-zip/j1/download");

    // Deja de consultar el avance una vez terminado
    const pollsAtEnd = calls.filter((c) => c.key === "GET /api/qr-zip/j1").length;
    await new Promise((r) => setTimeout(r, 80));
    expect(calls.filter((c) => c.key === "GET /api/qr-zip/j1").length).toBe(pollsAtEnd);
    expect(triggerDownload).toHaveBeenCalledTimes(1);
  });

  it("descargar todos no envía ids: el servidor toma todos los del evento", async () => {
    const calls = await openCodes({ ...baseRoutes(), ...zipRoutes() });
    expect(screen.getByRole("button", { name: "Descargar todos (2)" })).toBeTruthy();
    downloadAll();
    await screen.findByText(/ZIP listo/);
    expect(calls.find((c) => c.key === "POST /api/events/e1/qr-zip")?.body).toEqual({});
  });

  it("mientras se arma el ZIP no se puede pedir otro, y después sí", async () => {
    await openCodes({ ...baseRoutes(), ...zipRoutes() });
    fireEvent.click(screen.getByLabelText("Seleccionar a Ana Ejemplo"));
    downloadAll();
    await screen.findByText(/Preparando el ZIP/);
    expect((screen.getByRole("button", { name: /Descargar todos/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(downloadSelected().disabled).toBe(true);
    await screen.findByText(/ZIP listo/);
    expect((screen.getByRole("button", { name: /Descargar todos/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("avisa cuántos invitados se omitieron", async () => {
    await openCodes({ ...baseRoutes(), ...zipRoutes({ status: "done", done: 5, size: 900, skipped: 2 }) });
    downloadAll();
    expect(await screen.findByText("Se omitieron 2 invitados sin QR generado.")).toBeTruthy();
    expect(screen.getByText(/ZIP listo: 5 QR \(900 B\)/)).toBeTruthy();
  });

  it("si el ZIP falla lo dice con texto e icono y no descarga nada", async () => {
    await openCodes({ ...baseRoutes(), ...zipRoutes({ status: "failed", error: "No se pudo generar el ZIP. Inténtalo de nuevo." }) });
    downloadAll();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("✖");
    expect(alert.textContent).toContain("No se pudo generar el ZIP");
    expect(triggerDownload).not.toHaveBeenCalled();
  });

  it("muestra el error del servidor si no se pudo iniciar el ZIP", async () => {
    await openCodes({
      ...baseRoutes(),
      "POST /api/events/e1/qr-zip": () => ({ status: 409, json: { error: "Ya tienes una descarga en curso. Espera a que termine." } }),
    });
    downloadAll();
    expect((await screen.findByRole("alert")).textContent).toContain("Ya tienes una descarga en curso");
    expect(triggerDownload).not.toHaveBeenCalled();
  });

  it("si el trabajo desaparece mientras se consulta (venció o se reinició el servidor) lo avisa", async () => {
    await openCodes({
      ...baseRoutes(),
      "POST /api/events/e1/qr-zip": () => ({ status: 202, json: { job: runningJob() } }),
      "GET /api/qr-zip/j1": () => ({ status: 404, json: { error: "La descarga no existe o ya venció. Pídela de nuevo." } }),
    });
    downloadAll();
    expect((await screen.findByRole("alert")).textContent).toContain("ya venció");
    expect(screen.queryByText(/Preparando el ZIP/)).toBeNull();
  });

  it("si la sesión expira mientras se arma el ZIP vuelve al ingreso con un aviso", async () => {
    await openCodes({
      ...baseRoutes(),
      "POST /api/events/e1/qr-zip": () => ({ status: 202, json: { job: runningJob() } }),
      "GET /api/qr-zip/j1": () => ({ status: 401, json: { error: "Sesión inválida" } }),
    });
    downloadAll();
    expect(await screen.findByText(/Tu sesión expiró/)).toBeTruthy();
  });

  it("el resumen del panel muestra el título y los botones juntos", async () => {
    await openCodes(baseRoutes());
    const panel = screen.getByRole("heading", { name: "Descargar QR" }).closest("section")!;
    expect(within(panel).getByRole("button", { name: /Descargar todos/ })).toBeTruthy();
    expect(within(panel).getByRole("button", { name: /Descargar seleccionados/ })).toBeTruthy();
  });
});
