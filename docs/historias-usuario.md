# Taller 1: Historias de usuario — Generación y validación de QR para eventos

> Transcripción del documento original (`Taller_1_Generación y validación de QR para eventos.docx`), PUCE Ibarra, Interacción Humano Computador, S9. Este archivo es solo de referencia: **los cambios de prioridad y las historias nuevas están en [historias-nuevas.md](historias-nuevas.md) y tienen prioridad sobre este texto.**

Web-app para generar códigos QR a partir de un listado de personas en Excel, asignar un código numérico de 10 dígitos y verificar los QR en el ingreso al evento, descontando pases hasta agotarlos.

## Roles

- **Administrador/Organizador:** gestiona eventos, carga listas y genera los QR.
- **Personal de acceso (Staff):** escanea los QR en la entrada del evento.
- **Invitado:** recibe su QR y lo presenta para ingresar.

## Supuestos a confirmar

- El sistema genera un código numérico único de 10 dígitos por persona. Si el Excel ya trae el código, se valida en lugar de generarlo.
- El QR contiene solo el código (o una URL con el código), nunca datos personales.
- Cada persona tiene un número de pases (ej. 1 a N) definido en el Excel.

## Épica 1: Acceso y eventos

**HU-01 Inicio de sesión.** Como administrador, quiero iniciar sesión con usuario y contraseña, para acceder de forma segura a la plataforma.
- Las credenciales inválidas muestran un error sin revelar cuál campo falló.
- La sesión expira tras un período de inactividad.

**HU-02 Gestión de roles.** Como administrador, quiero crear usuarios con rol de Staff, para que solo escaneen y no modifiquen listas.
- El Staff solo ve la pantalla de verificación.
- El Administrador accede a todas las funciones.

**HU-03 Crear evento.** Como administrador, quiero crear un evento (nombre, fecha, lugar), para agrupar sus invitados y códigos.
- Cada evento tiene su propia lista y códigos independientes.
- Puedo editar, desactivar o archivar eventos.

## Épica 2: Importación desde Excel

**HU-04 Descargar plantilla.** Como administrador, quiero descargar una plantilla de Excel, para saber qué columnas debo llenar.
- La plantilla incluye: nombres, apellidos, correo (opcional), teléfono (opcional) y número de pases.

**HU-05 Cargar listado.** Como administrador, quiero subir un archivo .xlsx con mi lista de personas, para no ingresarlas una por una.
- Acepto .xlsx (y opcionalmente .csv) hasta un tamaño máximo definido.
- Veo una vista previa antes de confirmar la importación.

**HU-06 Validación de datos.** Como administrador, quiero que el sistema valide el archivo, para corregir errores antes de generar códigos.
- Se detectan filas vacías, pases no numéricos o ≤ 0, correos inválidos y duplicados.
- Se muestra un reporte de errores por fila y columna.
- Puedo importar solo las filas válidas o cancelar.

**HU-07 Gestión manual de invitados.** Como administrador, quiero agregar, editar o eliminar invitados individualmente, para atender cambios de último momento.
- Al agregar un invitado se le asigna un código automáticamente.
- No puedo eliminar a un invitado que ya ingresó (solo desactivar).

## Épica 3: Generación de códigos y QR

**HU-08 Asignación de código de 10 dígitos.** Como administrador, quiero que a cada persona se le asigne un código numérico único de 10 dígitos, para identificarla de forma inequívoca.
- El código es único dentro del sistema (no solo del evento).
- No es secuencial ni predecible, para evitar adivinarlo.
- Se genera exactamente con 10 dígitos, incluyendo ceros a la izquierda.

**HU-09 Generación de QR.** Como administrador, quiero generar el QR de cada código, para entregarlo a los invitados.
- El QR es legible a tamaño estándar y desde pantalla de celular.
- Se pueden generar todos los QR en lote.
- Puedo regenerar el QR de una persona sin cambiar su código.

**HU-10 Descarga de QR.** Como administrador, quiero descargar los QR en formato PNG individual o un ZIP masivo, para enviarlos o imprimirlos.
- Cada archivo se nombra con el nombre o código del invitado.
- Puedo exportar también un PDF con los QR en formato credencial o ticket.

**HU-11 Exportar listado con códigos.** Como administrador, quiero descargar un Excel con el listado, los códigos y los pases asignados, para tener respaldo y control.

**HU-12 Envío por correo (opcional).** Como administrador, quiero enviar el QR por correo a cada invitado, para evitar la distribución manual.
- Se registra el estado de envío (enviado, fallido).
- Puedo reenviar a un invitado específico.

**HU-13 Revocar o reemitir código.** Como administrador, quiero invalidar el código de un invitado y emitir uno nuevo, para casos de pérdida o filtración.
- El código anterior deja de ser válido de inmediato.

## Épica 4: Verificación en el ingreso (app de escaneo)

**HU-14 Selección de evento.** Como staff, quiero seleccionar el evento activo antes de escanear, para validar solo contra su lista.
- Un QR de otro evento es rechazado con un mensaje claro.

**HU-15 Escaneo de QR.** Como staff, quiero escanear el QR con la cámara del celular o tablet, para validar al invitado rápidamente.
- La lectura y el resultado tardan menos de 2 segundos en condiciones normales.
- Se solicita permiso de cámara y se explica si es denegado.

**HU-16 Ingreso manual del código.** Como staff, quiero digitar el código de 10 dígitos, para validar cuando el QR no se pueda leer.
- Solo se aceptan 10 dígitos numéricos.

**HU-17 Resultado de la validación.** Como staff, quiero ver un resultado claro y visual, para decidir en segundos si permito el ingreso.
- Válido: pantalla verde, con nombre del invitado y pases restantes.
- Sin pases: pantalla roja con el mensaje "Pases agotados".
- Inválido, inexistente o revocado: pantalla roja con el motivo.
- El resultado se acompaña de sonido o vibración opcional.

## Épica 5: Control de pases

**HU-18 Descuento de pases.** Como staff, quiero que cada escaneo válido descuente pases, para controlar cuántas personas ya ingresaron por ese código.
- Por defecto se descuenta 1 pase por escaneo.
- Si el contador llega a 0, los siguientes escaneos se rechazan.

**HU-19 Ingreso de varias personas a la vez.** Como staff, quiero indicar cuántas personas ingresan en un solo escaneo (ej. 3 de 5), para agilizar el ingreso de grupos.
- No se puede descontar más que los pases disponibles.
- Se pide confirmación antes de registrar.

**HU-20 Prevención de doble consumo.** Como administrador, quiero que el sistema evite descuentos duplicados por escaneos simultáneos o repetidos accidentalmente, para mantener el conteo correcto.
- Dos staff escaneando el mismo código al mismo tiempo no consumen más pases de los disponibles.
- Un reescaneo en menos de unos segundos advierte "ya escaneado" antes de descontar.

**HU-21 Reversión de ingreso.** Como administrador, quiero revertir un descuento hecho por error, para corregir equivocaciones del staff.
- Queda registrada la reversión, con usuario, fecha y motivo.

## Épica 6: Reportes y auditoría

**HU-22 Panel en tiempo real.** Como administrador, quiero ver cuántos invitados y pases se han consumido en vivo, para monitorear el aforo.
- Muestra pases totales, consumidos, pendientes y porcentaje de asistencia.

**HU-23 Historial de escaneos.** Como administrador, quiero un registro de cada escaneo (código, invitado, resultado, staff, fecha y hora), para auditar los accesos.
- Se puede filtrar por resultado, staff o rango horario.

**HU-24 Reporte final.** Como administrador, quiero exportar un reporte de asistencia en Excel o PDF, para el cierre del evento.
- Incluye quiénes ingresaron, quiénes no y los intentos rechazados.

## Épica 7: Requisitos no funcionales

| ID | Historia | Criterio clave |
|---|---|---|
| HU-25 | Como organizador, quiero que la app funcione en celulares con diseño responsive. | Funciona en Android, iOS y navegadores modernos. |
| HU-26 | Como organizador, quiero seguridad en los códigos y datos. | HTTPS, contraseñas cifradas, QR sin datos personales. |
| HU-27 | Como staff, quiero poder escanear con conexión inestable. | Modo offline con sincronización posterior, o mensaje claro si no hay red. |
| HU-28 | Como organizador, quiero que soporte listas grandes. | Importa y genera 5.000+ registros sin bloquearse. |
| HU-29 | Como organizador, quiero cumplir la protección de datos personales. | Posibilidad de eliminar o anonimizar datos al cerrar el evento. |

## Prioridad sugerida (MVP) — original, reemplazada por [plan-de-fases.md](plan-de-fases.md)

- Fase 1 (MVP): HU-01, 03, 04, 05, 06, 08, 09, 10, 14, 15, 17, 18, 20.
- Fase 2: HU-02, 07, 11, 16, 19, 22, 23, 27.
- Fase 3: HU-12, 13, 21, 24 y el resto.
