// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadPref, savePref, signal } from "./feedback";

const oscillators: { start: ReturnType<typeof vi.fn>; frequency: { value: number }; type: string }[] = [];

class FakeAudio {
  currentTime = 0;
  destination = {};
  createOscillator() {
    const osc = { frequency: { value: 0 }, type: "sine", connect: (n: unknown) => n, start: vi.fn(), stop: vi.fn() };
    oscillators.push(osc);
    return osc;
  }
  createGain() {
    return { gain: { value: 1 }, connect: (n: unknown) => n };
  }
}

beforeEach(() => {
  oscillators.length = 0;
  vi.stubGlobal("AudioContext", FakeAudio);
  Object.defineProperty(navigator, "vibrate", { value: vi.fn(), configurable: true });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("signal", () => {
  it("vibra y suena con un patrón distinto según el resultado", () => {
    signal("ok", true);
    signal("warn", true);
    signal("bad", true);
    const calls = vi.mocked(navigator.vibrate).mock.calls.map((c) => c[0]);
    expect(calls).toEqual([[120], [150, 80, 150], [350, 120, 350]]);
    expect(oscillators.length).toBeGreaterThanOrEqual(4); // 1 + 2 + 1 pitidos
    expect(oscillators[0]!.frequency.value).toBeGreaterThan(oscillators.at(-1)!.frequency.value); // ok agudo, error grave
  });

  it("no hace nada si está desactivado", () => {
    signal("ok", false);
    expect(navigator.vibrate).not.toHaveBeenCalled();
    expect(oscillators).toHaveLength(0);
  });

  it("no falla si el dispositivo no vibra (iPhone) o no tiene audio", () => {
    Object.defineProperty(navigator, "vibrate", { value: undefined, configurable: true });
    vi.stubGlobal("AudioContext", undefined);
    expect(() => signal("ok", true)).not.toThrow();
  });

  it("no falla si el navegador bloquea el audio o la vibración", () => {
    vi.mocked(navigator.vibrate).mockImplementation(() => {
      throw new Error("bloqueado");
    });
    vi.stubGlobal("AudioContext", class { constructor() { throw new Error("sin audio"); } });
    expect(() => signal("bad", true)).not.toThrow();
  });
});

describe("preferencias del dispositivo", () => {
  it("guarda, lee y borra", () => {
    savePref("clave", "valor");
    expect(loadPref("clave")).toBe("valor");
    savePref("clave", null);
    expect(loadPref("clave")).toBeNull();
  });

  it("tolera que el almacenamiento no esté disponible", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("bloqueado"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("bloqueado"); });
    expect(loadPref("x")).toBeNull();
    expect(() => savePref("x", "1")).not.toThrow();
  });
});
