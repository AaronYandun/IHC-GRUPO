import { createPrisma, pingDatabase } from "../db.js";
import type { PrismaClient } from "../generated/prisma/client.js";

/**
 * Conecta a PostgreSQL para pruebas de integración. Devuelve null si la base no
 * responde; en ese caso las pruebas se omiten y se avisa en consola.
 */
export async function connectTestDb(label: string): Promise<PrismaClient | null> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const prisma = createPrisma(url);
    try {
      await Promise.race([
        pingDatabase(prisma),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
      ]);
      return prisma;
    } catch {
      await prisma.$disconnect().catch(() => {});
    }
  }
  console.warn(`⚠ Pruebas de base de datos OMITIDAS (${label}): PostgreSQL no responde (¿npm run db:up?).`);
  return null;
}
