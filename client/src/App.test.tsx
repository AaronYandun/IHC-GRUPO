// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App, fetchApiState } from "./App";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(impl: () => Promise<Partial<Response>>) {
  vi.stubGlobal("fetch", vi.fn(impl));
}

describe("fetchApiState", () => {
  it("devuelve ok cuando la API y la base responden", async () => {
    const fetcher = (async () => ({ ok: true, json: async () => ({ status: "ok", database: "up" }) })) as unknown as typeof fetch;
    expect(await fetchApiState(fetcher)).toBe("ok");
  });

  it("devuelve degraded cuando la base no está disponible", async () => {
    const fetcher = (async () => ({ ok: false, json: async () => ({ status: "degraded", database: "down" }) })) as unknown as typeof fetch;
    expect(await fetchApiState(fetcher)).toBe("degraded");
  });

  it("devuelve down cuando no hay conexión", async () => {
    const fetcher = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await fetchApiState(fetcher)).toBe("down");
  });
});

describe("<App />", () => {
  it("muestra el título y el estado de conexión con texto e icono", async () => {
    stubFetch(async () => ({ ok: true, json: async () => ({ status: "ok", database: "up" }) }));
    render(<App />);
    expect(screen.getByRole("heading", { name: "QR Eventos" })).toBeTruthy();
    expect(await screen.findByText("Servidor y base de datos funcionando")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("✔");
  });

  it("avisa en español cuando el servidor no responde", async () => {
    stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });
    render(<App />);
    expect(await screen.findByText("No hay conexión con el servidor")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("✖");
  });
});
