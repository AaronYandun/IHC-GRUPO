import { randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import archiver, { type Archiver } from "archiver";
import type { PrismaClient } from "../generated/prisma/client.js";
import { qrFileName, zipFileName } from "./filenames.js";
import { QR_DOWNLOAD_SIZE, renderQrPng } from "./render.js";

export type ZipJobStatus = "running" | "done" | "failed";

/** Lo que se le muestra al cliente de un trabajo de ZIP. */
export interface ZipJobView {
  id: string;
  status: ZipJobStatus;
  /** QR que entrarán al ZIP. */
  total: number;
  /** QR ya incluidos. */
  done: number;
  /** Invitados pedidos que no entran (sin código, sin QR generado o de otro evento). */
  skipped: number;
  fileName?: string;
  /** Tamaño del ZIP en bytes, cuando está listo. */
  size?: number;
  error?: string;
}

/** Error esperado al pedir un ZIP; su mensaje se muestra al usuario. */
export class ZipJobError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Job extends ZipJobView {
  userId: string;
  filePath: string;
  finishedAt?: number;
}

export interface ZipJobsOptions {
  prisma: PrismaClient;
  /** Carpeta de los ZIP temporales. */
  dir?: string;
  /** Cuánto se conserva un ZIP terminado antes de borrarlo. */
  ttlMs?: number;
  maxRunningPerUser?: number;
  maxRunningTotal?: number;
  /** Solo se cambia en pruebas. */
  render?: (code: string, size: number) => Promise<Buffer>;
}

export const DEFAULT_ZIP_DIR = path.join(os.tmpdir(), "qr-eventos-zips");
/** Máximo de invitados que se pueden elegir a mano ("todos" no tiene tope). */
export const MAX_ZIP_SELECTION = 2000;

const YIELD_EVERY = 20; // cada tantos QR se cede el turno para atender otras peticiones

/**
 * Genera ZIP de QR en segundo plano (HU-32): la petición devuelve de inmediato un
 * identificador y el cliente consulta el avance (`done` de `total`) hasta que esté listo.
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

  /** Vacía la carpeta de ZIP temporales (al arrancar el servidor). */
  static async wipe(dir: string = DEFAULT_ZIP_DIR): Promise<void> {
    await fsp.rm(dir, { recursive: true, force: true });
  }

  dispose(): void {
    clearInterval(this.timer);
  }

  /**
   * Arranca un trabajo con los QR ya generados del evento (todos o los `guestIds`).
   * Devuelve de inmediato; el ZIP se arma en segundo plano.
   */
  async start(userId: string, eventId: string, guestIds: string[] | null): Promise<ZipJobView> {
    const running = [...this.jobs.values()].filter((j) => j.status === "running");
    if (running.filter((j) => j.userId === userId).length >= this.maxPerUser) {
      throw new ZipJobError(409, "Ya tienes una descarga en curso. Espera a que termine.");
    }
    if (running.length >= this.maxTotal) {
      throw new ZipJobError(429, "Hay muchas descargas en curso. Inténtalo de nuevo en un momento.");
    }

    const event = await this.opts.prisma.event.findUnique({ where: { id: eventId }, select: { name: true } });
    if (!event) throw new ZipJobError(404, "Evento no encontrado");

    const guests = await this.opts.prisma.guest.findMany({
      where: { eventId, code: { not: null }, qrGeneratedAt: { not: null }, ...(guestIds ? { id: { in: guestIds } } : {}) },
      select: { code: true, firstName: true, lastName: true },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }, { id: "asc" }],
    });
    if (guests.length === 0) {
      throw new ZipJobError(409, "No hay QR generados para descargar. Genera los QR primero.");
    }

    const id = randomUUID();
    const job: Job = {
      id,
      userId,
      status: "running",
      total: guests.length,
      done: 0,
      skipped: guestIds ? new Set(guestIds).size - guests.length : 0,
      fileName: zipFileName(event.name),
      filePath: path.join(this.dir, `${id}.zip`),
    };
    this.jobs.set(id, job);
    void this.run(job, guests as { code: string; firstName: string; lastName: string }[]);
    return this.view(job);
  }

  /** Estado de un trabajo; null si no existe, venció o es de otro usuario. */
  get(userId: string, id: string): ZipJobView | null {
    const job = this.jobs.get(id);
    return job && job.userId === userId ? this.view(job) : null;
  }

  /** Datos para entregar el ZIP; null si no existe, no es del usuario o aún no está listo. */
  file(userId: string, id: string): { path: string; fileName: string; size: number } | "running" | null {
    const job = this.jobs.get(id);
    if (!job || job.userId !== userId || job.status === "failed") return null;
    if (job.status === "running") return "running";
    return { path: job.filePath, fileName: job.fileName!, size: job.size! };
  }

  /** Borra los ZIP terminados hace más de `ttlMs`. Devuelve cuántos borró. */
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
    const { userId: _u, filePath: _p, finishedAt: _f, ...view } = job;
    return { ...view };
  }

  private async run(job: Job, guests: { code: string; firstName: string; lastName: string }[]): Promise<void> {
    let output: fs.WriteStream | undefined;
    let archive: Archiver | undefined;
    try {
      await fsp.mkdir(this.dir, { recursive: true });
      const out = (output = fs.createWriteStream(job.filePath));
      // Los PNG ya vienen comprimidos: se guardan tal cual (store), mucho más rápido
      const arc = (archive = archiver("zip", { store: true }));
      const closed = once(out, "close");
      const failed = new Promise<never>((_, reject) => {
        arc.on("error", reject);
        out.on("error", reject);
      });
      arc.pipe(out);

      const work = (async () => {
        for (const g of guests) {
          const png = await this.render(g.code, QR_DOWNLOAD_SIZE);
          const added = once(arc, "entry"); // espera a que el archivo se procese (evita acumular memoria)
          arc.append(png, { name: qrFileName(g.code, g.lastName, g.firstName) });
          await added;
          job.done++;
          if (job.done % YIELD_EVERY === 0) await new Promise((r) => setImmediate(r));
        }
        await arc.finalize();
        await closed;
      })();
      // Si falla uno, el otro no debe quedar como error sin atender
      work.catch(() => {});
      failed.catch(() => {});
      await Promise.race([work, failed]);

      job.size = (await fsp.stat(job.filePath)).size;
      job.status = "done";
    } catch (err) {
      console.error("Error al generar el ZIP de QR:", err);
      // Primero se cierra y borra el archivo parcial; solo después se marca el fallo,
      // para que quien vea «failed» ya no encuentre restos en el disco
      archive?.abort();
      if (output && !output.closed) {
        const closed = once(output, "close");
        output.destroy();
        await closed.catch(() => {});
      }
      await fsp.rm(job.filePath, { force: true, maxRetries: 5, retryDelay: 20 }).catch(() => {});
      job.error = "No se pudo generar el ZIP. Inténtalo de nuevo.";
      job.status = "failed";
    } finally {
      job.finishedAt = Date.now();
    }
  }
}
