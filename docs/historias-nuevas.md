# Historias nuevas y cambios de prioridad

Este archivo **tiene prioridad** sobre `docs/historias-usuario.md` (transcripción del Taller 1).

## Cambios de prioridad

1. **HU-02 (roles, versión mínima admin/staff)** pasa a la primera parte del proyecto (Fase 2). Versión mínima: dos roles, el Staff solo ve la pantalla de escaneo y el Administrador ve todo. La gestión completa de usuarios (crear, desactivar, restablecer contraseña) puede crecer después.
2. **HU-16 (ingreso manual del código)** pasa a la primera parte del proyecto (Fase 7, junto con el escaneo).
3. **HU-10 se divide:**
   - **HU-10a — Descarga de QR en PNG (individual y ZIP):** va primero (Fase 6). Su ampliación está detallada en HU-32.
   - **HU-10b — PDF en formato credencial:** queda para después. Se cubre con HU-31 (Fase 9, impresión de credenciales).

## HU-30 Impresión de reportes

**Como** administrador, **quiero** imprimir los reportes (asistencia, historial de escaneos, listado con códigos, resumen del panel), **para** tenerlos en papel.

Criterios de aceptación:
- Vista de impresión en A4 con nombre del evento, fecha de generación, filtros aplicados y número de página.
- Botones **Imprimir** y **Guardar como PDF**.
- La tabla no se corta a la mitad de una fila.

Fase: 11.

## HU-31 Listado de impresión por invitado

**Como** administrador, **quiero** ver la lista de invitados e imprimir la credencial de uno, de varios seleccionados, de todos o de los que cumplan un filtro, **para** entregar las credenciales físicas.

Criterios de aceptación:
- Cada credencial lleva QR, nombre, evento, fecha, lugar, pases y el código de 10 dígitos bajo el QR.
- Diseños elegibles: una por hoja, 8 por hoja A4, tarjeta de 85 x 54 mm.
- Vista previa antes de imprimir.
- Se registra quién imprimió, cuándo y cuántas veces.
- Filtro de "pendientes de imprimir".
- Para lotes grandes se genera un PDF en el servidor y se imprime ese archivo.

Fase: 9.

## HU-32 Descarga en PNG

**Como** administrador, **quiero** descargar el QR de un invitado en PNG, solo el QR o la credencial completa, y varios o todos en un ZIP, **para** enviarlos o imprimirlos por mi cuenta.

Criterios de aceptación:
- Alta resolución y margen blanco alrededor del QR.
- Archivos nombrados `codigo_apellido_nombre.png`.
- El ZIP de listas grandes se genera en segundo plano con aviso de progreso.

Fase: 6 (QR solo y ZIP simple); la opción "credencial completa en PNG" depende del diseño de credencial de la Fase 9.

## Prioridad corregida (resumen)

| Parte | Historias |
|---|---|
| **Primera parte (MVP)** | HU-01, 02 (mínima), 03, 04, 05, 06, 08, 09, 10a, 14, 15, 16, 17, 18, 20, 32 |
| **Segunda parte** | HU-07, 11, 19, 22, 23, 31 (y HU-10b), 30 |
| **Tercera parte** | HU-12, 13, 21, 24, 27 y requisitos no funcionales restantes (25, 26, 28, 29) |

El detalle por fase está en [plan-de-fases.md](plan-de-fases.md).
