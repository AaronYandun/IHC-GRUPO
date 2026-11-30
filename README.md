# IHC-GRUPO · QR Eventos

Aplicación web para generar y validar códigos QR en eventos (Interacción Humano Computador, PUCE Ibarra).

- El **administrador** crea eventos, importa invitados desde Excel, genera códigos y QR, imprime credenciales y revisa reportes.
- El **Staff** escanea el QR (o digita el código) en la entrada; el sistema descuenta pases.

## Tecnologías
React + Vite + TypeScript · Node.js + Express + TypeScript · PostgreSQL + Prisma · Zod · Vitest

## Ejecutar en tu computadora
Necesitas Node.js 22 o superior y Docker Desktop.

```powershell
npm install
Copy-Item .env.example .env   # cambia las claves
npm run db:up
npm run db:migrate
npm run db:seed
npm run dev:server            # en una terminal
npm run dev:client            # en otra terminal: http://localhost:5173
```

## Modo tutorial
El botón **Tutorial** recorre las 32 historias de usuario con los perfiles Administrador y Staff, haciendo las acciones de verdad. Guía para exponer: [docs/tutorial.md](docs/tutorial.md).

## Documentación
- [Historias de usuario](docs/historias-usuario.md) y [cambios](docs/historias-nuevas.md)
- [Plan de fases](docs/plan-de-fases.md)
- [Informe de cumplimiento](docs/cumplimiento.md)
- [Publicar en Render + Supabase](docs/despliegue-render.md)
- [Despliegue en un servidor propio con Docker](docs/despliegue.md)
