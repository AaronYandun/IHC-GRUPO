import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

// Carga el .env de la raíz para las pruebas que usan la base de datos
const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, "../../../.env"), quiet: true });
