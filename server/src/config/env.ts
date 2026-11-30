import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  SERVER_PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  // Los servicios en la nube (Render) indican el puerto en PORT; tiene prioridad
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  DATABASE_URL: z
    .string({ error: "Falta DATABASE_URL en el archivo .env" })
    .min(1, "DATABASE_URL no puede estar vacía")
    .refine((v) => /^postgres(ql)?:\/\//.test(v), "DATABASE_URL debe empezar con postgresql://"),
  // La sesión caduca tras estos minutos sin actividad...
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
  // ...y, pase lo que pase, tras estas horas desde el inicio de sesión
  SESSION_MAX_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  // Un reescaneo del mismo código en menos de estos segundos advierte "ya escaneado" antes de descontar
  SCAN_DUPLICATE_SECONDS: z.coerce.number().int().min(0).max(300).default(10),
  // Producción: carpeta del cliente compilado y si hay un proxy HTTPS delante
  CLIENT_DIST: z.string().optional(),
  TRUST_PROXY: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  // Correo (opcional): sin SMTP_HOST el envío queda desactivado
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().default("QR Eventos <no-responder@qr-eventos.test>"),
});

export type Env = z.infer<typeof envSchema>;

/** Valida las variables de entorno. Lanza un error legible si algo falta o es inválido. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => `- ${i.path.join(".") || "(env)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Configuración de entorno inválida:\n${detail}`);
  }
  return result.data;
}

/** Carga el .env de la raíz del monorepo y valida las variables. */
export function loadEnv(): Env {
  const here = path.dirname(fileURLToPath(import.meta.url));
  dotenv.config({ path: path.resolve(here, "../../../.env"), quiet: true });
  return parseEnv(process.env);
}
