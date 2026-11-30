# Plan de fases

Leyenda: ✅ hecha · ⏳ pendiente · 🔄 en curso

Cada fase termina con: pruebas automáticas pasando, resumen corto, lista de pruebas manuales para el usuario y un commit de Git. No se adelantan funciones de fases futuras.

| Fase | Nombre | Historias | Estado |
|---|---|---|---|
| 0 | Preparación: lectura de historias, `CLAUDE.md`, docs | — | ✅ hecha |
| 1 | Base del proyecto y base de datos | Monorepo, Docker Compose, Prisma, Vitest, esquema inicial; base de HU-25 (responsive) | ✅ hecha |
| 2 | Login y roles | HU-01, HU-02 (mínima: admin/staff) | ✅ hecha (pruebas manuales de interfaz a cargo del usuario) |
| 3 | Eventos | HU-03 | ✅ hecha (pruebas manuales de interfaz a cargo del usuario) |
| 4 | Plantilla e importación de Excel | HU-04, HU-05, HU-06 | ✅ hecha (pruebas manuales de interfaz a cargo del usuario) |
| 5 | Códigos y QR | HU-08, HU-09 | ✅ hecha (pruebas manuales de interfaz a cargo del usuario) |
| 6 | Descarga PNG y ZIP | HU-10a, HU-32 | ✅ hecha (pruebas manuales de interfaz a cargo del usuario) |
| 7 | Escaneo y descuento de pases | HU-14, HU-15, HU-16, HU-17, HU-18, HU-20 | ✅ hecha (cámara real y celular: a cargo del usuario) |
| 8 | Invitados, listado y Excel con códigos | HU-07, HU-11 | ✅ hecha (pruebas manuales de interfaz a cargo del usuario) |
| 9 | Impresión de credenciales | HU-31, HU-10b (PDF credencial) | ✅ hecha (impresión en papel real: a cargo del usuario) |
| 10 | Panel, historial y varias personas por escaneo | HU-22, HU-23, HU-19 | ⏳ pendiente |
| 11 | Reportes e impresión de reportes | HU-24, HU-30 | ⏳ pendiente |
| 12 | Revocar, revertir y correo | HU-13, HU-21, HU-12 | ⏳ pendiente |
| 13 | Offline, rendimiento, seguridad y despliegue | HU-27, HU-28, HU-26, HU-29, HU-25 (cierre) | ⏳ pendiente |

## Notas de alcance por fase

- **Fase 1:** solo estructura. Sin pantallas de negocio. Esquema Prisma inicial (usuarios, eventos, invitados, escaneos) con `code CHAR(10)` único y restricciones CHECK (código de 10 dígitos, pases restantes entre 0 y el total). Servidor con `/api/health`.
  - Verificada con Docker Desktop: migración `init` aplicada, sin diferencias entre migración y esquema, 25 pruebas del servidor (incluidas las de `db.schema.test.ts`) y 5 del cliente pasando, y `/api/health` responde `{"status":"ok","database":"up"}`.
- **Fase 2:** versión mínima de roles. El Staff solo ve la pantalla de verificación (aún un aviso, el escaneo es de la Fase 7); el Administrador ve todo. Bcrypt (costo 12), sesión en cookie httpOnly + SameSite=Lax (Secure en producción) guardada en la tabla `sessions` con solo el hash del token, caducidad por 30 min de inactividad y 12 h máximo (configurable en `.env`), error de login genérico. El administrador crea Staff, lista usuarios y activa/desactiva Staff (desactivar cierra sus sesiones). Administrador inicial con `npm run db:seed` (ADMIN_USERNAME/ADMIN_PASSWORD del `.env`).
  - Fuera de alcance, para después: restablecer contraseña, cambiar la propia contraseña, bloqueo por intentos fallidos (Fase 13), crear otros administradores.
- **Fase 3:** solo el administrador gestiona eventos (nombre, fecha y hora, lugar). Se pueden crear, editar, desactivar/activar, archivar y restaurar; **no hay borrado** para no perder invitados ni historial. Un evento archivado no se edita hasta restaurarlo. La lista oculta los archivados salvo con el filtro «Archivados». El cliente incorpora react-router (`/eventos`, `/eventos/nuevo`, `/eventos/:id/editar`, `/usuarios`) y una barra de navegación para el administrador.
  - Fuera de alcance: el Staff elige el evento activo en la Fase 7 (HU-14); conteos de invitados por evento llegan con la importación (Fase 4).
- **Fase 4:** el administrador descarga la plantilla (.xlsx con hoja «Invitados» e «Instrucciones»), sube un .xlsx o .csv (máx. 5 MB y 10.000 filas), ve una vista previa y un reporte de errores por fila y columna, y confirma importar solo las filas válidas (o cancela). Sin estado en el servidor: la vista previa y la importación reciben el mismo archivo y lo validan otra vez; la importación es una transacción con un candado por evento (un doble clic no duplica).
  - **Decisión:** `guests.code` pasó a ser opcional (NULL). Los invitados se importan **sin código**; la Fase 5 debe asignar código a todo invitado con `code IS NULL` (en lote y automáticamente al importar o agregar uno). Un código ya presente en el Excel (supuesto del Taller) no está soportado: la plantilla no trae esa columna.
  - **Reglas de validación:** nombres y apellidos obligatorios (máx. 80); correo opcional y válido; teléfono opcional (7 a 15 dígitos); pases entero de 1 a 100. **Duplicado** = mismo correo, o mismos nombres + apellidos + teléfono (sin tildes ni mayúsculas), dentro del archivo o ya registrado en el evento. Las filas vacías entre datos se reportan y se ignoran.
  - La inyección de fórmulas se atendió en la Fase 8 (exportación). **Fase 13:** revisar el riesgo de archivos .xlsx comprimidos maliciosos (hoy solo se limita el tamaño y las filas).
- **Fase 5:** cada invitado recibe un código de 10 dígitos al importarse (aleatorio con `crypto.randomInt`, texto con ceros a la izquierda, único en todo el sistema: se descartan los que ya existen y la restricción única de la base es la última barrera, con reintento). La pantalla «Códigos y QR» (`/eventos/:id/codigos`) muestra el resumen, genera en lote los códigos y QR pendientes y permite regenerar el QR de una persona. El QR es un PNG (corrección de errores Q, margen de 4 módulos) que contiene **solo el código**; se dibuja al pedirlo (`GET /api/guests/:id/qr.png?size=`) y la base guarda únicamente `qr_generated_at`, así nunca puede quedar un QR distinto del código. Regenerar actualiza esa fecha y deja código e imagen idénticos. Las pruebas decodifican el PNG como lo haría una cámara.
  - La lista de invitados de esta fase es mínima (paginada de 20 en 20, con código y QR). El listado completo con filtros, edición y exportación es de la Fase 8 y se construye sobre `GET /api/events/:id/guests`.
  - Un QR exige haber sido generado: el endpoint de imagen responde 404 si el invitado no tiene código o su QR no se generó. Solo el administrador ve códigos y QR.
- **Fase 6:** en «Códigos y QR» el administrador descarga el PNG de un invitado, o un ZIP de varios (los que marque, incluso de varias páginas, hasta 2.000) o de todos. Los archivos se llaman `codigo_apellido_nombre.png` (sin tildes ni caracteres peligrosos), son de **1024 × 1024 px** con margen blanco, y el ZIP se llama `qr_evento_AAAA-MM-DD.zip`. El ZIP se arma **en segundo plano**: la petición responde 202 con un trabajo, el cliente consulta el avance («Preparando el ZIP: 120 de 500 QR (24 %)» con barra) y al terminar la descarga empieza sola, con un enlace de respaldo. Solo entran los invitados con QR ya generado; los demás se cuentan como omitidos.
  - **Rendimiento:** el PNG se escribe directamente (1 bit por píxel, módulos de tamaño entero): ~0,7 ms por QR a 1024 px, unas 100 veces menos que con un lienzo RGBA, así 5.000 QR caben en segundos y el servidor sigue atendiendo peticiones durante el trabajo.
  - **Trabajos:** viven en memoria y los archivos en una carpeta temporal; se borran a los 30 minutos y al reiniciar el servidor. Un trabajo solo lo ve quien lo pidió; máximo 1 en curso por usuario y 4 en total. Si el servidor se reinicia a mitad de un ZIP, hay que pedirlo de nuevo.
  - **Fuera de alcance:** la «credencial completa» en PNG (nombre, evento, lugar…) depende del diseño de credencial de la Fase 9.
- **Fase 7:** el Staff (y el administrador, en «Escanear») elige un evento **activo**, escanea con la cámara (html5-qrcode) o digita los 10 dígitos, y ve el resultado a pantalla completa con color, icono y texto: ✔ verde «Ingreso permitido» con nombre y pases restantes; ✖ rojo «Pases agotados», «El código no existe», «El QR no es un código de entrada válido», «Este código pertenece a otro evento» o «Código revocado o invitado desactivado»; ! amarillo «Ya escaneado». Sonido y vibración opcionales.
  - **Descuento atómico:** una sola sentencia `UPDATE guests SET remaining_passes = remaining_passes - n WHERE id = ... AND active AND remaining_passes >= n RETURNING`. Además, los escaneos de un mismo invitado se serializan con un candado de transacción para que el segundo vea al primero.
  - **«Ya escaneado» (HU-20):** un reescaneo dentro de `SCAN_DUPLICATE_SECONDS` (10 por defecto, en `.env`) no descuenta; el Staff puede confirmar «Registrar otro ingreso». Todo intento queda en `scans` (se agregaron los resultados `INVALID` y `DUPLICATE`).
  - **Privacidad:** al Staff solo se le muestra nombre y pases; de un código de otro evento no se revela nada.
  - **Cámara:** los navegadores solo la permiten en HTTPS o en `localhost`. Para probar con celular en la red local: `npm run dev:client:https` (certificado de prueba; el navegador pide aceptar la advertencia). El ingreso manual funciona siempre.
  - Un pase por escaneo; varias personas por escaneo (HU-19) llega en la Fase 10. El modo sin conexión es de la Fase 13: hoy, si no hay red, se avisa «Sin conexión: no se registró el ingreso».
- **Fase 8:** pantalla «Invitados» por evento (`/eventos/:id/invitados`) con búsqueda sin importar tildes (nombre, correo, teléfono o código), filtros (ya ingresaron, no han ingresado, inactivos), resumen y paginación de 20. El administrador agrega (el código se asigna solo; el QR se genera en «Códigos y QR»), edita, desactiva/activa y elimina. «Exportar a Excel» descarga todo el evento con código (como texto, con sus ceros), pases asignados, usados y restantes, estado y si tiene QR, más una hoja «Evento».
  - **Reglas:** mismas validaciones y regla de duplicados que la importación. El código no se edita. El total de pases se puede cambiar conservando los usados, nunca por debajo de ellos (una sola sentencia atómica). **Ya ingresó** (tiene un escaneo válido o pases descontados) ⇒ no se elimina, solo se desactiva. Al eliminar a quien no ingresó, sus intentos rechazados quedan en el historial sin el vínculo. Evento archivado: solo consulta y exportación.
  - **Excel:** los textos que empiecen como una fórmula (`=`, `@`, o `+`/`-` que no sean un teléfono) se anteponen con un apóstrofo.
- **Fase 9:** desde «Invitados» se imprime la credencial de uno, de los seleccionados, de todos o de los que cumplen la búsqueda/filtro (incluido «Pendientes de imprimir»). Diseños: 8 por hoja A4 (con guías de corte), una por hoja A4 y tarjeta 85 × 54 mm. Cada credencial lleva QR, nombre, evento, fecha, lugar, pases y el código bajo el QR. Vista previa, PDF generado en el servidor en segundo plano, «Imprimir» (registra quién, cuándo y cuántas veces), «Guardar como PDF» (no registra) y credencial completa en PNG, suelta o en ZIP.
  - Se usó **PDFKit** y **@napi-rs/canvas** en vez de Puppeteer: no descargan un navegador, el PDF es vectorial y soporta miles de credenciales. La fuente DejaVu va incluida (tildes y ñ iguales en cualquier equipo). Los invitados desactivados o sin código no se imprimen.
- **Fase 11:** HU-30 reutiliza la vista de impresión A4 (evento, fecha de generación, filtros, número de página, filas sin cortar).
- **Fase 13:** limitar intentos de login (fuerza bruta), HU-27 modo offline, HU-28 prueba con 5.000+ registros, HU-26 revisión de seguridad/HTTPS, HU-29 anonimizar o eliminar datos al cerrar el evento, despliegue.

## Prioridad original del documento vs. corregida

El documento original proponía HU-02 y HU-16 en una segunda fase; ahora van en la primera parte (Fases 2 y 7). HU-10 se divide en HU-10a (PNG, Fase 6) y HU-10b (PDF credencial, Fase 9). Ver [historias-nuevas.md](historias-nuevas.md).
