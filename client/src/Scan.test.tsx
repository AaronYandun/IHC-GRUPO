// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScanEvent, ScanOutcome } from "./api";
import { signal } from "./feedback";
import { asAdmin, HEALTH_OK, mockServer, renderApp, staff, type Routes } from "./test-utils";

// La cámara real no existe en las pruebas: se reemplaza por un doble que deja "leer" un QR a mano
const cam = vi.hoisted(() => ({
  onCode: null as null | ((text: string) => void),
  onError: null as null | ((kind: string) => void),
  mounts: 0,
}));
vi.mock("./QrScanner", async () => {
  const React = await import("react");
  return {
    QrScanner: (p: { onCode: (t: string) => void; onError: (k: string) => void }) => {
      cam.onCode = p.onCode;
      cam.onError = p.onError;
      React.useEffect(() => {
        cam.mounts++;
      }, []);
      return React.createElement("div", { "data-testid": "camera" });
    },
  };
});
vi.mock("./feedback", async (importOriginal) => ({ ...(await importOriginal<typeof import("./feedback")>()), signal: vi.fn() }));

beforeEach(() => {
  localStorage.clear();
  cam.onCode = null;
  cam.onError = null;
  cam.mounts = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(signal).mockClear();
});

const gala: ScanEvent = { id: "e1", name: "Gala Aniversario", date: "2026-12-05T19:00:00.000Z", venue: "Salón Imbabura" };
const feria: ScanEvent = { id: "e2", name: "Feria de Verano", date: "2026-07-01T15:00:00.000Z", venue: "Coliseo" };

const asStaff: Routes = { "GET /api/auth/me": () => ({ status: 200, json: { user: staff } }) };
const outcome = (o: ScanOutcome) => ({ status: 200, json: o });
const valid: ScanOutcome = { result: "VALID", message: "Ingreso permitido", guest: { firstName: "Ana", lastName: "Ejemplo", passesRemaining: 2, passesTotal: 3 } };

const routes = (over: Routes = {}, events: ScanEvent[] = [gala, feria]): Routes => ({
  ...HEALTH_OK,
  ...asStaff,
  "GET /api/scan/events": () => ({ status: 200, json: { events } }),
  "POST /api/scan": () => outcome(valid),
  ...over,
});

/** Abre la pantalla del Staff, elige el evento y deja listo el escáner. */
async function openScanner(over: Routes = {}) {
  localStorage.removeItem("qr.scan.eventId"); // sin evento recordado: se elige a mano
  const calls = mockServer(routes(over));
  renderApp("/");
  fireEvent.click(await screen.findByRole("button", { name: /Gala Aniversario/ }));
  await screen.findByTestId("camera");
  return calls;
}

const type = (digits: string) => fireEvent.change(screen.getByLabelText("Código de 10 dígitos"), { target: { value: digits } });
const submitManual = () => fireEvent.click(screen.getByRole("button", { name: "Validar código" }));
const scanBodies = (calls: { key: string; body: unknown }[]) => calls.filter((c) => c.key === "POST /api/scan").map((c) => c.body);

describe("HU-14 selección de evento", () => {
  it("el Staff elige entre los eventos activos antes de escanear", async () => {
    mockServer(routes());
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Verificación de ingreso" })).toBeTruthy();
    expect(await screen.findByRole("heading", { name: "¿A qué evento das ingreso?" })).toBeTruthy();
    const button = screen.getByRole("button", { name: /Gala Aniversario/ });
    expect(within(button).getByText("Salón Imbabura")).toBeTruthy();
    expect(within(button).getByText(/2026/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Feria de Verano/ })).toBeTruthy();
    expect(screen.queryByTestId("camera")).toBeNull(); // sin evento no hay cámara
  });

  it("sin eventos activos lo explica", async () => {
    mockServer(routes({}, []));
    renderApp("/");
    expect(await screen.findByText(/No hay eventos activos/)).toBeTruthy();
  });

  it("al elegir el evento se muestra el escáner con su nombre y se puede cambiar", async () => {
    await openScanner();
    expect(screen.getByText("Gala Aniversario")).toBeTruthy();
    expect(screen.getByLabelText("Código de 10 dígitos")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cambiar evento" }));
    expect(await screen.findByRole("heading", { name: "¿A qué evento das ingreso?" })).toBeTruthy();
  });

  it("recuerda el evento elegido; si ya no está activo vuelve a pedir uno", async () => {
    localStorage.setItem("qr.scan.eventId", "e1");
    mockServer(routes());
    renderApp("/");
    expect(await screen.findByTestId("camera")).toBeTruthy();
    cleanup();

    localStorage.setItem("qr.scan.eventId", "evento-que-ya-no-existe");
    mockServer(routes());
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "¿A qué evento das ingreso?" })).toBeTruthy();
    expect(screen.queryByTestId("camera")).toBeNull();
  });

  it("si no se puede cargar la lista muestra el error y permite reintentar", async () => {
    let fail = true;
    mockServer(routes({ "GET /api/scan/events": () => (fail ? { status: 500, json: { error: "Error interno del servidor" } } : { status: 200, json: { events: [gala] } }) }));
    renderApp("/");
    expect((await screen.findByRole("alert")).textContent).toContain("Error interno");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("button", { name: /Gala Aniversario/ })).toBeTruthy();
  });

  it("el administrador también puede escanear desde «Escanear»", async () => {
    mockServer(routes({ ...asAdmin }));
    renderApp("/escanear");
    expect(await screen.findByRole("heading", { name: "¿A qué evento das ingreso?" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Escanear" })).toBeTruthy();
  });
});

describe("HU-16 ingreso manual del código", () => {
  it("solo acepta dígitos: descarta letras, espacios y guiones, también al pegar", async () => {
    await openScanner();
    const input = screen.getByLabelText("Código de 10 dígitos") as HTMLInputElement;
    type("abc");
    expect(input.value).toBe("");
    type("0012 345-678abc");
    expect(input.value).toBe("0012345678");
    type("00123456789999");
    expect(input.value).toBe("0012345678"); // máximo 10
  });

  it("conserva los ceros a la izquierda y los trata como texto", async () => {
    const calls = await openScanner();
    type("0000012345");
    submitManual();
    await screen.findByRole("alertdialog");
    expect(scanBodies(calls)).toEqual([{ eventId: "e1", code: "0000012345", confirmDuplicate: false }]);
  });

  it("el botón se habilita solo con 10 dígitos y el contador avisa cuántos faltan", async () => {
    await openScanner();
    const button = screen.getByRole("button", { name: "Validar código" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText("0 de 10 dígitos")).toBeTruthy();
    type("123456789");
    expect(screen.getByText("9 de 10 dígitos")).toBeTruthy();
    expect(button.disabled).toBe(true);
    type("1234567890");
    expect(screen.getByText("Listo para validar")).toBeTruthy();
    expect(button.disabled).toBe(false);
  });

  it("no envía nada con menos de 10 dígitos (Enter incluido)", async () => {
    const calls = await openScanner();
    type("12345");
    fireEvent.submit(screen.getByLabelText("Código de 10 dígitos").closest("form")!);
    await new Promise((r) => setTimeout(r, 30));
    expect(scanBodies(calls)).toEqual([]);
  });
});

describe("HU-17 resultado claro y visual", () => {
  async function scanManual(over: Routes = {}, code = "1234567890") {
    const calls = await openScanner(over);
    type(code);
    submitManual();
    const dialog = await screen.findByRole("alertdialog");
    return { calls, dialog };
  }

  it("válido: verde con icono ✔, texto, nombre y pases restantes", async () => {
    const { dialog } = await scanManual();
    expect(dialog.className).toContain("result--ok");
    expect(dialog.textContent).toContain("✔");
    expect(within(dialog).getByRole("heading", { name: "Ingreso permitido" })).toBeTruthy();
    expect(within(dialog).getByText("Ana Ejemplo")).toBeTruthy();
    expect(within(dialog).getByText("Pases restantes: 2 de 3")).toBeTruthy();
  });

  it.each([
    ["NO_PASSES", "Pases agotados", { guest: { firstName: "Luis", lastName: "Agotado", passesRemaining: 0, passesTotal: 1 } }],
    ["NOT_FOUND", "El código no existe", {}],
    ["INVALID", "El QR no es un código de entrada válido", {}],
    ["WRONG_EVENT", "Este código pertenece a otro evento", {}],
    ["REVOKED", "Código revocado o invitado desactivado", { guest: { firstName: "Rosa", lastName: "Revocada", passesRemaining: 3, passesTotal: 3 } }],
  ] as const)("%s: rojo con icono ✖ y el motivo «%s»", async (result, message, extra) => {
    const { dialog } = await scanManual({ "POST /api/scan": () => outcome({ result, message, ...extra } as ScanOutcome) });
    expect(dialog.className).toContain("result--bad");
    expect(dialog.textContent).toContain("✖");
    expect(within(dialog).getByRole("heading", { name: message })).toBeTruthy();
  });

  it("«Pases agotados» muestra a quién corresponde", async () => {
    const { dialog } = await scanManual({
      "POST /api/scan": () => outcome({ result: "NO_PASSES", message: "Pases agotados", guest: { firstName: "Luis", lastName: "Agotado", passesRemaining: 0, passesTotal: 1 } }),
    });
    expect(within(dialog).getByText("Luis Agotado")).toBeTruthy();
    expect(within(dialog).getByText("Pases restantes: 0 de 1")).toBeTruthy();
  });

  it("el resultado se anuncia a lectores de pantalla y el botón «Siguiente» queda enfocado", async () => {
    const { dialog } = await scanManual();
    expect(dialog.getAttribute("aria-live")).toBe("assertive");
    // El foco se pone justo después de dibujar el resultado: se espera a que ocurra
    await waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Siguiente" })));
  });

  it("«Siguiente» cierra el resultado y deja el campo limpio para el próximo", async () => {
    await scanManual();
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect((screen.getByLabelText("Código de 10 dígitos") as HTMLInputElement).value).toBe("");
  });

  it("si no hay conexión lo dice con claridad y sin dar por válido el ingreso", async () => {
    await openScanner();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    type("1234567890");
    submitManual();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.className).toContain("result--bad");
    expect(dialog.textContent).toContain("Sin conexión: no se registró el ingreso");
    expect(dialog.textContent).not.toContain("Ingreso permitido");
  });

  it("si el evento dejó de estar activo muestra el aviso del servidor en rojo", async () => {
    const { dialog } = await scanManual({ "POST /api/scan": () => ({ status: 409, json: { error: "Este evento no está activo. Elige otro evento." } }) });
    expect(dialog.className).toContain("result--bad");
    expect(dialog.textContent).toContain("Este evento no está activo");
  });

  it("si la sesión expiró vuelve al ingreso con un aviso", async () => {
    await openScanner({ "POST /api/scan": () => ({ status: 401, json: { error: "Sesión inválida" } }) });
    type("1234567890");
    submitManual();
    expect(await screen.findByText(/Tu sesión expiró/)).toBeTruthy();
  });
});

describe("HU-20 «ya escaneado»", () => {
  const duplicate: ScanOutcome = {
    result: "DUPLICATE",
    message: "Ya escaneado",
    guest: { firstName: "Ana", lastName: "Ejemplo", passesRemaining: 2, passesTotal: 3 },
    secondsAgo: 3,
    canConfirm: true,
  };

  async function openDuplicate(extra: Routes = {}) {
    const calls = await openScanner({ "POST /api/scan": () => outcome(duplicate), ...extra });
    type("1234567890");
    submitManual();
    return { calls, dialog: await screen.findByRole("alertdialog") };
  }

  it("advierte en amarillo con icono «!», dice hace cuánto y que aún no se descontó", async () => {
    const { dialog } = await openDuplicate();
    expect(dialog.className).toContain("result--warn");
    expect(dialog.textContent).toContain("!");
    expect(within(dialog).getByRole("heading", { name: "Ya escaneado" })).toBeTruthy();
    expect(dialog.textContent).toContain("hace 3 s");
    expect(dialog.textContent).toContain("No se descontó ningún pase todavía");
    expect(within(dialog).getByText("Pases restantes: 2 de 3")).toBeTruthy();
  });

  it("«Registrar otro ingreso» confirma y descuenta; el segundo envío lleva confirmDuplicate", async () => {
    let calls = 0;
    const { calls: log } = await openDuplicate({ "POST /api/scan": () => outcome(++calls === 1 ? duplicate : { ...valid, guest: { ...valid.guest!, passesRemaining: 1 } }) });
    fireEvent.click(screen.getByRole("button", { name: "Registrar otro ingreso" }));
    const dialog = await screen.findByText("Pases restantes: 1 de 3");
    expect(dialog.closest("[role=alertdialog]")!.className).toContain("result--ok");
    expect(scanBodies(log)).toEqual([
      { eventId: "e1", code: "1234567890", confirmDuplicate: false },
      { eventId: "e1", code: "1234567890", confirmDuplicate: true },
    ]);
  });

  it("«Cancelar» cierra sin enviar nada más", async () => {
    const { calls } = await openDuplicate();
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(scanBodies(calls)).toHaveLength(1);
  });

  it("los demás resultados no ofrecen registrar otro ingreso", async () => {
    await openScanner();
    type("1234567890");
    submitManual();
    await screen.findByRole("alertdialog");
    expect(screen.queryByRole("button", { name: "Registrar otro ingreso" })).toBeNull();
  });
});

describe("HU-15 escaneo con la cámara", () => {
  it("un QR leído por la cámara se valida y muestra el resultado", async () => {
    const calls = await openScanner();
    cam.onCode!("0012345678");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Ingreso permitido");
    expect(scanBodies(calls)).toEqual([{ eventId: "e1", code: "0012345678", confirmDuplicate: false }]);
  });

  it("la cámara lee el mismo QR muchas veces por segundo: solo se valida una vez", async () => {
    const calls = await openScanner();
    for (let i = 0; i < 8; i++) cam.onCode!("1234567890");
    await screen.findByRole("alertdialog");
    for (let i = 0; i < 8; i++) cam.onCode!("1234567890"); // con el resultado abierto
    await new Promise((r) => setTimeout(r, 30));
    expect(scanBodies(calls)).toHaveLength(1);
  });

  it("tras cerrar el resultado ignora un instante el mismo QR, pero acepta uno distinto", async () => {
    const calls = await openScanner();
    cam.onCode!("1234567890");
    await screen.findByRole("alertdialog");
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    cam.onCode!("1234567890"); // sigue frente a la cámara
    await new Promise((r) => setTimeout(r, 30));
    expect(scanBodies(calls)).toHaveLength(1);
    cam.onCode!("5555555555"); // otra persona
    await screen.findByRole("alertdialog");
    expect(scanBodies(calls)).toHaveLength(2);
  });

  it("un QR que no es un código (por ejemplo una URL) se envía tal cual y el servidor lo rechaza", async () => {
    const calls = await openScanner({ "POST /api/scan": () => outcome({ result: "INVALID", message: "El QR no es un código de entrada válido" }) });
    cam.onCode!("https://ejemplo.test/promo");
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("El QR no es un código de entrada válido");
    expect(scanBodies(calls)).toEqual([{ eventId: "e1", code: "https://ejemplo.test/promo", confirmDuplicate: false }]);
  });

  it("si se deniega el permiso explica cómo activarlo, ofrece reintentar y deja el ingreso manual", async () => {
    await openScanner();
    cam.onError!("denied");
    const alert = await screen.findByText("La cámara no está disponible");
    expect(alert.closest("[role=alert]")!.textContent).toMatch(/permite la cámara/);
    expect(screen.queryByTestId("camera")).toBeNull();
    expect(screen.getByLabelText("Código de 10 dígitos")).toBeTruthy(); // sigue habiendo ingreso manual
    const before = cam.mounts;
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByTestId("camera")).toBeTruthy();
    expect(cam.mounts).toBe(before + 1);
  });

  it("sin conexión segura explica que se necesita HTTPS y no ofrece reintentar", async () => {
    await openScanner();
    cam.onError!("insecure");
    expect((await screen.findByText(/HTTPS\) o en localhost/)).textContent).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    expect(screen.getByLabelText("Código de 10 dígitos")).toBeTruthy();
  });

  it.each([
    ["notfound", /ninguna cámara/],
    ["busy", /en uso/],
    ["other", /No se pudo iniciar la cámara/],
  ])("explica el error de cámara «%s»", async (kind, text) => {
    await openScanner();
    cam.onError!(kind);
    expect((await screen.findByText(text)).textContent).toBeTruthy();
  });
});

describe("sonido y vibración opcionales (HU-17)", () => {
  it("cada resultado usa su tono: ok, advertencia o error", async () => {
    await openScanner({ "POST /api/scan": () => outcome(valid) });
    cam.onCode!("1111111111");
    await screen.findByRole("alertdialog");
    expect(signal).toHaveBeenLastCalledWith("ok", true);
  });

  it("una advertencia y un rechazo suenan distinto", async () => {
    await openScanner({ "POST /api/scan": () => outcome({ result: "DUPLICATE", message: "Ya escaneado", secondsAgo: 1, canConfirm: true }) });
    cam.onCode!("1111111111");
    await screen.findByRole("alertdialog");
    expect(signal).toHaveBeenLastCalledWith("warn", true);
    cleanup();

    await openScanner({ "POST /api/scan": () => outcome({ result: "NOT_FOUND", message: "El código no existe" }) });
    cam.onCode!("2222222222");
    await screen.findByRole("alertdialog");
    expect(signal).toHaveBeenLastCalledWith("bad", true);
  });

  it("se puede desactivar y la preferencia se recuerda", async () => {
    await openScanner();
    const toggle = screen.getByLabelText("Sonido y vibración") as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    expect(localStorage.getItem("qr.scan.sound")).toBe("off");
    cam.onCode!("1111111111");
    await screen.findByRole("alertdialog");
    expect(signal).toHaveBeenLastCalledWith("ok", false);
    cleanup();

    await openScanner();
    await waitFor(() => expect((screen.getByLabelText("Sonido y vibración") as HTMLInputElement).checked).toBe(false));
  });
});
