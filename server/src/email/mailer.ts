import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import { formatDate } from "../credentials/layout.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { renderQrPng } from "../qr/render.js";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments: { filename: string; content: Buffer; cid: string }[];
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export interface SmtpConfig {
  host?: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
}

/** Enviador SMTP; null si no se configuró un servidor de correo en el .env. */
export function createMailer(config: SmtpConfig): Mailer | null {
  if (!config.host) return null;
  const transport = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.password } : undefined,
    connectionTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return {
    async send(mail) {
      await transport.sendMail({ from: config.from, ...mail });
    },
  };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Correo con el QR y el código de un invitado. */
export async function buildInvitation(g: {
  email: string;
  firstName: string;
  lastName: string;
  code: string;
  totalPasses: number;
  event: { name: string; date: Date; venue: string };
}): Promise<Mail> {
  const lines = [
    `Hola, ${g.firstName} ${g.lastName}:`,
    `Este es tu código de ingreso para ${g.event.name}.`,
    `Fecha: ${formatDate(g.event.date)}`,
    `Lugar: ${g.event.venue}`,
    `Pases: ${g.totalPasses}`,
    `Código: ${g.code}`,
    "Presenta el código QR en la entrada. No lo compartas con otras personas.",
  ];
  const png = await renderQrPng(g.code, 512);
  return {
    to: g.email,
    subject: `Tu código de ingreso: ${g.event.name}`.replace(/[\r\n]+/g, " "),
    text: lines.join("\n"),
    html: `${lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("")}<p><img src="cid:qr" alt="Código QR ${g.code}" width="320" height="320"></p>`,
    attachments: [{ filename: `qr_${g.code}.png`, content: png, cid: "qr" }],
  };
}

export interface EmailJob {
  id: string;
  status: "running" | "done";
  total: number;
  done: number;
  sent: number;
  failed: number;
  /** Invitados pedidos sin correo, sin código o desactivados. */
  skipped: number;
}

/** Envíos en segundo plano (HU-12): uno por evento a la vez, registrando enviado o fallido. */
export class EmailJobs {
  private jobs = new Map<string, EmailJob & { userId: string; eventId: string }>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly mailer: Mailer,
  ) {}

  isRunning(eventId: string): boolean {
    return [...this.jobs.values()].some((j) => j.eventId === eventId && j.status === "running");
  }

  get(userId: string, id: string): EmailJob | null {
    const job = this.jobs.get(id);
    if (!job || job.userId !== userId) return null;
    const { userId: _u, eventId: _e, ...view } = job;
    return view;
  }

  start(userId: string, eventId: string, guests: Parameters<typeof buildInvitation>[0][] & { id?: string }[], skipped: number): EmailJob {
    const id = randomUUID();
    const job = { id, userId, eventId, status: "running" as "running" | "done", total: guests.length, done: 0, sent: 0, failed: 0, skipped };
    this.jobs.set(id, job);
    // Los trabajos viejos se descartan para no acumular memoria
    if (this.jobs.size > 100) this.jobs.delete(this.jobs.keys().next().value!);
    void this.run(job, guests as unknown as (Parameters<typeof buildInvitation>[0] & { id: string })[]);
    return this.get(userId, id)!;
  }

  private async run(job: EmailJob & { userId: string }, guests: (Parameters<typeof buildInvitation>[0] & { id: string })[]) {
    for (const g of guests) {
      let error: string | null = null;
      try {
        await this.mailer.send(await buildInvitation(g));
      } catch (err) {
        error = (err instanceof Error ? err.message : String(err)).slice(0, 300);
      }
      try {
        await this.prisma.emailLog.create({
          data: { guestId: g.id, userId: job.userId, to: g.email, code: g.code, status: error ? "FAILED" : "SENT", error },
        });
      } catch (err) {
        console.error("No se pudo registrar el envío:", err);
      }
      if (error) job.failed++;
      else job.sent++;
      job.done++;
    }
    job.status = "done";
  }
}
