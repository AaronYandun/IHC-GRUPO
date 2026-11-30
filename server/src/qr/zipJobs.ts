import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import archiver, { type Archiver } from "archiver";
import type { CredentialData } from "../credentials/layout.js";
import { renderCredentialPng } from "../credentials/png.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { qrFileName, zipFileName } from "./filenames.js";
import { QR_DOWNLOAD_SIZE, renderQrPng } from "./render.js";

export type ZipJobStatus = "running" | "done" | "failed";
export type ZipContent = "qr" | "credential";

/** Lo que se le muestra al cliente de un trabajo en segundo plano (ZIP o PDF). */
export interface ZipJobView {
  id: string;
  status: ZipJobStatus;
  /** Elementos que entrarán al archivo. */
  total: number;
  /** Elementos ya incluidos. */
  done: number;
  /** Invitados pedidos que no entran (sin código, sin QR generado o de otro evento). */
  skipped: number;
  fileName?: string;
  /** Tamaño del archivo en bytes, cuando está listo. */
  size?: number;
  error?: string;
}

/** Error esperado al pedir un archivo; su mensaje se muestra al usuario. */
export class ZipJobError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Datos propios de un trabajo de impresión, para registrar qué se imprimió. */
export interface PrintMeta {
  design: string;
  guests: { id: string; code: string }[];
}

interface Job extends ZipJobView {
  userId: string;
  filePath: string;
  contentType: string;
  print?: PrintMeta;
  finishedAt?: number;
}

export interface JobSpec {
  total: number;
  skipped: number;
  fileName: string;
  extension: "zip" | "pdf";
  contentType: string;
  print?: PrintMeta;
  /** Escribe el archivo en `filePath` y llama a `tick` por cada elemento terminado. */
  write: (filePath: string, tick: () => Promise<void>) => Promise<void>;
}

export interface ZipJobsOptions {
  prisma: PrismaClient;
  /** Carpeta de los archivos temporales. */
  dir?: string;
  /** Cuánto se conserva un archivo terminado antes de borrarlo. */
  ttlMs?: number;
  maxRunningPerUser?: number;
  maxRunningTotal?: number;
  /** Solo se cambia en pruebas. */
  render?: (code: string, size: number) => Promise<Buffer>;
}

export const DEFAULT_ZIP_DIR = path.join(os.tmpdir(), "qr-eventos-zips");
/** Máximo de invitados que se pueden elegir a mano ("todos" no tiene tope). */
export const MAX_ZIP_SELECTION = 2000;

const YIELD_EVERY = 20; // cada tantos elementos se cede el turno para atender otras peticiones

/** Escribe un ZIP agregando las entradas una a una (sin acumularlas en memoria). */
export async function writeZip<T>(
  filePath: string,
  items: T[],
  entry: (item: T) => Promise<{ name: string; data: Buffer }>,
  tick: () => Promise<void>,
): Promise<void> {
  const out = fs.createWriteStream(filePath);
  // Los PNG ya vienen comprimidos: se guardan tal cual (store), mucho más rápido
  const arc: Archiver = archiver("zip", { store: true });
  const closed = once(out, "close");
  const failed = new Promise<never>((_, reject) => {
    arc.on("error", reject);
    out.on("error", reject);
  });
  arc.pipe(out);
  const work = (async () => {
    for (const item of items) {
      const { name, data } = await entry(item);
      const added = once(arc, "entry");
      arc.append(data, { name });
      await added;
      await tick();
    }
    await arc.finalize();
    await closed;
  })();
  // Si falla uno, el otro no debe quedar como error sin atender
  work.catch(() => {});
  failed.catch(() => {});
  try {
    await Promise.race([work, failed]);
  } catch (err) {
    arc.abort();
    if (!out.closed) {
      const done = once(out, "close");
      out.destroy();
      await done.catch(() => {});
    }
    throw err;
  }
}

/**
 * Genera archivos grandes (ZIP o PDF) en segundo plano (HU-31, HU-32): la petición devuelve
 * de inmediato un identificador y el cliente consulta el avance hasta que esté listo.
 * Los trabajos viven en memoria y los archivos en una carpeta temporal; se borran solos
 * pasado `ttlMs` y al reiniciar el servidor.
 */
export class ZipJobs {
  private jobs = new Map<string, Job>();
  private readonly dir: string;
  private readonly ttlMs: number;
  private readonly maxPerUser: number;
  private readonly maxTotal: number;
  private readonly render: (code: string, size: number) => Promise<Buffer>;
  private readonly timer: NodeJS.Timeout;

  constructor(private readonly opts: ZipJobsOptions) {
    this.dir = opts.dir ?? DEFAULT_ZIP_DIR;
    this.ttlMs = opts.ttlMs ?? 30 * 60_000;
    this.maxPerUser = opts.maxRunningPerUser ?? 1;
    this.maxTotal = opts.maxRunningTotal ?? 4;
    this.render = opts.render ?? renderQrPng;
    this.timer = setInterval(() => void this.cleanup(), 60_000);
    this.timer.unref(); // no impide que el proceso termine
  }

  /** Vacía la carpeta de archivos temporales (al arrancar el servidor). */
  static async wipe(dir: string = DEFAULT_ZIP_DIR): Promise<void> {
    await fsp.rm(dir, { recursive: true, force: true });
  }

  dispose(): void {
    clearInterval(this.timer);
  }

  /** Rechaza el pedido si ya hay demasiados trabajos en curso. */
  private assertCapacity(userId: string) {
    const running = [...this.jobs.values()].filter((j) => j.status === "running");
    if (running.filter((j) => j.userId === userId).length >= this.maxPerUser) {
      throw new ZipJobError(409, "Ya tienes una descarga en curso. Espera a que termine.");
    }
    if (running.length >= this.maxTotal) {
      throw new ZipJobError(429, "Hay muchas descargas en curso. Inténtalo de nuevo en un momento.");
    }
  }

  /** Arranca un trabajo y devuelve de inmediato; el archivo se arma en segundo plano. */
  launch(userId: string, spec: JobSpec): ZipJobView {
    this.assertCapacity(userId);
    const id = randomUUID();
    const job: Job = {
      id,
      userId,
      status: "running",
      total: spec.total,
      done: 0,
      skipped: spec.skipped,
      fileName: spec.fileName,
      contentType: spec.contentType,
      print: spec.print,
      filePath: path.join(this.dir, `${id}.${spec.extension}`),
    };
    this.jobs.set(id, job);
    void this.run(job, spec.write);
    return this.view(job);
  }

  /**
   * ZIP con los QR (o las credenciales completas) ya generados del evento: todos o los `guestIds`.
   */
  async start(userId: string, eventId: string, guestIds: string[] | null, content: ZipContent = "qr"): Promise<ZipJobView> {
    this.assertCapacity(userId);
    const event = await this.opts.prisma.event.findUnique({ where: { id: eventId }, select: { name: true, date: true, venue: true } });
    if (!event) throw new ZipJobError(404, "Evento no encontrado");

    const guests = await this.opts.prisma.guest.findMany({
      where: { eventId, code: { not: null }, qrGeneratedAt: { not: null }, ...(guestIds ? { id: { in: guestIds } } : {}) },
      select: { code: true, firstName: true, lastName: true, totalPasses: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
    });
    if (guests.length === 0) {
      throw new ZipJobError(409, "No hay QR generados para descargar. Genera los QR primero.");
    }

    return this.launch(userId, {
      total: guests.length,
      skipped: guestIds ? new Set(guestIds).size - guests.length : 0,
      fileName: content === "qr" ? zipFileName(event.name) : zipFileName(event.name).replace(/^qr_/, "credenciales_"),
      extension: "zip",
      contentType: "application/zip",
      write: (filePath, tick) =>
        writeZip(
          filePath,
          guests,
          async (g) => {
            const code = g.code!;
            const data: CredentialData = {
              code,
              firstName: g.firstName,
              lastName: g.lastName,
              passes: g.totalPasses,
              eventName: event.name,
              eventDate: event.date,
              venue: event.venue,
            };
            const png = content === "qr" ? await this.render(code, QR_DOWNLOAD_SIZE) : await renderCredentialPng(data, "card");
            return { name: qrFileName(code, g.lastName, g.firstName), data: png };
          },
          tick,
        ),
    });
  }

  /** Estado de un trabajo; null si no existe, venció o es de otro usuario. */
  get(userId: string, id: string): ZipJobView | null {
    const job = this.jobs.get(id);
    return job && job.userId === userId ? this.view(job) : null;
  }

  /** Datos para entregar el archivo; null si no existe, no es del usuario o falló. */
  file(userId: string, id: string): { path: string; fileName: string; size: number; contentType: string } | "running" | null {
    const job = this.jobs.get(id);
    if (!job || job.userId !== userId || job.status === "failed") return null;
    if (job.status === "running") return "running";
    return { path: job.filePath, fileName: job.fileName!, size: job.size!, contentType: job.contentType };
  }

  /** Qué incluye un trabajo de impresión terminado; null si no corresponde. */
  printMeta(userId: string, id: string): PrintMeta | null {
    const job = this.jobs.get(id);
    return job && job.userId === userId && job.status === "done" ? (job.print ?? null) : null;
  }

  /** Borra los archivos terminados hace más de `ttlMs`. Devuelve cuántos borró. */
  async cleanup(now: number = Date.now()): Promise<number> {
    let removed = 0;
    for (const [id, job] of this.jobs) {
      if (job.finishedAt !== undefined && now - job.finishedAt >= this.ttlMs) {
        this.jobs.delete(id);
        await fsp.rm(job.filePath, { force: true });
        removed++;
      }
    }
    return removed;
  }

  private view(job: Job): ZipJobView {
    const { userId: _u, filePath: _p, finishedAt: _f, contentType: _c, print: _m, ...view } = job;
    return { ...view };
  }

  private async run(job: Job, write: JobSpec["write"]): Promise<void> {
    try {
      await fsp.mkdir(this.dir, { recursive: true });
      await write(job.filePath, async () => {
        job.done++;
        if (job.done % YIELD_EVERY === 0) await new Promise((r) => setImmediate(r));
      });
      job.size = (await fsp.stat(job.filePath)).size;
      job.status = "done";
    } catch (err) {
      console.error("Error al generar el archivo:", err);
      // Primero se borra el archivo parcial; solo después se marca el fallo
      await fsp.rm(job.filePath, { force: true, maxRetries: 5, retryDelay: 20 }).catch(() => {});
      job.error = "No se pudo generar el ZIP. Inténtalo de nuevo.";
      if (job.contentType === "application/pdf") job.error = "No se pudo generar el PDF. Inténtalo de nuevo.";
      job.status = "failed";
    } finally {
      job.finishedAt = Date.now();
    }
  }
}
