import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createPrisma, pingDatabase } from "./db.js";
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
  secureCookies: env.NODE_ENV === "production",
});

const server = app.listen(env.SERVER_PORT, () => {
  console.log(`API escuchando en http://localhost:${env.SERVER_PORT}`);
});

// Cierre ordenado
async function shutdown() {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
