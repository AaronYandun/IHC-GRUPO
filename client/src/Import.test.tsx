// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventItem, ImportReport } from "./api";
import { asAdmin, HEALTH_OK, mockServer, renderApp, type Routes } from "./test-utils";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const gala: EventItem = { id: "e1", name: "Gala Aniversario", date: "2026-12-05T19:00:00.000Z", venue: "Salón Imbabura", status: "ACTIVE", guestCount: 1 };
const viejo: EventItem = { id: "e3", name: "Feria 2025", date: "2025-03-01T15:00:00.000Z", venue: "Coliseo", status: "ARCHIVED", guestCount: 0 };

const baseReport: ImportReport = {
  sheetName: "Invitados",
  totalRows: 4,
  validRows: 2,
  invalidRows: 2,
  totalPasses: 4,
  emptyRows: [5],
  issues: [
    { row: 3, column: "Correo", message: "El correo no es válido (ejemplo: nombre@dominio.com)" },
    { row: 4, column: "Número de pases", message: "Debe ser mayor que 0" },
  ],
  issuesTruncated: false,
  preview: [
    { row: 2, firstName: "Ana", lastName: "Ejemplo", email: "ana@correo.test", phone: "0990000001", passes: "2", ok: true },
    { row: 3, firstName: "Luis", lastName: "Ejemplo", email: "mal", phone: "", passes: "1", ok: false },
    { row: 4, firstName: "Eva", lastName: "Ejemplo", email: "", phone: "", passes: "0", ok: false },
    { row: 6, firstName: "Zoe", lastName: "Ejemplo", email: "", phone: "", passes: "2", ok: true },
  ],
};

const routes = (over: Routes = {}): Routes => ({
  ...HEALTH_OK,
  ...asAdmin,
  "GET /api/events": () => ({ status: 200, json: { events: [gala] } }),
  "GET /api/events/e1": () => ({ status: 200, json: { event: gala } }),
  "POST /api/events/e1/import/preview": () => ({ status: 200, json: { fileName: "lista.xlsx", report: baseReport } }),
  "POST /api/events/e1/import": () => ({ status: 201, json: { imported: 2, skipped: 2, totalPasses: 4 } }),
  ...over,
});

const xlsx = (name = "lista.xlsx", size?: number) => new File([size ? new ArrayBuffer(size) : "datos"], name);
const pick = (file: File) => fireEvent.change(screen.getByLabelText(/Archivo de invitados/), { target: { files: [file] } });
const reviewButton = () => screen.getByRole("button", { name: "Revisar archivo" }) as HTMLButtonElement;

async function openImport(over: Routes = {}) {
  const calls = mockServer(routes(over));
  renderApp("/eventos/e1/importar");
  await screen.findByText("Evento: Gala Aniversario");
  return calls;
}

describe("acceso desde la lista de eventos", () => {
  it("cada evento muestra su cantidad de invitados y el botón para importar", async () => {
    mockServer(
      routes({
        "GET /api/events": () => ({ status: 200, json: { events: [gala, { ...gala, id: "e2", name: "Taller", guestCount: 25 }] } }),
      }),
    );
    renderApp("/eventos");
    const card = (await screen.findByText("Gala Aniversario")).closest("li")!;
    expect(within(card).getByText("1 invitado")).toBeTruthy();
    expect(within(card).getByRole("link", { name: "Importar invitados a Gala Aniversario" }).getAttribute("href")).toBe("/eventos/e1/importar");
    expect(screen.getByText("25 invitados")).toBeTruthy();
  });

  it("un evento archivado no ofrece importar", async () => {
    mockServer(routes({ "GET /api/events?status=ARCHIVED": () => ({ status: 200, json: { events: [viejo] } }) }));
    renderApp("/eventos");
    await screen.findByText("Gala Aniversario");
    fireEvent.click(screen.getByRole("button", { name: "Archivados" }));
    await screen.findByText("Feria 2025");
    expect(screen.queryByRole("link", { name: /Importar invitados a Feria/ })).toBeNull();
  });
});

describe("pantalla de importación", () => {
  it("ofrece descargar la plantilla (HU-04) y pide un archivo", async () => {
    await openImport();
    const link = screen.getByRole("link", { name: "Descargar plantilla de Excel" });
    expect(link.getAttribute("href")).toBe("/api/import-template");
    expect(link.hasAttribute("download")).toBe(true);
    expect(reviewButton().disabled).toBe(true);
  });

  it("un evento archivado no permite importar", async () => {
    mockServer(routes({ "GET /api/events/e3": () => ({ status: 200, json: { event: viejo } }) }));
    renderApp("/eventos/e3/importar");
    expect(await screen.findByText(/Este evento está archivado/)).toBeTruthy();
    expect(screen.queryByLabelText(/Archivo de invitados/)).toBeNull();
  });

  it("si el evento no existe muestra el error", async () => {
    mockServer(routes({ "GET /api/events/nada": () => ({ status: 404, json: { error: "Evento no encontrado" } }) }));
    renderApp("/eventos/nada/importar");
    expect((await screen.findByRole("alert")).textContent).toContain("Evento no encontrado");
  });

  it("rechaza en el navegador formatos distintos de .xlsx y .csv", async () => {
    const calls = await openImport();
    pick(xlsx("lista.pdf"));
    expect(screen.getByRole("alert").textContent).toContain("Formato no admitido");
    expect(reviewButton().disabled).toBe(true);
    expect(calls.some((c) => c.key.includes("preview"))).toBe(false);
  });

  it("rechaza archivos de más de 5 MB antes de subirlos", async () => {
    await openImport();
    pick(xlsx("grande.xlsx", 6 * 1024 * 1024));
    expect(screen.getByRole("alert").textContent).toContain("5 MB");
    expect(reviewButton().disabled).toBe(true);
  });

  it("acepta .xlsx y .csv", async () => {
    await openImport();
    pick(xlsx("lista.csv"));
    expect(reviewButton().disabled).toBe(false);
    pick(xlsx("LISTA.XLSX"));
    expect(reviewButton().disabled).toBe(false);
  });
});

describe("vista previa y reporte de errores (HU-05, HU-06)", () => {
  async function review(over: Routes = {}) {
    const calls = await openImport(over);
    pick(xlsx());
    fireEvent.click(reviewButton());
    await screen.findByRole("heading", { name: "3. Revisa y confirma" });
    return calls;
  }

  it("envía el archivo como multipart y muestra el resumen", async () => {
    const calls = await review();
    const sent = calls.find((c) => c.key === "POST /api/events/e1/import/preview")!.body as FormData;
    expect(sent).toBeInstanceOf(FormData);
    expect((sent.get("file") as File).name).toBe("lista.xlsx");

    const summary = screen.getByRole("list", { name: "Resumen de la revisión" });
    expect(within(summary).getByText("filas leídas").previousElementSibling!.textContent).toBe("4");
    expect(within(summary).getByText("✔ 2")).toBeTruthy();
    expect(within(summary).getByText("✖ 2")).toBeTruthy();
    expect(within(summary).getByText("pases a registrar")).toBeTruthy();
  });

  it("lista los errores por fila y columna, con icono además del texto", async () => {
    await review();
    const rows = screen.getAllByRole("table")[0]!.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toBe("3Correo✖ El correo no es válido (ejemplo: nombre@dominio.com)");
    expect(rows[1]!.textContent).toBe("4Número de pases✖ Debe ser mayor que 0");
  });

  it("la vista previa marca cada fila como válida o con error con texto e icono", async () => {
    await review();
    const rows = screen.getAllByRole("table")[1]!.querySelectorAll("tbody tr");
    expect(rows).toHaveLength(4);
    expect(rows[0]!.textContent).toContain("✔ Válida");
    expect(rows[1]!.textContent).toContain("✖ Con error");
    expect(rows[1]!.className).toBe("row--bad");
  });

  it("avisa de las filas vacías ignoradas", async () => {
    await review();
    expect(screen.getByText(/Se ignoraron 1 fila vacía \(fila 5\)/)).toBeTruthy();
  });

  it("el botón dice cuántas filas válidas se importarán", async () => {
    await review();
    expect(screen.getByRole("button", { name: "Importar solo las 2 filas válidas" })).toBeTruthy();
  });

  it("sin errores el botón importa todo", async () => {
    await review({
      "POST /api/events/e1/import/preview": () => ({
        status: 200,
        json: { fileName: "lista.xlsx", report: { ...baseReport, totalRows: 3, validRows: 3, invalidRows: 0, issues: [], emptyRows: [], preview: baseReport.preview.slice(0, 1) } },
      }),
    });
    expect(screen.getByRole("button", { name: "Importar 3 invitados" })).toBeTruthy();
    expect(screen.queryByText("Errores por corregir")).toBeNull();
  });

  it("sin filas válidas no se puede importar", async () => {
    await review({
      "POST /api/events/e1/import/preview": () => ({
        status: 200,
        json: { fileName: "lista.xlsx", report: { ...baseReport, validRows: 0, invalidRows: 4, totalPasses: 0 } },
      }),
    });
    expect((screen.getByRole("button", { name: /Importar solo las 0 filas válidas/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/No hay filas válidas para importar/)).toBeTruthy();
  });

  it("un archivo sin datos lo explica", async () => {
    await review({
      "POST /api/events/e1/import/preview": () => ({
        status: 200,
        json: { fileName: "vacia.xlsx", report: { ...baseReport, totalRows: 0, validRows: 0, invalidRows: 0, totalPasses: 0, issues: [], emptyRows: [], preview: [] } },
      }),
    });
    expect(screen.getByText(/no tiene filas con datos/)).toBeTruthy();
  });

  it("avisa cuando solo se muestran los primeros errores o filas", async () => {
    await review({
      "POST /api/events/e1/import/preview": () => ({
        status: 200,
        json: { fileName: "lista.xlsx", report: { ...baseReport, totalRows: 900, invalidRows: 600, issuesTruncated: true } },
      }),
    });
    expect(screen.getByText(/Se muestran los primeros 2 errores/)).toBeTruthy();
    expect(screen.getByText(/Mostrando las primeras 50 de 900 filas/)).toBeTruthy();
  });

  it("Cancelar descarta el reporte y no importa nada", async () => {
    const calls = await review();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("heading", { name: "3. Revisa y confirma" })).toBeNull();
    expect(calls.some((c) => c.key === "POST /api/events/e1/import")).toBe(false);
    expect(reviewButton().disabled).toBe(true);
  });

  it("muestra el error del servidor cuando el archivo no sirve", async () => {
    await openImport({
      "POST /api/events/e1/import/preview": () => ({ status: 400, json: { error: "No se encontraron las columnas obligatorias: Nombres, Apellidos y Número de pases." } }),
    });
    pick(xlsx());
    fireEvent.click(reviewButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("✖");
    expect(alert.textContent).toContain("columnas obligatorias");
    expect(screen.queryByRole("heading", { name: "3. Revisa y confirma" })).toBeNull();
  });
});

describe("confirmar la importación", () => {
  async function reviewAndImport(over: Routes = {}) {
    const calls = await openImport(over);
    pick(xlsx());
    fireEvent.click(reviewButton());
    fireEvent.click(await screen.findByRole("button", { name: "Importar solo las 2 filas válidas" }));
    return calls;
  }

  it("importa, confirma con texto e icono y ofrece importar otro o volver", async () => {
    const calls = await reviewAndImport();
    const ok = await screen.findByRole("status", { name: "Resultado de la importación" });
    expect(ok.textContent).toContain("✔");
    expect(ok.textContent).toContain("Se importaron 2 invitados (4 pases).");
    expect(ok.textContent).toContain("Se omitieron 2 filas con errores.");
    expect(ok.textContent).toContain("Cada invitado ya tiene su código de 10 dígitos");
    expect(screen.getByRole("link", { name: "Ver códigos y QR" }).getAttribute("href")).toBe("/eventos/e1/codigos");
    const sent = calls.find((c) => c.key === "POST /api/events/e1/import")!.body as FormData;
    expect((sent.get("file") as File).name).toBe("lista.xlsx");
    expect(screen.queryByRole("heading", { name: "3. Revisa y confirma" })).toBeNull();
    expect(screen.getByRole("link", { name: "Volver a eventos" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Importar otro archivo" })).toBeTruthy();
  });

  it("«Importar otro archivo» limpia la pantalla", async () => {
    await reviewAndImport();
    fireEvent.click(await screen.findByRole("button", { name: "Importar otro archivo" }));
    expect(screen.queryByRole("status", { name: "Resultado de la importación" })).toBeNull();
    expect(reviewButton().disabled).toBe(true);
  });

  it("muestra el error si el servidor rechaza la importación", async () => {
    await reviewAndImport({
      "POST /api/events/e1/import": () => ({ status: 400, json: { error: "No hay filas válidas para importar. Corrige el archivo y vuelve a intentarlo." } }),
    });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("No hay filas válidas para importar");
    expect(screen.queryByRole("status", { name: "Resultado de la importación" })).toBeNull();
  });

  it("si la sesión expiró vuelve al ingreso con un aviso", async () => {
    await reviewAndImport({ "POST /api/events/e1/import": () => ({ status: 401, json: { error: "Sesión inválida" } }) });
    expect(await screen.findByText(/Tu sesión expiró/)).toBeTruthy();
  });
});
