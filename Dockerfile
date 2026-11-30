# Imagen de producción: compila el cliente y el servidor; la API entrega la web.
FROM node:24-bookworm AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/prisma.config.ts server/
COPY server/prisma server/prisma
COPY client/package.json client/
RUN npm ci
COPY . .
RUN npm run build
# Descarga ahora el motor de migraciones, para no necesitar internet al arrancar
RUN cd server && npx prisma -v

FROM node:24-bookworm
WORKDIR /app
ENV NODE_ENV=production CLIENT_DIST=/app/client/dist
COPY --from=build --chown=node:node /app /app
USER node
WORKDIR /app/server
EXPOSE 3000
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
