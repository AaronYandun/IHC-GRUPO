// Crea el administrador inicial a partir de ADMIN_USERNAME y ADMIN_PASSWORD del .env.
// Uso: npm run db:seed
import { ensureAdmin } from "../auth/admin.js";
import { loadEnv } from "../config/env.js";
import { createPrisma } from "../db.js";

const env = loadEnv();
const prisma = createPrisma(env.DATABASE_URL);

try {
  const result = await ensureAdmin(prisma, process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD);
  console.log(
    result === "created"
      ? `Administrador "${process.env.ADMIN_USERNAME?.trim().toLowerCase()}" creado.`
      : "El administrador ya existe; no se hicieron cambios.",
  );
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
