import type { RequestHandler } from "express";

/**
 * Bloqueo ante intentos repetidos de contraseña (fuerza bruta). En memoria: vale para un
 * solo servidor. Cuenta los fallos por dirección y usuario dentro de una ventana de tiempo.
 */
export class LoginLimiter {
  private fails = new Map<string, { count: number; until: number }>();

  constructor(
    private readonly max = 10,
    private readonly windowMs = 15 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  isBlocked(key: string): boolean {
    const f = this.fails.get(key);
    if (!f) return false;
    if (this.now() >= f.until) {
      this.fails.delete(key);
      return false;
    }
    return f.count >= this.max;
  }

  fail(key: string): void {
    const t = this.now();
    const f = this.fails.get(key);
    if (!f || t >= f.until) this.fails.set(key, { count: 1, until: t + this.windowMs });
    else f.count++;
    // Evita que la tabla crezca sin límite
    if (this.fails.size > 10_000) this.fails.delete(this.fails.keys().next().value!);
  }

  success(key: string): void {
    this.fails.delete(key);
  }
}

/** Rechaza cambios pedidos desde otro sitio web (defensa adicional a la cookie SameSite). */
export const rejectCrossSite: RequestHandler = (req, res, next) => {
  const safe = req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS";
  if (!safe && req.get("sec-fetch-site") === "cross-site") {
    res.status(403).json({ error: "Solicitud rechazada: viene de otro sitio." });
    return;
  }
  next();
};
