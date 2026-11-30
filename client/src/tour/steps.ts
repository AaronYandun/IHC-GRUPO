// Pasos del tutorial guiado. Cada paso dice qué hacer, dónde, qué resaltar y cómo saber
// que ya se hizo. Los datos que se rellenan son siempre ficticios.
import type { Role, SessionUser } from "../api";
import { setChecked, setFile, setValue } from "./dom";

/** Lo que el tutorial recuerda entre pasos (se guarda en el dispositivo, sin contraseñas). */
export interface TourData {
  eventId?: string;
  eventName?: string;
  staffUsername?: string;
  /** Códigos de los invitados de demostración, por nombre (ana, luis, maria, pedro). */
  codes: Record<string, string>;
  /** Código que dejó de servir al reemitirlo. */
  revokedCode?: string;
}

/** Datos que solo viven en memoria. */
export interface TourSecrets {
  staffPassword?: string;
}

export interface Env {
  data: TourData;
  user: SessionUser | null;
  path: string;
  exists: (selector: string) => boolean;
  hasText: (selector: string, part: string) => boolean;
  /** Se hizo clic en ese elemento (declarado en `clicks`) durante este paso. */
  clicked: (selector: string) => boolean;
  /** Ese elemento (declarado en `watch`) apareció durante este paso. */
  seen: (selector: string) => boolean;
}

export interface FillContext {
  data: TourData;
  secrets: TourSecrets;
  update: (patch: Partial<TourData>) => void;
}

export interface Step {
  id: string;
  chapter: Chapter;
  /** Historias de usuario que muestra este paso. */
  stories: number[];
  title: string;
  text: string;
  /** Perfil con el que se hace. Sin valor: cualquiera. */
  role?: Role;
  /** Pantalla donde se hace; null si primero hace falta un evento. */
  path?: (data: TourData) => string | null;
  /** Qué resaltar (se usa el primero que exista). */
  target?: (data: TourData) => string[];
  /** Botón de ayuda para ir rápido. Devuelve un mensaje para mostrar, si hace falta. */
  fill?: { label: string; run: (ctx: FillContext) => string | void };
  /** Se cumple cuando la persona hizo la acción. Sin valor: paso informativo. */
  done?: (env: Env) => boolean;
  watch?: string[];
  clicks?: string[];
}

export type Chapter = "Inicio" | "Administrador" | "Staff" | "Control y cierre";

const eventPath = (section: string) => (d: TourData) => (d.eventId ? `/eventos/${d.eventId}/${section}` : null);
const LOGOUT = '[data-tour="logout"]';
const MANUAL = "form.manual";
const GROUP_BOX = ".scanner > .check:first-of-type input";

/** Lista de ejemplo: tres filas correctas y una con errores a propósito. */
export const SAMPLE_CSV = [
  "Nombres,Apellidos,Correo,Teléfono,Número de pases",
  "Ana,Demo,ana.demo@example.com,0990000001,3",
  "Luis,Demo,luis.demo@example.com,,1",
  "María,Demo,,,5",
  "Fila,Con errores,correo-incompleto,,0",
].join("\n");

const suffix = () => String(Math.floor(1000 + Math.random() * 9000));

function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
}

/** Mañana a las 19:00 en el formato de un campo de fecha y hora. */
function tomorrow(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T19:00`;
}

/** Rellena el código de un invitado de demostración en la pantalla de escaneo. */
function fillCode(key: string, name: string, group = false) {
  return {
    label: `Escribir el código de ${name}`,
    run: ({ data }: FillContext) => {
      setChecked(GROUP_BOX, group);
      const code = data.codes[key];
      if (!code) return `No tengo el código de ${name} en este dispositivo: cópialo de «Códigos y QR» del administrador.`;
      if (!setValue("#manual-code", code)) return "Primero elige el evento en la pantalla de escaneo.";
    },
  };
}

export const STEPS: Step[] = [
  {
    id: "welcome",
    chapter: "Inicio",
    stories: [],
    title: "Bienvenido a QR Eventos",
    text: "Este recorrido muestra las 32 historias de usuario haciendo las acciones de verdad. Hay tres perfiles: Administrador (organiza), Staff (escanea en la entrada) e Invitado (solo presenta su QR). Pulsa «Siguiente».",
  },
  {
    id: "login",
    chapter: "Inicio",
    stories: [1],
    title: "Entra como administrador",
    text: "Escribe tu usuario y contraseña de administrador y pulsa «Ingresar». Prueba antes una contraseña equivocada: el error no revela cuál dato falló. La sesión caduca tras 30 minutos sin uso.",
    target: () => ["main form", LOGOUT],
    done: (e) => e.user?.role === "ADMIN",
  },

  /* ---------- Administrador ---------- */
  {
    id: "staff-user",
    chapter: "Administrador",
    stories: [2],
    role: "ADMIN",
    title: "Crea un usuario Staff",
    text: "Escribe un usuario y una contraseña de al menos 8 caracteres y pulsa «Crear usuario». Luego entrarás con él para ver el otro perfil.",
    path: () => "/usuarios",
    target: () => ['form[aria-labelledby="create-title"]'],
    fill: {
      label: "Rellenar por mí",
      run: ({ secrets, update }) => {
        const username = `staff.demo.${suffix()}`;
        secrets.staffPassword = randomPassword();
        update({ staffUsername: username });
        setValue("#new-username", username);
        setValue("#new-password", secrets.staffPassword);
        return `Usuario: ${username} · Contraseña de prueba: ${secrets.staffPassword}`;
      },
    },
    done: (e) => e.hasText(".alert--ok", "Se creó el usuario Staff"),
  },
  {
    id: "event",
    chapter: "Administrador",
    stories: [3],
    role: "ADMIN",
    title: "Crea un evento",
    text: "Pon nombre, fecha y lugar, y pulsa «Crear evento». Cada evento tiene su propia lista y sus códigos; después se puede editar, desactivar o archivar.",
    path: () => "/eventos/nuevo",
    target: () => ["main form", 'a[href="/eventos/nuevo"]'],
    fill: {
      label: "Rellenar por mí",
      run: () => {
        setValue("#event-name", `Demo QR ${suffix()}`);
        setValue("#event-date", tomorrow());
        setValue("#event-venue", "Aula de demostración");
      },
    },
    done: (e) => e.path === "/eventos" && e.hasText(".alert--ok", "Evento creado"),
  },
  {
    id: "template",
    chapter: "Administrador",
    stories: [4],
    role: "ADMIN",
    title: "Descarga la plantilla",
    text: "Pulsa «Descargar plantilla de Excel». Trae las columnas nombres, apellidos, correo, teléfono y número de pases.",
    path: eventPath("importar"),
    target: () => ['a[href="/api/import-template"]'],
    clicks: ['a[href="/api/import-template"]'],
    done: (e) => e.clicked('a[href="/api/import-template"]'),
  },
  {
    id: "upload",
    chapter: "Administrador",
    stories: [5],
    role: "ADMIN",
    title: "Sube la lista de invitados",
    text: "Elige un archivo .xlsx o .csv y pulsa «Revisar archivo» para ver la vista previa antes de importar.",
    path: eventPath("importar"),
    target: () => ['section[aria-labelledby="step2"]'],
    fill: {
      label: "Usar lista de ejemplo",
      run: () => {
        if (!setFile("#import-file", "invitados-demo.csv", SAMPLE_CSV)) return "Abre primero la pantalla «Importar invitados».";
        return "Archivo de ejemplo cargado. Ahora pulsa «Revisar archivo».";
      },
    },
    done: (e) => e.exists('section[aria-labelledby="step3"]'),
  },
  {
    id: "validation",
    chapter: "Administrador",
    stories: [6],
    role: "ADMIN",
    title: "Revisa los errores y confirma",
    text: "El sistema indica la fila y la columna de cada error (la lista de ejemplo trae uno a propósito). Importa solo las filas válidas.",
    path: eventPath("importar"),
    target: () => ['section[aria-labelledby="step3"]'],
    done: (e) => e.exists('[aria-label="Resultado de la importación"]'),
  },
  {
    id: "codes",
    chapter: "Administrador",
    stories: [8],
    role: "ADMIN",
    title: "Códigos de 10 dígitos",
    text: "Cada invitado ya tiene un código de 10 dígitos: único en todo el sistema, aleatorio (no se puede adivinar) y con ceros a la izquierda si le tocan.",
    path: eventPath("codigos"),
    target: () => [".qr-card .code", ".summary"],
  },
  {
    id: "qr",
    chapter: "Administrador",
    stories: [9],
    role: "ADMIN",
    title: "Genera los QR",
    text: "Pulsa «Generar códigos y QR» para crearlos todos en lote. Con «Regenerar QR» se rehace la imagen sin cambiar el código.",
    path: eventPath("codigos"),
    target: () => [".generate"],
    done: (e) => e.exists(".generate .alert--ok"),
  },
  {
    id: "download",
    chapter: "Administrador",
    stories: [10, 32],
    role: "ADMIN",
    title: "Descarga en PNG o ZIP",
    text: "Descarga el PNG de una persona (solo QR o credencial completa) o pulsa «Descargar todos» para obtener un ZIP. Los archivos se llaman código_apellido_nombre.png.",
    path: eventPath("codigos"),
    target: () => ["section.toolbar"],
    clicks: [".qr-card a[download]", "section.toolbar .btn--primary"],
    done: (e) => e.clicked(".qr-card a[download]") || e.clicked("section.toolbar .btn--primary"),
  },
  {
    id: "guest-role",
    chapter: "Administrador",
    stories: [],
    role: "ADMIN",
    title: "El perfil del Invitado",
    text: "El invitado no inicia sesión: solo recibe y presenta su QR, que contiene únicamente el código, sin datos personales. Deja uno en pantalla si quieres escanearlo con un celular.",
    path: eventPath("codigos"),
    target: () => [".qr-card__img"],
  },
  {
    id: "manual-guest",
    chapter: "Administrador",
    stories: [7],
    role: "ADMIN",
    title: "Agrega un invitado a mano",
    text: "Llena los datos y pulsa «Agregar invitado»; recibe su código automáticamente. También puedes editar o desactivar; quien ya ingresó no se puede eliminar.",
    path: eventPath("invitados/nuevo"),
    target: () => ["main form"],
    fill: {
      label: "Rellenar por mí",
      run: () => {
        setValue("#guest-first", "Pedro");
        setValue("#guest-last", "Demo");
        setValue("#guest-passes", "2");
      },
    },
    done: (e) => e.hasText(".alert--ok", "Se agregó a"),
  },
  {
    id: "export",
    chapter: "Administrador",
    stories: [11],
    role: "ADMIN",
    title: "Exporta la lista a Excel",
    text: "Pulsa «Exportar a Excel»: incluye invitados, códigos y pases, como respaldo.",
    path: eventPath("invitados"),
    target: () => ['a[href$="/export.xlsx"]'],
    clicks: ['a[href$="/export.xlsx"]'],
    done: (e) => e.clicked('a[href$="/export.xlsx"]'),
  },
  {
    id: "credentials",
    chapter: "Administrador",
    stories: [31, 10],
    role: "ADMIN",
    title: "Credenciales para imprimir",
    text: "Elige un diseño (8 por hoja, una por hoja o tarjeta), revisa la vista previa y pulsa «Generar PDF». Al imprimir queda registrado quién y cuándo.",
    path: eventPath("imprimir"),
    target: () => ['section[aria-labelledby="pdf-title"]'],
    done: (e) => e.hasText(".alert--ok", "PDF listo"),
  },
  {
    id: "email",
    chapter: "Administrador",
    stories: [12],
    role: "ADMIN",
    title: "Envío del QR por correo",
    text: "Desde aquí se envía a uno, a los seleccionados o a los pendientes, y queda el estado «enviado» o «fallido». Sin un servidor de correo configurado, la app avisa que no está disponible.",
    path: eventPath("invitados"),
    target: () => ['[aria-label="Enviar por correo"]'],
  },
  {
    id: "reissue",
    chapter: "Administrador",
    stories: [13],
    role: "ADMIN",
    title: "Reemite un código",
    text: "Pulsa «Reemitir código» en un invitado (por ejemplo, Pedro), escribe el motivo y confirma. El código anterior deja de servir de inmediato.",
    path: eventPath("invitados"),
    target: () => [".guest form", 'button[aria-label^="Reemitir código de Pedro"]', 'button[aria-label^="Reemitir código"]'],
    fill: {
      label: "Escribir el motivo",
      run: () => (setValue('.guest form input[type="text"]', "Credencial perdida") ? undefined : "Primero pulsa «Reemitir código» en un invitado."),
    },
    watch: [".guest form"],
    clicks: ['.guest form button[type="submit"]'],
    done: (e) => e.seen(".guest form") && e.clicked('.guest form button[type="submit"]') && !e.exists(".guest form"),
  },
  {
    id: "to-staff",
    chapter: "Administrador",
    stories: [1, 2],
    title: "Cambia al perfil Staff",
    text: "Pulsa «Cerrar sesión» y entra con el usuario Staff que creaste. El tutorial te sigue. También puedes entrar como Staff desde un celular.",
    target: () => [LOGOUT, "main form"],
    fill: {
      label: "Escribir usuario Staff",
      run: ({ data, secrets }) => {
        if (!data.staffUsername || !secrets.staffPassword) return "Escribe el usuario y la contraseña del Staff que creaste.";
        if (!setValue("#username", data.staffUsername)) return "Primero cierra la sesión actual.";
        setValue("#password", secrets.staffPassword);
      },
    },
    done: (e) => e.user?.role === "STAFF",
  },

  /* ---------- Staff ---------- */
  {
    id: "staff-view",
    chapter: "Staff",
    stories: [2],
    role: "STAFF",
    title: "El Staff solo escanea",
    text: "Fíjate: no hay menú de eventos ni de usuarios. El servidor además rechaza cualquier intento del Staff de modificar listas.",
    target: () => [".topbar"],
  },
  {
    id: "choose-event",
    chapter: "Staff",
    stories: [14],
    role: "STAFF",
    title: "Elige el evento",
    text: "Toca el evento de demostración. Solo se validan códigos de su lista: un QR de otro evento se rechaza.",
    target: (d) => [`.choose[data-event-id="${d.eventId}"]`, ".choose-list", ".scanner__head"],
    done: (e) => e.exists(".scanner"),
  },
  {
    id: "camera",
    chapter: "Staff",
    stories: [15],
    role: "STAFF",
    title: "Escaneo con la cámara",
    text: "Permite la cámara y apunta a un QR: el resultado sale solo. Si se niega el permiso, la app explica cómo activarlo y deja digitar el código.",
    target: () => [".camera-box", ".scanner > .alert--warn"],
  },
  {
    id: "manual-code",
    chapter: "Staff",
    stories: [16],
    role: "STAFF",
    title: "Digita un código",
    text: "Escribe los 10 dígitos de Ana (solo se aceptan números) y pulsa «Validar código».",
    target: () => [MANUAL],
    fill: fillCode("ana", "Ana"),
    done: (e) => e.exists(".result--ok"),
  },
  {
    id: "result-ok",
    chapter: "Staff",
    stories: [17, 18],
    role: "STAFF",
    title: "Resultado válido",
    text: "Verde, con icono y texto, nombre y pases restantes: se descontó 1 pase. Pulsa «Siguiente» en la pantalla verde.",
    done: (e) => !e.exists(".result"),
  },
  {
    id: "duplicate",
    chapter: "Staff",
    stories: [20],
    role: "STAFF",
    title: "Evita el doble ingreso",
    text: "Valida a Ana dos veces seguidas (en menos de 10 segundos): la segunda avisa «Ya escaneado» sin descontar. Pulsa «Cancelar».",
    target: () => [MANUAL],
    fill: fillCode("ana", "Ana"),
    watch: [".result--warn"],
    done: (e) => e.seen(".result--warn") && !e.exists(".result"),
  },
  {
    id: "no-passes",
    chapter: "Staff",
    stories: [17, 18],
    role: "STAFF",
    title: "Agota los pases",
    text: "Luis tiene 1 solo pase: valida su código, cierra la pantalla y valídalo otra vez. Saldrá en rojo «Pases agotados».",
    target: () => [MANUAL],
    fill: fillCode("luis", "Luis"),
    watch: [".result--bad"],
    done: (e) => e.seen(".result--bad") && !e.exists(".result"),
  },
  {
    id: "group",
    chapter: "Staff",
    stories: [19],
    role: "STAFF",
    title: "Ingreso de un grupo",
    text: "Marca «Preguntar cuántas personas ingresan», valida a María, elige 3 con el botón + y confirma. Nunca permite más pases de los disponibles.",
    target: () => [".scanner > .check", MANUAL],
    fill: fillCode("maria", "María", true),
    watch: [".stepper", ".result--ok"],
    done: (e) => e.seen(".stepper") && e.seen(".result--ok") && !e.exists(".result"),
  },
  {
    id: "revoked",
    chapter: "Staff",
    stories: [17, 13],
    role: "STAFF",
    title: "Un código que ya no sirve",
    text: "Valida el código anterior de Pedro (o uno inventado, como 0000000000): sale en rojo con el motivo.",
    target: () => [MANUAL],
    fill: {
      label: "Escribir un código inválido",
      run: ({ data }) => {
        setChecked(GROUP_BOX, false);
        if (!setValue("#manual-code", data.revokedCode ?? "0000000000")) return "Primero elige el evento.";
      },
    },
    watch: [".result--bad"],
    done: (e) => e.seen(".result--bad") && !e.exists(".result"),
  },
  {
    id: "offline",
    chapter: "Staff",
    stories: [27],
    role: "STAFF",
    title: "Sin conexión",
    text: "Si activas el modo avión aparece un aviso claro y se bloquea la validación, para no dejar pasar a nadie sin registrarlo. Al volver la red, desaparece.",
    target: () => [".alert--offline", MANUAL],
  },
  {
    id: "to-admin",
    chapter: "Staff",
    stories: [1],
    title: "Vuelve como administrador",
    text: "Pulsa «Cerrar sesión» y entra otra vez con tu cuenta de administrador.",
    target: () => [LOGOUT, "main form"],
    done: (e) => e.user?.role === "ADMIN",
  },

  /* ---------- Control y cierre ---------- */
  {
    id: "dashboard",
    chapter: "Control y cierre",
    stories: [22],
    role: "ADMIN",
    title: "Panel en vivo",
    text: "Pases totales, consumidos, pendientes y porcentaje de asistencia. Se actualiza solo cada 5 segundos.",
    path: eventPath("panel"),
    target: () => [".summary--stats"],
  },
  {
    id: "history",
    chapter: "Control y cierre",
    stories: [23],
    role: "ADMIN",
    title: "Historial de escaneos",
    text: "Cada intento queda registrado con código, invitado, resultado, Staff, fecha y hora. Elige un resultado en el filtro.",
    path: eventPath("historial"),
    target: () => [".filters"],
    done: (e) => e.path.endsWith("/historial") && Boolean(document.querySelector<HTMLSelectElement>("#f-result")?.value),
  },
  {
    id: "revert",
    chapter: "Control y cierre",
    stories: [21],
    role: "ADMIN",
    title: "Revierte un ingreso",
    text: "Con el filtro en «Todos», pulsa «Revertir» en un ingreso, escribe el motivo y confirma. Quedan registrados usuario, fecha y motivo.",
    path: eventPath("historial"),
    target: () => ['form[aria-label="Revertir ingreso"]', 'button[aria-label^="Revertir ingreso"]', ".filters"],
    fill: {
      label: "Escribir el motivo",
      run: () => (setValue("#reason", "Escaneado por error") ? undefined : "Primero pulsa «Revertir» en un ingreso."),
    },
    done: (e) => e.hasText(".alert--ok", "Ingreso revertido"),
  },
  {
    id: "report",
    chapter: "Control y cierre",
    stories: [24],
    role: "ADMIN",
    title: "Reporte de asistencia",
    text: "Muestra quiénes ingresaron, quiénes no y los intentos rechazados. Pulsa «Descargar Excel» o «Guardar como PDF».",
    path: eventPath("reportes"),
    target: () => [".no-print .form__actions"],
    clicks: [".no-print a[download]"],
    done: (e) => e.clicked(".no-print a[download]"),
  },
  {
    id: "print-report",
    chapter: "Control y cierre",
    stories: [30],
    role: "ADMIN",
    title: "Imprime los reportes",
    text: "Cambia el tipo de reporte en la lista (asistencia, historial, listado o resumen). El PDF sale en A4 con evento, fecha, filtros y número de página, sin cortar filas.",
    path: eventPath("reportes"),
    target: () => [".filters"],
  },
  {
    id: "responsive",
    chapter: "Control y cierre",
    stories: [25],
    title: "Celular y computadora",
    text: "La misma dirección se adapta: en el celular el menú queda abajo, al alcance del pulgar; en la computadora, arriba y en columnas. Cambia el tamaño de la ventana o ábrela en un teléfono.",
  },
  {
    id: "security",
    chapter: "Control y cierre",
    stories: [26],
    title: "Seguridad",
    text: "Conexión HTTPS, contraseñas cifradas con bcrypt, sesión en una cookie protegida, bloqueo tras varios intentos fallidos, permisos por perfil y QR sin datos personales.",
  },
  {
    id: "scale",
    chapter: "Control y cierre",
    stories: [28],
    title: "Listas grandes",
    text: "Se probó con 5.000 invitados (importar, códigos, ZIP y Excel) y el PDF con 1.000. Los archivos pesados se preparan en segundo plano con barra de avance.",
  },
  {
    id: "privacy",
    chapter: "Control y cierre",
    stories: [29],
    role: "ADMIN",
    title: "Borra los datos de la demostración",
    text: "En tu evento pulsa «Archivar», abre la pestaña «Archivados», pulsa «Eliminar definitivamente» y escribe su nombre. Así se protegen los datos personales. Al terminar, desactiva el Staff de prueba en «Usuarios».",
    path: () => "/eventos",
    target: (d) => [
      `[data-event-id="${d.eventId}"] form`,
      `[data-event-id="${d.eventId}"] [data-tour="archive"]`,
      `[data-event-id="${d.eventId}"]`,
      '[data-tour="tab-archived"]',
    ],
    done: (e) => e.hasText(".alert--ok", "Se eliminó el evento"),
  },
  {
    id: "end",
    chapter: "Control y cierre",
    stories: [],
    title: "¡Recorrido completo!",
    text: "Hecha con React, Vite y TypeScript en la pantalla; Node.js y Express en el servidor; PostgreSQL con Prisma como base de datos. Publicada en Render con la base en Neon. Abre «Índice» para repasar cualquier historia.",
  },
];

/** Primer paso que muestra una historia (para saltar desde el índice). */
export const stepForStory = (story: number) => STEPS.findIndex((s) => s.stories.includes(story));

export const firstStepOfChapter = (chapter: Chapter) => STEPS.findIndex((s) => s.chapter === chapter);
