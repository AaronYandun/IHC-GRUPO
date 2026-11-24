import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password.js";
import { createStaffSchema, loginSchema } from "./schemas.js";
import { hashToken, newToken } from "./sessions.js";

describe("contraseñas (bcrypt)", () => {
  it("no guarda la contraseña en claro y la verifica", async () => {
    const hash = await hashPassword("Clave-Segura-123");
    expect(hash).not.toContain("Clave-Segura-123");
    expect(hash.startsWith("$2")).toBe(true);
    expect(await verifyPassword("Clave-Segura-123", hash)).toBe(true);
    expect(await verifyPassword("otra-clave", hash)).toBe(false);
  });

  it("dos hashes de la misma contraseña son distintos (sal aleatoria)", async () => {
    const [a, b] = await Promise.all([hashPassword("misma-clave-1"), hashPassword("misma-clave-1")]);
    expect(a).not.toBe(b);
  });
});

describe("tokens de sesión", () => {
  it("son aleatorios, largos y únicos", () => {
    const a = newToken();
    const b = newToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43); // 32 bytes en base64url
  });

  it("el hash es SHA-256 hexadecimal y no revela el token", () => {
    const token = newToken();
    const hash = hashToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(token);
    expect(hashToken(token)).toBe(hash);
  });
});

describe("createStaffSchema", () => {
  const ok = { username: "staff.uno", password: "clave-larga-1" };

  it("acepta datos válidos y normaliza el usuario a minúsculas", () => {
    const r = createStaffSchema.parse({ ...ok, username: "  Staff.Uno " });
    expect(r.username).toBe("staff.uno");
  });

  it.each(["ab", "con espacio", "ñandú", "a".repeat(33), "uno@correo.com", ""])(
    "rechaza el usuario %j",
    (username) => {
      expect(createStaffSchema.safeParse({ ...ok, username }).success).toBe(false);
    },
  );

  it("rechaza contraseñas de menos de 8 caracteres", () => {
    const r = createStaffSchema.safeParse({ ...ok, password: "corta" });
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain("al menos 8");
  });

  it("rechaza contraseñas de más de 72 bytes (límite de bcrypt), contando acentos", () => {
    expect(createStaffSchema.safeParse({ ...ok, password: "a".repeat(72) }).success).toBe(true);
    expect(createStaffSchema.safeParse({ ...ok, password: "a".repeat(73) }).success).toBe(false);
    // 40 "ñ" son 40 caracteres pero 80 bytes
    expect(createStaffSchema.safeParse({ ...ok, password: "ñ".repeat(40) }).success).toBe(false);
  });

  it("rechaza tipos incorrectos", () => {
    expect(createStaffSchema.safeParse({ username: 123, password: ["x"] }).success).toBe(false);
    expect(createStaffSchema.safeParse(undefined).success).toBe(false);
  });

  it("ignora un rol enviado por el cliente (siempre se crea Staff)", () => {
    const r = createStaffSchema.parse({ ...ok, role: "ADMIN" });
    expect(r).not.toHaveProperty("role");
  });
});

describe("loginSchema", () => {
  it("acepta cualquier usuario y contraseña no vacíos", () => {
    expect(loginSchema.safeParse({ username: " Admin ", password: "x" }).data?.username).toBe("admin");
  });

  it("usa el mismo mensaje si falta cualquiera de los dos campos", () => {
    const msgs = [{ password: "x" }, { username: "a" }, { username: "", password: "" }].map((body) => {
      const r = loginSchema.safeParse(body);
      return r.success ? null : r.error.issues[0]?.message;
    });
    expect(new Set(msgs)).toEqual(new Set(["Ingresa tu usuario y contraseña"]));
  });
});
