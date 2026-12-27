# ROSario · Preguntas frecuentes

[English](index.md) · [Arquitectura](architecture.es.md) · [Integridad de datos](data-integrity.md)

[Repositorio](https://github.com/WhiteMachin3/ROSario)

![ROSario](media/banner.es.svg)

## ¿Qué necesito para revisar un informe existente?

Puedes leer un informe HTML o PDF exportado sin ejecutar ROSario. Antes de compartirlo, revisa las capturas, notas y adjuntos en busca de datos identificativos. El enmascaramiento de direcciones deja intactos los nombres escritos en texto libre.

## ¿Qué sistema y recursos necesita la aplicación?

El entorno de referencia es Linux con Docker Compose. Los servicios principales consumen unos 3 GB de RAM. La estimación excluye la construcción de imágenes, el laboratorio de simulación y el almacenamiento de grabaciones. No se ha verificado aquí la compatibilidad con otros sistemas anfitriones.

## ¿Qué se conserva al reiniciar?

El backend guarda el historial de campañas en SQLite. Redis mantiene eventos temporales y el estado de las tareas. Las preferencias del navegador quedan en ese navegador. Un informe, una copia de la base de datos y un perfil de navegador conservan información distinta.

## ¿Por qué puedo entrar si el backend indica un estado degradado?

El inicio de sesión comprueba la sesión del operador. La comprobación profunda también exige que respondan la base de datos, Redis y ambos workers. La [guía de arquitectura](architecture.es.md) detalla el alcance de cada comprobación.

## ¿Cómo preparo una actualización?

Anota la revisión actual, detén los procesos que compartan la base de datos y guarda una copia privada. Comprueba que puedes restaurarla en un destino vacío. Volver a la imagen anterior por sí solo no revierte una migración del esquema. Consulta la [guía de recuperación](data-integrity.md).

## ¿Qué limitaciones tiene la demostración?

Las grabaciones del README utilizan datos sintéticos y una API simulada. Muestran la navegación y la revisión de hallazgos. No acreditan la compatibilidad con un robot concreto ni la seguridad de un entorno físico.

[Seguridad y comunicación privada](https://github.com/WhiteMachin3/ROSario/blob/main/SECURITY.es.md) · [Privacidad](https://github.com/WhiteMachin3/ROSario/blob/main/PRIVACY.es.md) · [Licencia](https://github.com/WhiteMachin3/ROSario/blob/main/LICENSE.md)
