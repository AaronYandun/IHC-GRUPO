# Informe de cumplimiento

Estado al cierre de las 13 fases. **✅** hecho y con pruebas automáticas · **⚠️** hecho con una limitación o sin verificar en el mundo real.

Pruebas automáticas: **429 del servidor** (con PostgreSQL real) y **199 del cliente**.

## Historias de usuario

| HU | Historia | Estado | Observación |
|---|---|---|---|
| 01 | Inicio de sesión | ✅ | Error genérico; expira a los 30 min sin actividad (12 h máximo). |
| 02 | Roles (versión mínima) | ✅ | Admin crea, activa y desactiva Staff. No hay cambio ni restablecimiento de contraseña. |
| 03 | Eventos | ✅ | Crear, editar, desactivar, archivar y restaurar. |
| 04 | Plantilla de Excel | ✅ | |
| 05 | Cargar listado | ✅ | .xlsx y .csv, 5 MB y 10.000 filas, con vista previa. |
| 06 | Validación de datos | ✅ | Errores por fila y columna; importar solo válidas o cancelar. |
| 07 | Gestión manual | ✅ | Quien ya ingresó solo se desactiva. |
| 08 | Código de 10 dígitos | ✅ | El supuesto «si el Excel ya trae el código, se valida» **no** se implementó. |
| 09 | Generación de QR | ✅ | En lote y regeneración sin cambiar el código. |
| 10a | PNG individual y ZIP | ✅ | |
| 10b | PDF en formato credencial | ✅ | |
| 11 | Excel con códigos | ✅ | |
| 12 | Envío por correo | ⚠️ | Probado con un envío simulado; falta probar con un servidor SMTP real. |
| 13 | Revocar o reemitir | ✅ | |
| 14 | Selección de evento | ✅ | |
| 15 | Escaneo con cámara | ⚠️ | Implementado; falta probar con una cámara real y medir los 2 s de lectura (el servidor responde muy por debajo). |
| 16 | Ingreso manual | ✅ | |
| 17 | Resultado de la validación | ✅ | Color, icono y texto. Sonido y vibración sin probar en un celular. |
| 18 | Descuento de pases | ✅ | Una sola sentencia atómica. |
| 19 | Varias personas | ✅ | |
| 20 | Doble consumo | ✅ | Probado con escaneos simultáneos. |
| 21 | Reversión | ✅ | Con usuario, fecha y motivo. |
| 22 | Panel en tiempo real | ✅ | Se actualiza cada 5 s. |
| 23 | Historial | ✅ | |
| 24 | Reporte final | ✅ | Excel y PDF. |
| 25 | Diseño responsive | ⚠️ | Móvil primero; falta probar en Android e iOS reales. |
| 26 | Seguridad | ✅ | bcrypt, cookie httpOnly, bloqueo por intentos, HTTPS en producción (probado en local). |
| 27 | Conexión inestable | ⚠️ | Se cumple con el aviso «Sin conexión»; **no** hay modo offline con sincronización. |
| 28 | Listas grandes | ✅ | 5.000 invitados (importar, códigos, ZIP, Excel); PDF probado con 1.000. |
| 29 | Datos personales | ✅ | Anonimizar o eliminar un evento archivado. |
| 30 | Impresión de reportes | ⚠️ | PDF A4 completo; falta imprimir en papel. |
| 31 | Impresión de credenciales | ⚠️ | Tres diseños y registro de impresiones; falta imprimir en papel y medir la tarjeta. El registro se hace al pulsar «Imprimir». |
| 32 | Descarga en PNG | ✅ | Solo QR o credencial completa, suelta o en ZIP en segundo plano. |

## Cambios pedidos sobre el documento
- HU-02 (mínima) y HU-16 pasaron a la primera parte: ✅
- HU-10 dividida (PNG/ZIP primero, PDF después): ✅
- HU-30, HU-31 y HU-32 agregadas: ✅

## Reglas del proyecto

| Regla | Estado |
|---|---|
| Interfaz en español; código en inglés; comentarios en español | ✅ |
| Fases con pruebas, resumen, pruebas manuales y commit | ✅ (las fases 9 a 13 se entregaron seguidas, a tu pedido) |
| Código `CHAR(10)`, único, aleatorio criptográfico | ✅ |
| QR solo con el código | ✅ |
| Descuento atómico | ✅ |
| Secretos solo en `.env`; datos ficticios | ✅ |
| Móvil primero; resultado con color, texto e icono | ✅ |
| bcrypt, cookie httpOnly, validación, error de login genérico | ✅ |

**Stack:** el pedido, salvo que las credenciales y reportes usan PDFKit y @napi-rs/canvas en lugar de Puppeteer.

## Sin verificar
- Las pantallas de las fases 8 a 13 no se revisaron en un navegador (solo con pruebas automáticas).
- Cámara y celular reales, impresora, servidor de correo real (incluido el de prueba de `docker compose --profile correo`).
- Publicación en un servidor con dominio. La imagen de producción se construyó y probó en este equipo con HTTPS local.

## Pendientes conocidos
- `npm audit` informa 10 avisos en dependencias (3 altos, en una librería interna de la CLI de Prisma, y 7 moderados). No se forzaron actualizaciones incompatibles.
- En este equipo Windows rechaza a veces conexiones locales (`EACCES`) al correr todas las pruebas juntas. Si `npm test` falla así, repítelo o corre el archivo que falló.
- Los trabajos de ZIP, PDF y correo viven en memoria: se pierden si el servidor se reinicia.

## Pruebas manuales finales (fases 9 a 13)
1. **Credenciales:** en «Invitados», imprime una, varias y «todos»; prueba los tres diseños en papel al 100 % y mide la tarjeta. Revisa «Pendientes de imprimir» y el contador.
2. **Credencial PNG y ZIP:** en «Códigos y QR», descarga una y un ZIP con la credencial completa.
3. **Grupos:** activa «Preguntar cuántas personas ingresan» y registra 2 de 5.
4. **Panel:** déjalo abierto mientras escaneas desde otro dispositivo.
5. **Historial:** filtra y revierte un ingreso.
6. **Reportes:** imprime y guarda en PDF los cuatro; abre el Excel de asistencia.
7. **Reemitir:** reemite un código y escanea el anterior (debe salir en rojo).
8. **Correo:** `docker compose --profile correo up -d`, configura `SMTP_HOST=localhost` y `SMTP_PORT=1025`, reinicia la API, envía y revisa http://localhost:8025.
9. **Sin conexión:** apaga el Wi‑Fi en el celular en la pantalla de escaneo.
10. **Datos:** archiva un evento de prueba y anonimízalo; elimina otro.
