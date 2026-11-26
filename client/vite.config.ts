import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // `npm run dev:https`: certificado de prueba para que el celular pueda usar la cámara (exige HTTPS)
  plugins: [react(), ...(process.env.DEV_HTTPS === "1" ? [basicSsl()] : [])],
  server: {
    port: 5173,
    host: process.env.DEV_HTTPS === "1" ? true : undefined, // visible en la red local solo en modo HTTPS
    // En desarrollo las llamadas a /api van al servidor Express
    proxy: { "/api": "http://localhost:3000" },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/test-setup.ts"],
    globals: false,
    // En un equipo lento (en batería, recién encendido) 5 s por prueba no alcanzan
    testTimeout: 20_000,
  },
});
