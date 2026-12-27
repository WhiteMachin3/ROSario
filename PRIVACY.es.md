# Dónde guarda los datos ROSario

[English](PRIVACY.md) · Español · [Seguridad](SECURITY.es.md) · [Resumen del proyecto](README.es.md)

Consulta esta guía antes de compartir un equipo, un informe o una solicitud
de asistencia. Los ejemplos describen el comportamiento predeterminado.
Cada instalación puede conservar copias adicionales en respaldos, perfiles
del navegador o servicios externos.

## ¿Qué queda en el dispositivo?

| Datos | ¿Qué ocurre al cerrar sesión? |
| --- | --- |
| Cookie de sesión firmada | Si la solicitud se completa, el servidor indica al navegador que elimine la cookie. Los demás dispositivos conservan sus propias sesiones. |
| Idioma y preferencias de visualización | El navegador puede conservarlos entre visitas. La clave del idioma es `rosario.language`. |
| Informes y otras descargas | Los archivos permanecen donde los guardó el navegador. |
| Contenido del portapapeles | Los valores copiados pueden seguir disponibles para otras aplicaciones o en el historial del portapapeles. |

Aunque falle la solicitud de cierre de sesión, puede aparecer la pantalla
de acceso. En un equipo compartido, comprueba que la sesión se haya cerrado
y cierra el perfil del navegador antes de ceder el dispositivo.

**Si la interfaz vuelve al inglés**, comprueba si el navegador permite
que el sitio almacene datos. Si el almacenamiento está bloqueado, el idioma
elegido solo se mantiene en la página actual. El selector no traduce las
evidencias registradas, los identificadores ni los mensajes externos.

## ¿Qué queda en el servidor?

La aplicación guarda registros y ajustes de la cuenta en su base de datos.
Redis conserva datos de tareas y actividad. Las grabaciones, capturas y
exportaciones pueden almacenarse por separado. Cerrar sesión conserva estos
registros. Consulta al responsable del sistema qué plazos de conservación
se aplican a los datos y sus copias de seguridad.

La aplicación utiliza una única contraseña de operador. Al cambiarla en
**Admin → Seguridad**, se invalidan las cookies de sesión anteriores y
el navegador que hace el cambio recibe una nueva. La contraseña elegida
en la interfaz tiene prioridad sobre el valor inicial del entorno.

## ¿Qué datos pueden salir del servidor?

Si la sesión tiene un webhook, el destinatario puede recibir el nombre del
módulo, la severidad, el número de hallazgos, el resumen y el enlace al
informe. El formato genérico también indica si la operación tuvo éxito.
El resumen puede contener datos identificativos y la propia URL del
webhook puede incluir un secreto.

La lista de sesiones oculta la dirección hasta que eliges **Mostrar URL
del webhook**. Al editar una sesión también se muestra la dirección.
Esta medida solo evita exposiciones accidentales en pantalla. El navegador
sigue recibiendo la URL. Ocúltala y sal del editor antes de compartir pantalla.

Comprueba quién recibe los datos y cuánto tiempo los conserva antes de
usar información sensible. Las copias en chats, notificaciones y respaldos
son registros independientes. Borrar la sesión local no retira esos mensajes.

## Antes de solicitar asistencia

1. Reproduce el problema de visualización con un registro sintético.
2. Indica la versión, el idioma elegido, el navegador y el resultado esperado.
3. Revisa si las capturas muestran nombres, direcciones, identificadores u
   otras pestañas abiertas.
4. Evita publicar cookies, credenciales, claves privadas, registros originales
   o grabaciones. Si sospechas de un problema de seguridad, sigue la
   [guía de comunicación privada](SECURITY.es.md).
