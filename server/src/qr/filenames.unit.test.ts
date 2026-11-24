import { describe, expect, it } from "vitest";
import { qrFileName, slugPart, zipFileName } from "./filenames.js";

describe("slugPart", () => {
  it.each([
    ["Peña Núñez", "pena-nunez"],
    ["  María   José ", "maria-jose"],
    ["O'Brien-Ruiz", "o-brien-ruiz"],
    ["PÉREZ", "perez"],
    ["a_b.c", "a-b-c"],
    ["Ñandú", "nandu"],
    ["Müller Çelik", "muller-celik"],
  ])("%j → %j", (input, expected) => {
    expect(slugPart(input)).toBe(expected);
  });

  it("nunca deja caracteres peligrosos para un nombre de archivo", () => {
    for (const evil of ["../../etc/passwd", "..\\..\\windows\\system32", 'a"b', "a;b|c&d", "con\u0000nulo", "a/b", "CON", "<script>"]) {
      expect(slugPart(evil)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    }
  });

  it("si no queda nada usable devuelve 'x'", () => {
    expect(slugPart("")).toBe("x");
    expect(slugPart("---")).toBe("x");
    expect(slugPart("日本語")).toBe("x");
    expect(slugPart("😀")).toBe("x");
  });

  it("recorta los nombres largos sin dejar un guion al final", () => {
    const slug = slugPart("a".repeat(30) + " " + "b".repeat(30));
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(slug.endsWith("-")).toBe(false);
  });
});

describe("qrFileName (HU-32)", () => {
  it("sigue el formato codigo_apellido_nombre.png", () => {
    expect(qrFileName("0012345678", "Peña Ejemplo", "María José")).toBe("0012345678_pena-ejemplo_maria-jose.png");
  });

  it("conserva los ceros a la izquierda del código", () => {
    expect(qrFileName("0000000001", "Uno", "Ana")).toMatch(/^0000000001_/);
  });

  it("no permite escapar de la carpeta con el apellido o el nombre", () => {
    const name = qrFileName("1234567890", "../../etc", "..\\x");
    expect(name).toBe("1234567890_etc_x.png");
    expect(name).not.toMatch(/[\\/]/);
  });
});

describe("zipFileName", () => {
  it("usa el nombre del evento y la fecha", () => {
    expect(zipFileName("Gala de Aniversario 2026", new Date("2026-12-05T10:00:00Z"))).toBe("qr_gala-de-aniversario-2026_2026-12-05.zip");
  });

  it("tolera nombres de evento raros", () => {
    expect(zipFileName("¡¡¡", new Date("2026-01-02T00:00:00Z"))).toBe("qr_x_2026-01-02.zip");
    expect(zipFileName("a".repeat(200), new Date("2026-01-02T00:00:00Z")).length).toBeLessThan(80);
  });
});
