import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createPrisma, pingDatabase } from "./db.js";
import { createMailer } from "./email/mailer.js";
import { ZipJobs } from "./qr/zipJobs.js";

const env = loadEnv();
// Los ZIP temporales de una ejecución anterior ya no sirven
await ZipJobs.wipe();
const prisma = createPrisma(env.DATABASE_URL);
const app = createApp({
  prisma,
  pingDb: () => pingDatabase(prisma),
  session: { idleMinutes: env.SESSION_IDLE_MINUTES, maxHours: env.SESSION_MAX_HOURS },
  scanDuplicateSeconds: env.SCAN_DUPLICATE_SECONDS,
  mailer: createMailer({ host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_SECURE, user: env.SMTP_USER, password: env.SMTP_PASSWORD, from: env.MAIL_FROM }),
  secureCookies: env.NODE_ENV === "production",
  clientDir: env.CLIENT_DIST,
  trustProxy: env.TRUST_PROXY,
});

const port = env.PORT ?? env.SERVER_PORT;
const server = app.listen(port, () => {
  console.log(`API escuchando en http://localhost:${port}`);
});

// Cierre ordenado
async function shutdown() {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
