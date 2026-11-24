import { afterEach, describe, expect, it, vi } from "vitest";
import { isUniqueViolation } from "../http.js";
import { renderQrPng } from "../qr/render.js";
import { decodeQr, readPng } from "../test/qr.js";
import { CODE_PATTERN, randomCode, retryOnCodeCollision } from "./generate.js";

afterEach(() => vi.restoreAllMocks());

describe("HU-08 código de 10 dígitos", () => {
  it("siempre son exactamente 10 dígitos, como texto", () => {
    for (let i = 0; i < 5000; i++) {
      const code = randomCode();
      expect(typeof code).toBe("string");
      expect(code).toMatch(CODE_PATTERN);
      expect(code).toHaveLength(10);
    }
  });

  it("conserva los ceros a la izquierda (≈10 % de los códigos empiezan en 0)", () => {
    const codes = Array.from({ length: 5000 }, randomCode);
    const withLeadingZero = codes.filter((c) => c.startsWith("0")).length;
    expect(withLeadingZero).toBeGreaterThan(300); // esperado ≈ 500
    expect(withLeadingZero).toBeLessThan(700);
  });

  it("no son secuenciales ni predecibles", () => {
    const codes = Array.from({ length: 2000 }, randomCode);
    const sortedAsc = [...codes].sort();
    const sortedDesc = [...sortedAsc].reverse();
    expect(codes).not.toEqual(sortedAsc);
    expect(codes).not.toEqual(sortedDesc);
    // Ningún par consecutivo difiere en 1 (un contador lo haría siempre)
    const consecutive = codes.slice(1).filter((c, i) => Math.abs(Number(c) - Number(codes[i])) === 1).length;
    expect(consecutive).toBe(0);
    // Los dígitos se reparten parejo (ninguno domina)
    const digits = codes.join("");
    for (const d of "0123456789") {
      const share = (digits.split(d).length - 1) / digits.length;
      expect(share).toBeGreaterThan(0.08);
      expect(share).toBeLessThan(0.12);
    }
  });

  it("es único en una tanda grande", () => {
    const codes = new Set(Array.from({ length: 20_000 }, randomCode));
    expect(codes.size).toBe(20_000);
  });

  it("usa aleatoriedad criptográfica: no depende de Math.random", () => {
    vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("No se debe usar Math.random para los códigos");
    });
    expect(() => randomCode()).not.toThrow();
  });
});

describe("reintento ante choque de códigos", () => {
  const unique = Object.assign(new Error("dup"), { code: "P2002" });
  const rawUnique = Object.assign(new Error("Raw query failed. Code: `23505`. duplicate key value"), { code: "P2010" });

  it("reconoce el error de unicidad normal y el de SQL directo", () => {
    expect(isUniqueViolation(unique)).toBe(true);
    expect(isUniqueViolation(rawUnique)).toBe(true);
    expect(isUniqueViolation(Object.assign(new Error("x"), { code: "P2010" }))).toBe(false);
    expect(isUniqueViolation(new Error("otro"))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });

  it("repite y termina bien si el choque desaparece", async () => {
    let calls = 0;
    const result = await retryOnCodeCollision(async () => {
      if (++calls < 3) throw unique;
      return "ok";
    });
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });

  it("no oculta otros errores ni repite para siempre", async () => {
    let calls = 0;
    await expect(
      retryOnCodeCollision(async () => {
        calls++;
        throw new Error("otra cosa");
      }),
    ).rejects.toThrow("otra cosa");
    expect(calls).toBe(1);

    calls = 0;
    await expect(
      retryOnCodeCollision(async () => {
        calls++;
        throw unique;
      }, 3),
    ).rejects.toBe(unique);
    expect(calls).toBe(3);
  });
});

describe("HU-09 imagen del QR", () => {
  it("es un PNG y contiene SOLO el código de 10 dígitos", async () => {
    const png = await renderQrPng("4829105736");
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(decodeQr(png)).toBe("4829105736");
  });

  it("los códigos con ceros a la izquierda se leen completos", async () => {
    for (const code of ["0000012345", "0000000000", "0123456789", "9999999999"]) {
      expect(decodeQr(await renderQrPng(code))).toBe(code);
    }
  });

  it("se lee a distintos tamaños, desde pequeño (pantalla de celular) hasta grande", async () => {
    for (const size of [128, 200, 256, 512, 1024, 2048]) {
      expect(decodeQr(await renderQrPng("3141592653", size))).toBe("3141592653");
    }
  });

  it("el tamaño pedido es el de la imagen y hay margen blanco alrededor", async () => {
    const png = readPng(await renderQrPng("3141592653", 400));
    expect(png.width).toBe(400);
    expect(png.height).toBe(400);
    const px = (x: number, y: number) => png.data.subarray((y * png.width + x) * 4, (y * png.width + x) * 4 + 3);
    // Esquinas y bordes: blancos (zona de silencio)
    for (const [x, y] of [[0, 0], [399, 0], [0, 399], [399, 399], [10, 200], [200, 10]] as const) {
      expect([...px(x, y)]).toEqual([255, 255, 255]);
    }
    // Y en el cuerpo hay píxeles negros
    let dark = 0;
    for (let y = 0; y < 400; y += 4) for (let x = 0; x < 400; x += 4) if (px(x, y)[0] === 0) dark++;
    expect(dark).toBeGreaterThan(500);
  });

  it("sigue leyéndose con parte del QR tapada (corrección de errores)", async () => {
    const png = readPng(await renderQrPng("2718281828", 600));
    // Se tapa con blanco una franja de módulos en la zona central
    for (let y = 250; y < 290; y++)
      for (let x = 220; x < 380; x++) {
        const i = (y * png.width + x) * 4;
        png.data[i] = png.data[i + 1] = png.data[i + 2] = 255;
      }
    expect(decodeQr(png)).toBe("2718281828");
  });

  it("es determinista: el mismo código da exactamente la misma imagen", async () => {
    const [a, b] = await Promise.all([renderQrPng("1234567890", 300), renderQrPng("1234567890", 300)]);
    expect(a.equals(b)).toBe(true);
    expect((await renderQrPng("1234567891", 300)).equals(a)).toBe(false);
  });

  it.each(["123", "12345678901", "abcdefghij", "12345 6789", "", "１２３４５６７８９０"])("rechaza el código inválido %j", async (code) => {
    await expect(renderQrPng(code)).rejects.toThrow(/10 dígitos/);
  });

  it("rechaza datos que no son texto (por ejemplo un número)", async () => {
    await expect(renderQrPng(1234567890 as unknown as string)).rejects.toThrow(/10 dígitos/);
  });

  it.each([100, 127, 2049, 5000, 300.5, NaN])("rechaza el tamaño inválido %s", async (size) => {
    await expect(renderQrPng("1234567890", size)).rejects.toThrow(/tamaño/);
  });
});
