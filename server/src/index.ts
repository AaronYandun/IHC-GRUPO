import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { createPrisma, pingDatabase } from "./db.js";

const env = loadEnv();
const prisma = createPrisma(env.DATABASE_URL);
const app = createApp({ pingDb: () => pingDatabase(prisma) });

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
