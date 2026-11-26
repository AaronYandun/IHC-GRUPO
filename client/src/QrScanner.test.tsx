// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyCameraError, QrScanner } from "./QrScanner";

// Cámara falsa: registra cada instancia y deja controlar si arranca o falla
const h5 = vi.hoisted(() => ({
  instances: [] as Array<{
    id: string;
    config: Record<string, unknown>;
    isScanning: boolean;
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
    success: ((text: string) => void) | null;
  }>,
  startError: null as unknown,
}));
vi.mock("html5-qrcode", () => ({
  Html5QrcodeSupportedFormats: { QR_CODE: 0 },
  Html5Qrcode: class {
    id: string;
    config: Record<string, unknown>;
    isScanning = false;
    success: ((text: string) => void) | null = null;
    constructor(id: string, config: Record<string, unknown>) {
      this.id = id;
      this.config = config;
      h5.instances.push(this);
    }
    start = vi.fn(async (_camera: unknown, _cfg: unknown, onSuccess: (t: string) => void) => {
      if (h5.startError) throw h5.startError;
      this.isScanning = true;
      this.success = onSuccess;
      return null;
    });
    stop = vi.fn(async () => {
      this.isScanning = false;
    });
    clear = vi.fn();
  },
}));

const setSecure = (secure: boolean) => {
  Object.defineProperty(window, "isSecureContext", { value: secure, configurable: true });
  Object.defineProperty(navigator, "mediaDevices", { value: secure ? { getUserMedia: vi.fn() } : undefined, configurable: true });
};

beforeEach(() => {
  h5.instances.length = 0;
  h5.startError = null;
  setSecure(true);
});
afterEach(cleanup);

describe("classifyCameraError", () => {
  it.each([
    [{ name: "NotAllowedError" }, "denied"],
    [new Error("Permission denied"), "denied"],
    [{ name: "NotFoundError" }, "notfound"],
    ["Requested device not found", "notfound"],
    [{ name: "NotReadableError" }, "busy"],
    [new Error("Could not start video source"), "busy"],
    [new Error("algo raro"), "other"],
    [null, "other"],
  ])("%j → %s", (err, kind) => {
    expect(classifyCameraError(err)).toBe(kind);
  });
});

describe("QrScanner", () => {
  it("arranca la cámara trasera, solo para códigos QR, y entrega cada texto leído", async () => {
    const onCode = vi.fn();
    render(<QrScanner onCode={onCode} onError={vi.fn()} />);
    await vi.waitFor(() => expect(h5.instances[0]?.start).toHaveBeenCalled());
    const cam = h5.instances[0]!;
    expect(cam.config).toMatchObject({ formatsToSupport: [0], verbose: false });
    expect(cam.start.mock.calls[0]![0]).toEqual({ facingMode: "environment" });
    expect(cam.start.mock.calls[0]![1]).toMatchObject({ fps: 10 });

    cam.success!("0012345678");
    expect(onCode).toHaveBeenCalledWith("0012345678");
  });

  it("al desmontarse apaga y libera la cámara", async () => {
    const { unmount } = render(<QrScanner onCode={vi.fn()} onError={vi.fn()} />);
    await vi.waitFor(() => expect(h5.instances[0]?.isScanning).toBe(true));
    unmount();
    const cam = h5.instances[0]!;
    await vi.waitFor(() => expect(cam.stop).toHaveBeenCalled());
    await vi.waitFor(() => expect(cam.clear).toHaveBeenCalled());
  });

  it("si se desmonta antes de que la cámara termine de arrancar no deja errores sin atender", async () => {
    const { unmount } = render(<QrScanner onCode={vi.fn()} onError={vi.fn()} />);
    unmount(); // inmediatamente
    await new Promise((r) => setTimeout(r, 20));
    expect(h5.instances[0]!.clear).toHaveBeenCalled();
  });

  it.each([
    [{ name: "NotAllowedError", message: "Permission denied" }, "denied"],
    [{ name: "NotFoundError" }, "notfound"],
    [{ name: "NotReadableError" }, "busy"],
    [new Error("fallo desconocido"), "other"],
  ])("traduce el error de arranque %j a «%s»", async (error, kind) => {
    h5.startError = error;
    const onError = vi.fn();
    render(<QrScanner onCode={vi.fn()} onError={onError} />);
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(kind));
  });

  it("sin conexión segura (HTTP) ni siquiera intenta abrir la cámara y avisa", () => {
    setSecure(false);
    const onError = vi.fn();
    render(<QrScanner onCode={vi.fn()} onError={onError} />);
    expect(onError).toHaveBeenCalledWith("insecure");
    expect(h5.instances).toHaveLength(0);
  });
});
