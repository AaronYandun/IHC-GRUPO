// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EventItem, GuestItem, GuestList } from "./api";
import { asAdmin, HEALTH_OK, mockServer, renderApp, type Routes } from "./test-utils";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const gala: EventItem = { id: "e1", name: "Gala Aniversario", date: "2026-12-05T19:00:00.000Z", venue: "Salón Imbabura", status: "ACTIVE", guestCount: 2 };
const viejo: EventItem = { ...gala, id: "e3", name: "Feria 2025", status: "ARCHIVED" };

const ana: GuestItem = {
  id: "g1", eventId: "e1", firstName: "Ana", lastName: "Ejemplo", email: "ana@correo.test", phone: "0990000001",
  code: "0012345678", totalPasses: 3, remainingPasses: 3, active: true, entered: false, qrGeneratedAt: null, printCount: 0, pendingPrint: true, lastPrintedAt: null, lastPrintedBy: null, emailStatus: null, lastEmailAt: null,
};
const luis: GuestItem = {
  ...ana, id: "g2", firstName: "Luis", lastName: "Prueba", email: null, phone: null,
  code: "4829105736", totalPasses: 2, remainingPasses: 1, entered: true,
};

const list = (guests: GuestItem[], over: Partial<GuestList> = {}): { status: number; json: GuestList } => ({
  status: 200,
  json: {
    guests,
    page: 1,
    pageSize: 20,
    total: guests.length,
    summary: {
      total: guests.length,
      withCode: guests.length,
      withQr: 0,
      entered: guests.filter((g) => g.entered).length,
      inactive: guests.filter((g) => !g.active).length,
      unprinted: guests.filter((g) => g.pendingPrint).length,
    },
    ...over,
  },
});

const LIST = "GET /api/events/e1/guests?page=1&pageSize=20";
const routes = (over: Routes = {}): Routes => ({
  ...HEALTH_OK,
  ...asAdmin,
  "GET /api/events": () => ({ status: 200, json: { events: [gala] } }),
  "GET /api/events/e1": () => ({ status: 200, json: { event: gala } }),
  [LIST]: () => list([ana, luis]),
  ...over,
});

async function openGuests(over: Routes = {}) {
  const calls = mockServer(routes(over));
  renderApp("/eventos/e1/invitados");
  await screen.findByText("Evento: Gala Aniversario");
  await screen.findByText("Ejemplo, Ana");
  return calls;
}

const card = (name: string) => screen.getByText(name).closest("li")!;
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const keys = (calls: { key: string }[], method: string) => calls.filter((c) => c.key.startsWith(method)).map((c) => c.key);

describe("acceso desde la lista de eventos", () => {
  it("todos los eventos, incluso los archivados, ofrecen «Invitados»", async () => {
    mockServer(routes({ "GET /api/events?status=ARCHIVED": () => ({ status: 200, json: { events: [viejo] } }) }));
    renderApp("/eventos");
    expect((await screen.findByRole("link", { name: "Invitados de Gala Aniversario" })).getAttribute("href")).toBe("/eventos/e1/invitados");
    fireEvent.click(screen.getByRole("button", { name: "Archivados" }));
    expect(await screen.findByRole("link", { name: "Invitados de Feria 2025" })).toBeTruthy();
  });
});

describe("HU-07 listado de invitados", () => {
  it("muestra nombre, código completo, contacto, pases y estado con texto e icono", async () => {
    await openGuests();
    const c = within(card("Ejemplo, Ana"));
    expect(c.getByText("0012345678")).toBeTruthy();
    expect(c.getByText("ana@correo.test · 0990000001")).toBeTruthy();
    expect(card("Ejemplo, Ana").textContent).toContain("Pases disponibles: 3 de 3");
    expect(c.getByText("✔ Activo")).toBeTruthy();
    expect(c.getByText("○ Sin ingresar")).toBeTruthy();
    expect(within(card("Prueba, Luis")).getByText("✔ Ya ingresó")).toBeTruthy();
  });

  it("resume cuántos hay, cuántos ingresaron y cuántos faltan", async () => {
    await openGuests();
    const summary = screen.getByRole("list", { name: "Resumen de invitados" });
    expect(within(summary).getByText("invitados").previousElementSibling!.textContent).toBe("2");
    expect(within(summary).getByText("ya ingresaron").previousElementSibling!.textContent).toBe("1");
    expect(within(summary).getByText("sin ingresar").previousElementSibling!.textContent).toBe("1");
    expect(within(summary).getByText("inactivos").previousElementSibling!.textContent).toBe("0");
  });

  it("a quien ya ingresó no se le puede eliminar (solo desactivar)", async () => {
    await openGuests();
    expect(screen.queryByRole("button", { name: "Eliminar a Luis Prueba" })).toBeNull();
    expect(within(card("Prueba, Luis")).getByText("Ya ingresó: no se puede eliminar.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Desactivar a Luis Prueba" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Eliminar a Ana Ejemplo" })).toBeTruthy();
  });

  it("eliminar pide confirmación y «Cancelar» no borra nada", async () => {
    const calls = await openGuests();
    fireEvent.click(screen.getByRole("button", { name: "Eliminar a Ana Ejemplo" }));
    const dialog = screen.getByRole("alertdialog", { name: "Confirmar eliminación de Ana Ejemplo" });
    expect(dialog.textContent).toContain("no se puede deshacer");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(keys(calls, "DELETE")).toEqual([]);
  });

  it("al confirmar elimina, avisa y recarga la lista", async () => {
    let deleted = false;
    const calls = await openGuests({
      [LIST]: () => (deleted ? list([luis]) : list([ana, luis])),
      "DELETE /api/guests/g1": () => {
        deleted = true;
        return { status: 204 };
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar a Ana Ejemplo" }));
    fireEvent.click(screen.getByRole("button", { name: "Sí, eliminar" }));
    const ok = await screen.findByText("Se eliminó a Ana Ejemplo.");
    expect(ok.textContent).toContain("✔");
    expect(screen.queryByText("Ejemplo, Ana")).toBeNull();
    expect(keys(calls, "DELETE")).toEqual(["DELETE /api/guests/g1"]);
  });

  it("si acaba de ingresar, muestra por qué no se pudo eliminar y actualiza la lista", async () => {
    let entered = false;
    await openGuests({
      [LIST]: () => list([entered ? { ...ana, entered: true, remainingPasses: 2 } : ana]),
      "DELETE /api/guests/g1": () => {
        entered = true;
        return { status: 409, json: { error: "Este invitado ya ingresó: no se puede eliminar. Puedes desactivarlo." } };
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Eliminar a Ana Ejemplo" }));
    fireEvent.click(screen.getByRole("button", { name: "Sí, eliminar" }));
    expect((await screen.findByRole("alert")).textContent).toContain("ya ingresó");
    expect(await screen.findByText("✔ Ya ingresó")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Eliminar a Ana Ejemplo" })).toBeNull();
  });

  it("desactiva y reactiva, explicando el efecto", async () => {
    let active = true;
    const calls = await openGuests({
      [LIST]: () => list([{ ...ana, active }]),
      "PATCH /api/guests/g1": (body) => {
        active = (body as { active: boolean }).active;
        return { status: 200, json: { guest: { ...ana, active } } };
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Desactivar a Ana Ejemplo" }));
    expect(await screen.findByText(/su código ya no permite ingresar/)).toBeTruthy();
    expect(await screen.findByText("✖ Inactivo")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Activar a Ana Ejemplo" }));
    expect(await screen.findByText("Se activó a Ana Ejemplo.")).toBeTruthy();
    expect(calls.filter((c) => c.key === "PATCH /api/guests/g1").map((c) => c.body)).toEqual([{ active: false }, { active: true }]);
  });

  it("busca una sola vez cuando se deja de escribir y muestra cuántos resultados hay", async () => {
    const calls = await openGuests({
      "GET /api/events/e1/guests?page=1&pageSize=20&q=pe%C3%B1a": () => list([luis], { summary: { total: 2, withCode: 2, withQr: 0, entered: 1, inactive: 0, unprinted: 0 } }),
    });
    for (const partial of ["p", "pe", "peñ", "peña"]) type(/Buscar por nombre/, partial);
    expect(await screen.findByText("1 resultado")).toBeTruthy();
    expect(screen.queryByText("Ejemplo, Ana")).toBeNull();
    const searches = keys(calls, "GET").filter((k) => k.includes("q="));
    expect(searches).toEqual(["GET /api/events/e1/guests?page=1&pageSize=20&q=pe%C3%B1a"]);
  });

  it("sin coincidencias lo dice", async () => {
    await openGuests({ "GET /api/events/e1/guests?page=1&pageSize=20&q=zzz": () => list([], { summary: { total: 2, withCode: 2, withQr: 0, entered: 1, inactive: 0, unprinted: 0 } }) });
    type(/Buscar por nombre/, "zzz");
    expect(await screen.findByText("Ningún invitado coincide con la búsqueda.")).toBeTruthy();
  });

  it.each([
    ["entered", "Ya ingresaron"],
    ["not_entered", "No han ingresado"],
    ["inactive", "Inactivos"],
  ])("filtra por %s", async (value, label) => {
    const key = `GET /api/events/e1/guests?page=1&pageSize=20&status=${value}`;
    const calls = await openGuests({ [key]: () => list([luis]) });
    expect(screen.getByRole("option", { name: label })).toBeTruthy();
    type("Mostrar", value);
    expect(await screen.findByText("1 resultado")).toBeTruthy();
    expect(keys(calls, "GET")).toContain(key);
  });

  it("pagina de 20 en 20 y retrocede si la página queda vacía", async () => {
    let removed = false;
    const full = { total: 21, summary: { total: 21, withCode: 21, withQr: 0, entered: 0, inactive: 0, unprinted: 0 } };
    await openGuests({
      [LIST]: () => list([ana], removed ? {} : full),
      "GET /api/events/e1/guests?page=2&pageSize=20": () => (removed ? list([], { page: 2 }) : list([{ ...ana, id: "g9", firstName: "Zoe", lastName: "Ultima" }], { ...full, page: 2 })),
      "DELETE /api/guests/g9": () => {
        removed = true;
        return { status: 204 };
      },
    });
    expect(screen.getByText("Página 1 de 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    await screen.findByText("Ultima, Zoe");
    fireEvent.click(screen.getByRole("button", { name: "Eliminar a Zoe Ultima" }));
    fireEvent.click(screen.getByRole("button", { name: "Sí, eliminar" }));
    expect(await screen.findByText("Ejemplo, Ana")).toBeTruthy();
    expect(screen.queryByText("Ultima, Zoe")).toBeNull();
  });

  it("un evento sin invitados invita a agregar o importar", async () => {
    mockServer(routes({ [LIST]: () => list([]) }));
    renderApp("/eventos/e1/invitados");
    expect(await screen.findByText(/todavía no tiene invitados/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Agregar invitado" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Importar lista" })).toBeTruthy();
  });

  it("un evento archivado es de solo lectura pero se puede exportar", async () => {
    mockServer(routes({ "GET /api/events/e3": () => ({ status: 200, json: { event: viejo } }), "GET /api/events/e3/guests?page=1&pageSize=20": () => list([ana]) }));
    renderApp("/eventos/e3/invitados");
    await screen.findByText("Ejemplo, Ana");
    expect(screen.getByText(/El evento está archivado/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Agregar invitado" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Editar a/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Eliminar a|Desactivar a/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Exportar a Excel" }).getAttribute("href")).toBe("/api/events/e3/export.xlsx");
  });

  it("si la lista no se puede cargar lo dice, en vez de quedarse cargando", async () => {
    mockServer(routes({ [LIST]: () => ({ status: 500, json: { error: "Error interno del servidor" } }) }));
    renderApp("/eventos/e1/invitados");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("✖");
    expect(alert.textContent).toContain("Error interno del servidor");
    expect(screen.queryByText("Cargando…")).toBeNull();
    expect(screen.getByRole("link", { name: "Volver a eventos" })).toBeTruthy();
  });

  it("si la sesión expiró vuelve al ingreso con un aviso", async () => {
    mockServer(routes({ [LIST]: () => ({ status: 401, json: { error: "Sesión inválida" } }) }));
    renderApp("/eventos/e1/invitados");
    expect(await screen.findByText(/Tu sesión expiró/)).toBeTruthy();
  });
});

describe("HU-11 exportar a Excel", () => {
  it("ofrece la descarga del listado", async () => {
    await openGuests();
    const link = screen.getByRole("link", { name: "Exportar a Excel" });
    expect(link.getAttribute("href")).toBe("/api/events/e1/export.xlsx");
    expect(link.hasAttribute("download")).toBe(true);
  });
});

describe("HU-07 agregar un invitado", () => {
  async function openNew(over: Routes = {}) {
    const calls = mockServer(routes(over));
    renderApp("/eventos/e1/invitados/nuevo");
    await screen.findByRole("heading", { name: "Agregar invitado" });
    await screen.findByLabelText("Nombres");
    return calls;
  }
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Agregar invitado" }));

  it("envía los datos y vuelve a la lista mostrando el código asignado", async () => {
    const calls = await openNew({ "POST /api/events/e1/guests": () => ({ status: 201, json: { guest: { ...ana, firstName: "Eva", lastName: "Nueva", code: "0000054321" } } }) });
    type("Nombres", "Eva");
    type("Apellidos", "Nueva");
    type("Correo (opcional)", "eva@correo.test");
    type("Número de pases", "4");
    submit();
    const ok = await screen.findByText(/Se agregó a Eva Nueva. Su código es 0000054321/);
    expect(ok.textContent).toContain("✔");
    expect(screen.getByRole("heading", { name: "Invitados" })).toBeTruthy();
    expect(calls.find((c) => c.key === "POST /api/events/e1/guests")?.body).toEqual({
      firstName: "Eva", lastName: "Nueva", email: "eva@correo.test", phone: "", passes: 4,
    });
  });

  it("empieza con 1 pase", async () => {
    await openNew();
    expect((screen.getByLabelText("Número de pases") as HTMLInputElement).value).toBe("1");
  });

  it.each(["", "abc", "1.5", "-2"])("no envía si los pases son %j", async (value) => {
    const calls = await openNew();
    type("Número de pases", value);
    submit();
    expect((await screen.findByRole("alert")).textContent).toContain("número entero");
    expect(keys(calls, "POST")).toEqual([]);
  });

  it("muestra el error del servidor y conserva lo escrito", async () => {
    await openNew({ "POST /api/events/e1/guests": () => ({ status: 409, json: { error: "Ese correo ya está registrado en este evento." } }) });
    type("Nombres", "Eva");
    submit();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("✖");
    expect(alert.textContent).toContain("Ese correo ya está registrado");
    expect((screen.getByLabelText("Nombres") as HTMLInputElement).value).toBe("Eva");
  });

  it("«Cancelar» vuelve sin guardar", async () => {
    const calls = await openNew();
    fireEvent.click(screen.getByRole("link", { name: "Cancelar" }));
    expect(await screen.findByRole("heading", { name: "Invitados" })).toBeTruthy();
    expect(keys(calls, "POST")).toEqual([]);
  });

  it("no permite agregar en un evento archivado", async () => {
    mockServer(routes({ "GET /api/events/e3": () => ({ status: 200, json: { event: viejo } }) }));
    renderApp("/eventos/e3/invitados/nuevo");
    expect(await screen.findByText(/Este evento está archivado/)).toBeTruthy();
    expect(screen.queryByLabelText("Nombres")).toBeNull();
  });
});

describe("HU-07 editar un invitado", () => {
  const editRoutes = (guest: GuestItem = luis): Routes => ({
    "GET /api/guests/g2": () => ({ status: 200, json: { guest } }),
    "PATCH /api/guests/g2": () => ({ status: 200, json: { guest } }),
  });

  it("carga sus datos, muestra el código que no cambia y los pases usados", async () => {
    mockServer(routes(editRoutes()));
    renderApp("/eventos/e1/invitados/g2/editar");
    await screen.findByDisplayValue("Luis");
    expect(screen.getByText("4829105736")).toBeTruthy();
    expect(screen.getByText("(no cambia)")).toBeTruthy();
    expect((screen.getByLabelText("Número de pases") as HTMLInputElement).value).toBe("2");
    expect(screen.getByText(/Ya usó 1: el total no puede ser menor/)).toBeTruthy();
    expect(screen.queryByLabelText(/Código/)).toBeNull(); // no hay campo para editarlo
  });

  it("guarda los cambios y avisa", async () => {
    const calls = mockServer(routes(editRoutes()));
    renderApp("/eventos/e1/invitados/g2/editar");
    await screen.findByDisplayValue("Luis");
    type("Número de pases", "5");
    type("Teléfono (opcional)", "0991234567");
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    expect(await screen.findByText("Cambios guardados.")).toBeTruthy();
    expect(calls.find((c) => c.key === "PATCH /api/guests/g2")?.body).toEqual({
      firstName: "Luis", lastName: "Prueba", email: "", phone: "0991234567", passes: 5,
    });
  });

  it("rechaza un invitado de otro evento", async () => {
    mockServer(routes(editRoutes({ ...luis, eventId: "otro" })));
    renderApp("/eventos/e1/invitados/g2/editar");
    expect((await screen.findByRole("alert")).textContent).toContain("no pertenece a este evento");
    expect(screen.queryByLabelText("Nombres")).toBeNull();
  });

  it("si no existe muestra el error y un enlace para volver", async () => {
    mockServer(routes({ "GET /api/guests/nada": () => ({ status: 404, json: { error: "Invitado no encontrado" } }) }));
    renderApp("/eventos/e1/invitados/nada/editar");
    expect((await screen.findByRole("alert")).textContent).toContain("Invitado no encontrado");
    expect(screen.getByRole("link", { name: "Volver a invitados" })).toBeTruthy();
  });
});
