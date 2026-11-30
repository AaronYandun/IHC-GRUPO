# Despliegue en producción

Necesitas un servidor con Docker y, para HTTPS público, un dominio que apunte a él.

1. Copia el proyecto al servidor y crea el archivo `.env` a partir de `.env.example` con **claves nuevas y largas**
   (`POSTGRES_PASSWORD`, `ADMIN_PASSWORD`) y agrega `DOMAIN=tu-dominio.com`. Usa letras y números en la clave de la base (va dentro de una URL).
2. Levanta todo (aplica las migraciones al arrancar):

   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
3. Crea el administrador (una sola vez):

   ```bash
   docker compose -f docker-compose.prod.yml exec app node dist/scripts/seed-admin.js
   ```
4. Abre `https://tu-dominio.com`. Caddy obtiene y renueva el certificado. Con `DOMAIN=localhost` usa un certificado local (el navegador pedirá aceptarlo).

## Respaldo y restauración

```bash
docker compose -f docker-compose.prod.yml exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' > respaldo.sql
docker compose -f docker-compose.prod.yml exec -T db sh -c 'psql -U "$POSTGRES_USER" "$POSTGRES_DB"' < respaldo.sql
```

El respaldo contiene datos personales: guárdalo cifrado y bórralo cuando ya no haga falta.

## Límites conocidos
- Un solo servidor de aplicación: los trabajos de ZIP/PDF/correo y el bloqueo de intentos viven en memoria.
- Sin modo sin conexión: sin red no se valida ningún ingreso (se avisa en pantalla).
