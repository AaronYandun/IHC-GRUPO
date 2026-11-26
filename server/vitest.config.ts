import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["src/test/setup.ts"],
    // Las pruebas con base de datos comparten una sola conexión local
    fileParallelism: false,
    // En un equipo lento (en batería, recién encendido) bcrypt y decodificar imágenes
    // superan los 5 s por defecto. Los requisitos de rapidez se comprueban aparte, dentro
    // de cada prueba que los mide.
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
