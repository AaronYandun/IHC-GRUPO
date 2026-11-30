# CLAUDE.md

## Descripción del proyecto

Aplicación web para generar y validar códigos QR en eventos (Taller 1, Interacción Humano Computador, PUCE Ibarra).

- El **administrador** carga un Excel con invitados. El sistema asigna a cada uno un **código numérico único de 10 dígitos** y genera su **QR**.
- El **staff** escanea el QR en la entrada y el sistema **descuenta pases** hasta agotarlos.
- Roles: **Administrador**, **Staff** e **Invitado** (el invitado no inicia sesión; solo recibe y presenta su QR).

Documentos de referencia (en orden de prioridad):
1. [docs/historias-nuevas.md](docs/historias-nuevas.md): HU-30, HU-31, HU-32 y cambios de prioridad. **Tiene prioridad.**
2. [docs/historias-usuario.md](docs/historias-usuario.md): HU-01 a HU-29 (transcripción de `Taller_1.docx`).
3. [docs/plan-de-fases.md](docs/plan-de-fases.md): fases y su estado. Actualizarlo al cerrar cada fase.

## Stack

- Monorepo con `/client` y `/server`.
- **Client:** React + Vite + TypeScript.
- **Server:** Node.js + Express + TypeScript.
- **Base de datos:** PostgreSQL en Docker Compose; **Prisma** para esquema y migraciones.
- **Validación de entradas:** Zod. **Pruebas:** Vitest.
- Librerías sugeridas: ExcelJS (Excel), qrcode (generar QR), html5-qrcode (escanear), archiver (ZIP), bcrypt (contraseñas), PDFKit y @napi-rs/canvas (credenciales y reportes).

## Estructura de carpetas

```
/
├── CLAUDE.md
├── package.json              # raíz del monorepo (npm workspaces: server, client)
├── docker-compose.yml        # PostgreSQL 17 para desarrollo (perfil "correo": servidor de correo de prueba)
├── Dockerfile, docker-compose.prod.yml, Caddyfile   # producción con HTTPS (ver docs/despliegue.md)
├── render.yaml           # publicación en Render con base en Supabase (docs/despliegue-render.md)
├── .env / .env.example       # .env NO se versiona; .env.example sí
├── docs/
│   ├── historias-usuario.md
│   ├── historias-nuevas.md
│   └── plan-de-fases.md
├── client/                   # React + Vite + TypeScript
│   └── src/                  # tour/ (modo tutorial: pasos por historia de usuario), main.tsx, App.tsx (rutas), páginas (EventsPage, ImportPage, CodesPage, GuestsPage, GuestFormPage, ScanPage, UsersPage...), QrScanner (cámara), feedback (sonido/vibración), api.ts, styles.css, pruebas *.test.tsx
└── server/                   # Express + TypeScript (ESM, NodeNext: imports con extensión .js)
    ├── prisma.config.ts      # lee el .env de la raíz
    ├── prisma/               # schema.prisma y migrations/
    └── src/
        ├── index.ts          # arranque del servidor
        ├── app.ts            # createApp(): middlewares y rutas
        ├── auth/             # contraseñas (bcrypt), sesiones, middleware de roles, esquemas Zod
        ├── events/           # esquemas Zod de eventos y su prueba de integración
        ├── codes/            # generador de códigos de 10 dígitos únicos (+ pruebas)
        ├── qr/               # render del QR en PNG, nombres de archivo y ZIP en segundo plano (zipJobs)
        ├── credentials/      # diseño de credenciales y render en PDF (PDFKit) y PNG (canvas)
        ├── reports/          # consultas del panel, historial y reportes
        ├── email/            # envío del QR por correo (SMTP opcional)
        ├── guests/           # reglas de invitado (compartidas con la importación), alta/edición/borrado y exportación a Excel
        ├── scan/             # validación del código y descuento atómico de pases (+ pruebas de concurrencia)
        ├── import/           # plantilla, lectura de xlsx/csv, validación de invitados (+ pruebas)
        ├── routes/           # auth.ts, users.ts, events.ts guestImport.ts (plantilla e importación), guests.ts (códigos, QR) qrDownloads.ts (PNG y ZIP), guestAdmin.ts (listado, alta, edición, borrado y Excel) y scan.ts (verificación en el ingreso)
        ├── scripts/          # seed-admin.ts (administrador inicial)
        ├── db.ts             # cliente Prisma (adaptador pg) y ping
        ├── config/env.ts     # validación del entorno con Zod
        ├── generated/        # cliente Prisma generado (no se versiona)
        └── test/setup.ts
```

## Comandos útiles

Todos desde la raíz del repositorio (PowerShell):

```powershell
npm install                 # instala todo y genera el cliente de Prisma
Copy-Item .env.example .env # primera vez; luego edita las claves de .env
npm run db:up               # levanta PostgreSQL con Docker Compose (espera a que esté listo)
npm run db:migrate          # aplica migraciones (prisma migrate dev)
npm run db:seed             # crea el administrador inicial (ADMIN_USERNAME / ADMIN_PASSWORD del .env)
npm run dev:server          # API en http://localhost:3000
npm run dev:client          # cliente en http://localhost:5173 (proxy /api -> 3000)
npm run dev:client:https    # cliente con HTTPS en la red local (para usar la cámara desde un celular)
npm test                    # Vitest en server y client
npm run typecheck           # tsc en server y client
npm run build               # compila server y client
npm run db:studio           # explorador visual de la base
npm run db:down             # apaga PostgreSQL (los datos quedan en el volumen)
```

Las pruebas que usan la base (`*.integration.test.ts` y `db.schema.test.ts`) se **omiten con aviso** si PostgreSQL no responde; para que cuenten hay que correr `npm run db:up` y `npm run db:migrate` antes.

## Reglas del proyecto

**Idioma y estilo**
- Interfaz y mensajes al usuario en español (Ecuador). Código y nombres en inglés, comentarios en español.

**Proceso**
- Trabajamos por fases. **No adelantes funciones de fases futuras.**
- Cada fase termina con: (1) pruebas automáticas pasando, (2) un resumen corto de lo hecho, (3) la lista de pruebas manuales que debe hacer el usuario y (4) un commit de Git.

**Códigos y QR**
- El código de 10 dígitos se guarda como texto (`CHAR(10)`), **nunca como número**, para conservar los ceros a la izquierda. Es único en todo el sistema, aleatorio criptográfico (`crypto.randomInt`, no `Math.random`) y no secuencial.
- El QR contiene **solo el código**, nunca datos personales.

**Pases**
- El descuento de pases es **una sola operación atómica en la base de datos** (un `UPDATE ... WHERE passes_remaining >= n` con `RETURNING`). Nunca leer, calcular y escribir por separado.

**Secretos y datos**
- Claves y secretos solo en `.env`; `.env` va en `.gitignore`. Mantener un `.env.example` sin valores reales.
- Datos de ejemplo siempre ficticios.

**Interfaz**
- Diseño móvil primero. Textos grandes en la pantalla de escaneo y contraste alto.
- El resultado de un escaneo nunca depende solo del color: verde o rojo **más texto e icono**.

**Seguridad**
- Contraseñas con bcrypt, sesión en cookie `httpOnly`, validar todas las entradas (Zod) y el error de login no revela qué campo falló.
