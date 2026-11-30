// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { printFile } from "./download";
import { asAdmin, HEALTH_OK, mockServer, renderApp } from "./test-utils";

vi.mock("./download", () => ({ POLL_MS: 10, triggerDownload: vi.fn(), printFile: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const report = (title: string, filters: string[] = []) => ({
  status: 200,
  json: {
    title,
    eventName: "Gala",
    eventInfo: "5 de diciembre · Salón",
    generatedAt: "2026-11-30T14:00:00.000Z",
    filters,
    sections: [{ title: "Ingresaron (300)", columns: [{ header: "Apellidos" }], rows: [["Ejemplo"]], total: 300 }],
  },
});
const routes = {
  ...HEALTH_OK,
  ...asAdmin,
  "GET /api/events/e1/reports/attendance": () => report("Reporte de asistencia"),
  "GET /api/events/e1/reports/history": () => report("Historial de escaneos"),
  "GET /api/events/e1/reports/history?result=NOT_FOUND": () => report("Historial de escaneos", ["Resultado: Código inexistente"]),
};

describe("HU-30 impresión de reportes", () => {
  it("muestra la vista de impresión con evento, fecha de generación y filtros", async () => {
    mockServer(routes);
    renderApp("/eventos/e1/reportes");
    expect(await screen.findByText("Reporte de asistencia")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Gala" })).toBeTruthy();
    expect(screen.getByText(/Generado:/)).toBeTruthy();
    expect(screen.getByText("Filtros: ninguno")).toBeTruthy();
    expect(screen.getByText(/1 de 300; el PDF y el Excel incluyen todos/)).toBeTruthy();
  });

  it("tiene Imprimir, Guardar como PDF y Excel con los filtros aplicados", async () => {
    mockServer(routes);
    renderApp("/eventos/e1/reportes");
    await screen.findByText("Reporte de asistencia");
    fireEvent.change(screen.getByLabelText("Reporte"), { target: { value: "history" } });
    await screen.findByText("Filtros: ninguno");
    fireEvent.change(screen.getByLabelText("Resultado"), { target: { value: "NOT_FOUND" } });
    expect(await screen.findByText("Filtros: Resultado: Código inexistente")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Guardar como PDF" }).getAttribute("href")).toBe("/api/events/e1/reports/history/pdf?result=NOT_FOUND");
    expect(screen.getByRole("link", { name: "Descargar Excel" }).getAttribute("href")).toBe("/api/events/e1/reports/history/xlsx?result=NOT_FOUND");
    fireEvent.click(screen.getByRole("button", { name: "Imprimir" }));
    expect(printFile).toHaveBeenCalledWith("/api/events/e1/reports/history/pdf?result=NOT_FOUND&inline=1");
  });

  it("ofrece los cuatro reportes y muestra errores", async () => {
    mockServer({ ...HEALTH_OK, ...asAdmin, "GET /api/events/e1/reports/attendance": () => ({ status: 404, json: { error: "Evento no encontrado" } }) });
    renderApp("/eventos/e1/reportes");
    expect((await screen.findByRole("alert")).textContent).toContain("Evento no encontrado");
    for (const name of ["Asistencia", "Historial de escaneos", "Listado con códigos", "Resumen del panel"]) expect(screen.getByRole("option", { name })).toBeTruthy();
  });
});
