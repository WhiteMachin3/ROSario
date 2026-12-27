# Seguridad y riesgo físico

[English](SECURITY.md) · Español · [Dónde se guardan los datos](PRIVACY.es.md)

Utiliza ROSario solo con autorización expresa del propietario y dentro
del alcance acordado. Un robot puede moverse de forma inesperada, perder
el control o dejar de responder. Sigue el protocolo de seguridad del lugar.
La clasificación de riesgo no garantiza que el entorno físico sea seguro.

## Idioma y acceso a la cuenta

La pantalla de acceso aparece inicialmente en inglés, independientemente
del idioma del navegador. Elige **Español** al entrar o al seleccionar
una sesión. En la vista principal,
encontrarás el selector en la parte inferior del menú lateral. En pantallas
pequeñas, abre primero el menú de navegación. El navegador recuerda la
preferencia si permite el almacenamiento local. Si falta o no se reconoce
el idioma guardado, se usa el inglés.

Abre **Seguridad y privacidad** desde cualquiera de esos puntos para
consultar los avisos. El selector también cambia el idioma de los ajustes
de cuenta, la revisión de hallazgos y los resúmenes de informes. Ocultar
las direcciones no elimina todos los datos identificativos. Revisa el texto
libre, las notas y las evidencias antes de compartir un documento.

En **Admin**, utiliza **Seguridad** para sustituir la contraseña inicial.
Elige una contraseña única de ocho caracteres como mínimo. Al cambiarla
se invalidan las sesiones anteriores. Si el acceso se restringe temporalmente
tras varios intentos fallidos, espera antes de volver a intentarlo.

## Niveles de riesgo físico

| Nivel | Efectos posibles |
| --- | --- |
| N0 | Observación pasiva. Los datos recogidos pueden ser sensibles. |
| N1 | Observación activa sin intención de modificar el sistema. |
| N2 | La interacción puede interferir con el funcionamiento. |
| N3 | Posible movimiento, daño o pérdida de servicio. |

N2 y N3 requieren confirmación explícita. Los módulos desconocidos reciben
el nivel N3. Confirmar no otorga autorización ni garantiza la seguridad física.

## Protección del acceso y de los datos

- Cambia la contraseña inicial del operador antes de permitir el acceso
  desde la red. Considera que el valor predeterminado es público.
- Restringe el acceso al equipo, a la base de datos, al intermediario de
  mensajes y a las copias de seguridad. Nunca compartas archivos de entorno
  locales, claves privadas ni cookies de sesión.
- Trata los registros, informes, capturas de red y grabaciones del robot
  como información sensible. Elimina los datos identificativos antes de
  compartir un ejemplo mínimo.
- Verifica la identidad del servidor antes de introducir credenciales.
  Un certificado autofirmado por sí solo no acredita esa identidad.

## Comunicar un problema de seguridad

Utiliza **Security → Report a vulnerability** en el repositorio si está
disponible. Si no aparece, solicita un canal privado al responsable del
proyecto sin revelar detalles en público. Incluye la versión afectada, el
posible impacto y un ejemplo mínimo con datos sintéticos. No utilices
robots en servicio, sistemas de terceros ni credenciales reales.
