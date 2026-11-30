import { randomInt } from "node:crypto";
import type { Server } from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { vi } from "vitest";

// Carga el .env de la raíz para las pruebas que usan la base de datos
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../.env"), quiet: true });

// En Windows con Hyper-V/WSL hay rangos de puertos reservados dentro de los "aleatorios"
// (49152+), y pedir el puerto 0 falla a veces con EACCES. Solo en las pruebas, el puerto 0
// se cambia por uno libre de esas reservas.
if (process.platform === "win32") {
  const listen = net.Server.prototype.listen as (this: net.Server, ...args: unknown[]) => net.Server;
  let next = randomInt(20_000, 40_000);
  net.Server.prototype.listen = function (this: net.Server, ...args: unknown[]) {
    if (args[0] === 0) args[0] = next++;
    return listen.apply(this, args);
  } as typeof net.Server.prototype.listen;
}

// Supertest abre un puerto nuevo por cada petición; cientos seguidos hacen que Windows
// rechace conexiones (EACCES). Aquí se reutiliza un solo servidor por aplicación.
vi.mock("supertest", async (importOriginal) => {
  const original = await importOriginal<{ default: (app: unknown) => unknown }>();
  const servers = new WeakMap<object, Server>();
  const request = (app: unknown) => {
    if (typeof app !== "function") return original.default(app);
    let server = servers.get(app);
    if (!server) {
      server = (app as unknown as { listen: (port: number) => Server }).listen(0);
      server.unref(); // no impide que las pruebas terminen
      servers.set(app, server);
    }
    return original.default(server);
  };
  return { ...original, default: Object.assign(request, original.default) };
});
