import { describe, expect, it } from "vitest";
import { parseEnv } from "./env.js";

describe("parseEnv", () => {
  it("acepta una configuración válida y aplica valores por defecto", () => {
    const env = parseEnv({ DATABASE_URL: "postgresql://u:p@localhost:5432/db" });
    expect(env.SERVER_PORT).toBe(3000);
    expect(env.NODE_ENV).toBe("development");
  });

  it("convierte el puerto a número", () => {
    const env = parseEnv({ DATABASE_URL: "postgresql://u:p@localhost:5432/db", SERVER_PORT: "4100" });
    expect(env.SERVER_PORT).toBe(4100);
  });

  it("acepta el puerto que indica el servicio en la nube (PORT)", () => {
    const env = parseEnv({ DATABASE_URL: "postgresql://u:p@localhost/db", PORT: "10000" });
    expect(env.PORT).toBe(10000);
  });

  it("falla con mensaje claro si falta DATABASE_URL", () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
  });

  it("rechaza una URL que no sea de PostgreSQL", () => {
    expect(() => parseEnv({ DATABASE_URL: "mysql://u:p@localhost/db" })).toThrow(/postgresql/);
  });

  it("rechaza un puerto fuera de rango", () => {
    expect(() =>
      parseEnv({ DATABASE_URL: "postgresql://u:p@localhost/db", SERVER_PORT: "99999" }),
    ).toThrow(/SERVER_PORT/);
  });
});
