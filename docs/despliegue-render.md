# Publicar en Render con la base en Supabase

Resultado: un enlace `https://qr-eventos-XXXX.onrender.com` que funciona en computadora y celular (con cámara, porque es HTTPS).

**No escribas contraseñas ni la conexión de la base en el repositorio ni en chats.** Solo van en el panel de Render.

## 1. Base de datos en Supabase
1. En https://supabase.com crea una cuenta (puedes entrar con GitHub) y pulsa **New project**.
2. Nombre: `qr-eventos`. **Database password:** larga, solo letras y números. Guárdala. Región: **East US (North Virginia)**.
3. Cuando termine, pulsa **Connect** (arriba) y copia la cadena de **Session pooler** (puerto 5432). No uses «Direct connection».
4. En esa cadena cambia `[YOUR-PASSWORD]` por tu contraseña y agrega al final:

```
?sslmode=require&uselibpqcompat=true
```

Debe quedar así: `postgresql://postgres.xxxx:CLAVE@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require&uselibpqcompat=true`

## 2. Aplicación en Render
1. En https://render.com crea una cuenta con GitHub.
2. **New +** → **Blueprint** → elige el repositorio `IHC-GRUPO`. Render lee `render.yaml`.
3. Completa los dos datos que pide:
   - `DATABASE_URL`: la cadena del paso 1.
   - `ADMIN_PASSWORD`: la contraseña que tendrá el usuario `admin` (mínimo 8 caracteres, distinta de la de la base).
4. Pulsa **Apply**. La primera construcción tarda varios minutos. Al arrancar crea las tablas y el usuario `admin`.
5. Abre el enlace que muestra Render, entra como `admin` y crea los usuarios Staff.

Cada `git push` a `main` vuelve a publicar la aplicación.

## Límites del plan gratuito
- Render duerme la app tras 15 minutos sin uso; despertarla tarda cerca de un minuto. **Ábrela antes del evento.**
- Supabase pausa el proyecto tras una semana sin actividad; se reactiva desde su panel.
- Sin copias de seguridad automáticas: exporta el Excel de cada evento.
- El envío de correo puede no funcionar en el plan gratuito de Render (no probado).
- La conexión con la base va cifrada; con `sslmode=require` no se verifica el certificado del servidor.

## Si algo falla
En Render → tu servicio → **Logs**. Errores habituales: contraseña mal copiada en `DATABASE_URL`, usar «Direct connection» (no conecta desde Render) o `ADMIN_PASSWORD` de menos de 8 caracteres.
