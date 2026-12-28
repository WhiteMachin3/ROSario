<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: no-preference)" srcset="docs/media/banner-motion.es.svg">
    <img src="docs/media/banner.es.svg" alt="ROSario · Seguridad robótica para ROS 1 y ROS 2" width="100%">
  </picture>
</p>

<p align="center">
  <a href="LICENSE.md"><img alt="Uso académico y no comercial" src="https://img.shields.io/badge/licencia-acad%C3%A9mica%20y%20no%20comercial-155e75?style=flat-square"></a>
  <img alt="ROS 1 Noetic" src="https://img.shields.io/badge/ROS_1-Noetic-0e7490?style=flat-square">
  <img alt="ROS 2 Humble" src="https://img.shields.io/badge/ROS_2-Humble-0e7490?style=flat-square">
  <img alt="English / Español" src="https://img.shields.io/badge/docs-EN%20%2F%20ES-263449?style=flat-square">
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>Español</strong>　 /　 <a href="#galería">Galería</a> · <a href="docs/es.md">FAQ</a> · <a href="#capacidades">Capacidades</a> · <a href="#docker-compose">Docker Compose</a> · <a href="#arquitectura">Arquitectura</a> · <a href="docs/modules.es.md">Catálogo completo</a> · <a href="docs/reference.es.md">Referencia técnica</a> · <a href="SECURITY.es.md">Seguridad</a>
</p>

**ROSario** es una aplicación web para evaluar la seguridad de sistemas ROS 1 y ROS 2. Cada campaña reúne el grafo del robot, las evidencias y las decisiones de revisión. Así puedes saber de qué robot procede un hallazgo y explicar qué hay que corregir.

> [!WARNING]
> Usa ROSario solo con autorización expresa. Algunas operaciones pueden interrumpir servicios o provocar movimientos del robot. Sigue las [indicaciones de seguridad física](SECURITY.es.md#niveles-de-riesgo-físico) y cambia la contraseña inicial antes de permitir el acceso desde la red.

## Galería

*Las grabaciones muestran la aplicación React con registros ficticios y una API simulada. Las lecturas LiDAR se generaron para la demostración. No hay ningún robot conectado.*

![Panel de campaña con puntuaciones, estado de los procesos, uso de recursos, hallazgos recurrentes y distribución por gravedad.](docs/media/overview.gif)

<details>
<summary>Grafo del robot</summary>

![Selección del tópico del LiDAR, consulta de sus detalles y cambio a la lista por espacios de nombres.](docs/media/map.gif)

</details>

<details>
<summary>Vista de sensores</summary>

![El contorno LiDAR simulado cambia a la lista de distancias en bruto y vuelve a la representación gráfica.](docs/media/sensor.gif)

</details>

<details>
<summary>Vista del informe</summary>

![Búsqueda de datos de sensores, consulta de tres equipos afectados, apertura del informe, selección de direcciones ocultas y revisión de evidencias.](docs/media/evidence.gif)

</details>

<details>
<summary>Tablero de revisión</summary>

![Cambio de un hallazgo de Nuevo a Verificado, filtro de gravedad alta y vuelta al tablero completo.](docs/media/review.gif)

</details>

<details>
<summary>Idioma y controles de seguridad</summary>

![Cambio de idioma a español y consulta de los cuatro niveles de riesgo físico y de la guía de privacidad.](docs/media/guide.gif)

</details>

## Capacidades

**52 módulos integrados** para ROS 1 y ROS 2 · **4 playbooks incluidos** · **4 formatos de informe** · **Español e inglés**

[Campañas](#campañas) · [Grafo](#grafo-del-robot) · [Sensores](#datos-de-sensores) · [Módulos](#catálogo-de-módulos) · [Evidencias](#hallazgos-e-informes) · [Seguridad](#controles-del-operador)

### Campañas

El panel permite saber qué robots requieren atención y cómo funcionan los servicios que recogen las evidencias. El ejemplo recorre una campaña de tres robots, desde la puntuación más baja hasta los hallazgos que se repiten en el laboratorio.

| Área | Qué permite hacer |
| --- | --- |
| **Campañas** | Crear, nombrar, cambiar, cerrar y eliminar sesiones. Cada campaña reúne descripción, alcance, objetivos, historial de evaluaciones e informes. Los webhooks opcionales avisan al finalizar una auditoría mediante Slack, Discord o un servicio genérico. |
| **Descubrimiento** | Revisar un equipo o un rango de red, elegir interfaz y perfil de escaneo y consultar el historial. Hay un perfil de menor impacto para sistemas físicos. |
| **Inventario** | Alternar entre la lista de equipos y la topología de red. La ficha de cada robot reúne versión de ROS, dominio o maestro, puertos, servicios, plataforma, datos web y TLS disponibles e informes anteriores. |
| **Seguimiento** | Consultar disponibilidad, último contacto y tiempo de respuesta. El modo de vigilancia repite las comprobaciones. El panel muestra la cobertura de MITRE ATT&CK, los procesos ROS, las interfaces, el consumo de CPU, memoria y disco y las tareas en curso. |

### Grafo del robot

El grafo de Atlas conecta siete nodos mediante cinco tópicos. Al seleccionar un tópico se ven el tipo de mensaje y los nodos relacionados. La vista de lista muestra el mismo grafo por espacios de nombres.

Puedes buscar nodos, tópicos y servicios, filtrar por tipo, agrupar por espacio de nombres, consultar clientes y servidores de acciones, resaltar conexiones, ocultar los nodos de ROSario y exportar el grafo en PNG. La vista se puede actualizar automáticamente. Cuando existen dos capturas, la comparación muestra qué elementos aparecieron, cuáles desaparecieron y qué tópicos cambiaron de tipo.

### Datos de sensores

El **inspector de tópicos** muestra un mismo barrido láser como gráfico de distancias y como mensaje en bruto. Puedes fijar varios tópicos para compararlos, pausar la visualización y consultar el número de mensajes y su frecuencia.

- **Datos espaciales**. Imágenes, barridos láser, nubes de puntos 3D, mapas de ocupación y transformaciones de coordenadas.
- **Telemetría**. Odometría, medidas inerciales, velocidad, batería, diagnóstico y texto. Los demás tipos de mensaje disponen de una vista genérica.
- **Grabaciones**. Carga, análisis sin conexión y reproducción de archivos de ROS 1 (`.bag`) y grabaciones SQLite de ROS 2 (`.db3` y archivos `.bag.tar.gz` compatibles). La vista de tareas muestra el progreso y los resultados. La reproducción publica datos y puede afectar a los sistemas conectados.

<details>
<summary><strong>Ver el grafo del robot y el inspector 3D</strong> · Capturas de la simulación</summary>

El grafo muestra cómo viajan los datos de la cámara desde `/atlas/camera` hasta `/atlas/navigation` a través de `/atlas/perception`.

![Grafo de Atlas con los tópicos de imagen, nube de puntos, batería, LiDAR y pose.](docs/media/graph.png)

En el inspector, el tópico `/atlas/points` muestra una nube de 13 440 puntos simulados.

<p align="center">
  <img src="docs/media/cloud.png" width="680" alt="Nube de puntos de Atlas en forma de anillo sobre la cuadrícula 3D del inspector.">
</p>
</details>

### Catálogo de módulos

Los procesos ROS registran **18 módulos exclusivos de ROS 1, 25 de ROS 2 y 9 compartidos**. El [catálogo completo](docs/modules.es.md) enumera los 52 identificadores, su función, fase y riesgo físico. El complemento `custom_example_recon` es una plantilla adicional: con ambos procesos y esa plantilla disponibles, la API ofrece 53 entradas. La lista real depende de los procesos que respondan.

La cobertura va más allá de publicar mensajes: ROS 1 permite revisar XML-RPC, el servidor de parámetros, TCPROS, credenciales en tránsito, el registro de nodos y la disponibilidad del maestro. ROS 2 añade descubrimiento y dominios DDS, perfiles QoS, políticas SROS2, acciones, nodos lifecycle, árbol TF y robustez RTPS. Los módulos compartidos examinan configuración, tráfico no ROS, rosbridge, navegación, reloj, cámara, parada de emergencia y registros.

**Qué demuestra una ejecución.** El informe distingue observaciones de efectos: detectar un suscriptor, publicar un mensaje o recibir una respuesta no confirma que el robot haya cambiado de estado. Los módulos de captura pueden generar PCAP o bag descargables; los cambios reversibles requieren un estado previo guardado y deben verificarse tras la restauración. El nivel N0–N3 indica posible riesgo físico, mientras que la gravedad corresponde al hallazgo observado.

El catálogo cubre observación, pruebas activas y recogida de evidencias. Las pruebas activas incluyen inyección de mensajes, suplantación de identidad, repetición de mensajes y denegación de servicio. Algunas pueden cambiar el estado del robot o interrumpir su control.

<details>
<summary><strong>Consultar la cobertura por versión de ROS</strong> · 52 módulos integrados</summary>

| Ámbito | Qué se evalúa |
| --- | --- |
| **ROS 1 · Descubrimiento y datos** | Grafo de computación, exposición de XML-RPC, visibilidad de parámetros, contenido de tópicos, capturas TCPROS, exposición de credenciales en texto claro y grabación de mensajes. |
| **ROS 1 · Integridad y disponibilidad** | Integridad de los tópicos, llamadas a servicios, cambios de parámetros, identidad y parada de nodos, control del maestro, solicitudes desde el servidor, transformaciones, repetición de mensajes, agotamiento de recursos y saturación de registros. |
| **ROS 2 · Descubrimiento y datos** | Tráfico de descubrimiento y dominios, grafo, parámetros, acciones, calidad de servicio (QoS), visibilidad y tráfico DDS, políticas SROS2, árbol de transformaciones, contenido de tópicos y grabación de mensajes. |
| **ROS 2 · Integridad y disponibilidad** | Integridad de tópicos, parámetros, servicios y transformaciones, control de acciones, ciclo de vida de los nodos, repetición de mensajes, compatibilidad QoS, identidad de nodos, disponibilidad, carga del descubrimiento y tráfico RTPS malformado. |
| **Compartidos** | Identificación del robot, configuración, tráfico pasivo, exposición de rosbridge, sincronización del reloj, navegación, datos de cámara, parada de emergencia e información sensible en registros. |

El nivel de riesgo físico describe el posible efecto de una operación. La gravedad del hallazgo indica la importancia del problema observado. Por ejemplo, una revisión pasiva puede revelar una exposición crítica de datos.

**Inventario de identificadores** · [Función, fase y riesgo de cada módulo](docs/modules.es.md)

- **ROS 1 (18):** `ros1_bag_steal`, `ros1_credential_sniff`, `ros1_dos`, `ros1_inject`, `ros1_master_takeover`, `ros1_node_kill`, `ros1_node_spoof`, `ros1_param_dump`, `ros1_param_set`, `ros1_recon`, `ros1_replay_attack`, `ros1_rosout_flood`, `ros1_service_call`, `ros1_tf_poison`, `ros1_topic_listen`, `ros1_traffic_capture`, `ros1_xml_ssrf`, `ros1_xmlrpc_probe`.
- **ROS 2 (25):** `ros2_action_enum`, `ros2_action_hijack`, `ros2_bag_steal`, `ros2_dark_domain`, `ros2_dds_probe`, `ros2_dds_sniffer`, `ros2_discover`, `ros2_discovery_storm`, `ros2_dos`, `ros2_inject`, `ros2_lifecycle_kill`, `ros2_node_spoof`, `ros2_param_dump`, `ros2_param_set`, `ros2_qos_attack`, `ros2_qos_probe`, `ros2_recon`, `ros2_rtps_fuzz`, `ros2_secure_probe`, `ros2_service_call`, `ros2_sros2_bypass`, `ros2_tf_poison`, `ros2_tf_tree`, `ros2_topic_listen`, `ros_replay_attack`.
- **Compartidos (9):** `passive_traffic_audit`, `robot_fingerprint`, `ros2_rosbridge_probe`, `ros_camera_spoof`, `ros_clock_attack`, `ros_config_audit`, `ros_estop_inject`, `ros_log_exfil`, `ros_nav_attack`.

</details>

| Herramienta | Capacidades |
| --- | --- |
| **Auditorías** | Perfiles para robots móviles, manipuladores, drones y vehículos industriales AGV o AMR. Evaluaciones rápidas y detalladas, sugerencias según el contexto, estado de cada tarea, actividad en directo, historial de registros, cancelación y comparación del grafo antes y después. |
| **Playbooks** | Cuatro secuencias incluidas y secuencias personalizadas editables. Cada paso puede depender de la gravedad de resultados anteriores y usar datos del grafo. Se conserva el estado de cada paso, incluidos los omitidos y fallidos. |
| **Biblioteca de mensajes** | Consulta de ejemplos por tipo de mensaje y gestión de plantillas personalizadas. Los complementos de los procesos ROS amplían el catálogo. |
| **Recuperación** | Restauración de cambios compatibles a partir del estado guardado por auditoría o por campaña. Hay que revisar cada resultado. Algunas operaciones son irreversibles. |

### Hallazgos e informes

Un mismo problema puede aparecer en varios robots. **Hallazgos** agrupa las coincidencias por título y gravedad. Puedes buscar por título o dirección, filtrar por módulo o gravedad y desplegar cada fila para abrir los informes originales.

Los informes pueden incluir evidencias, nivel de confianza, vectores CVSS, técnicas MITRE ATT&CK, medidas correctoras y referencias. Se agrupan por equipo, módulo o gravedad. Cuando están disponibles, se pueden descargar registros, capturas PCAP y grabaciones. Tanto las evaluaciones individuales como las campañas se exportan en **PDF, HTML, Markdown y JSON**.

El **triaje** registra la decisión de quien revisa el hallazgo. En el ejemplo se verifica una exposición de datos de ubicación y se filtra por gravedad. Las tarjetas también pueden pasar a corrección, riesgo aceptado, problema resuelto o falso positivo. Las notas permiten documentar el motivo de la decisión.

### Controles del operador

Abre la paleta de comandos con **Ctrl+K** o **⌘K**. La documentación integrada explica el flujo de trabajo, la metodología, la arquitectura y los módulos. La grabación de la [galería](#galería) muestra el cambio al español y la apertura de la guía de seguridad.

| Control | Funcionamiento |
| --- | --- |
| **Riesgo físico** | N0 indica observación pasiva, N1 observación activa, N2 posible interferencia y N3 posible movimiento, daño o pérdida de servicio. N2 y N3 requieren confirmación explícita. Los módulos desconocidos reciben N3. |
| **Acceso y alcance** | Contraseña única de operador, sesiones firmadas, TLS en el proxy web y límites de frecuencia. Cuando se configura, la lista de redes autorizadas restringe el alcance de las evaluaciones. El campo de alcance de la campaña es descriptivo. |
| **Administración** | Estadísticas de procesos y Redis, errores recientes y tareas huérfanas. Permite detener tareas, reiniciar procesos, gestionar datos almacenados y verificar la cadena de hashes SHA-256 del registro de auditoría. |
| **Protección de datos** | Utilidades de copia y restauración, límites de conservación, ocultación de direcciones de webhooks y enmascaramiento opcional de direcciones en los informes exportados. El texto libre requiere revisión manual. |

## Docker Compose

![Terminal animada con las dos alternativas de Docker Compose del README original, ROSario solo o con el laboratorio de simuladores.](docs/media/preview.gif)

Necesitas Docker con Compose y acceso autorizado a la red del robot. Las imágenes de los procesos usan ROS 1 Noetic y ROS 2 Humble. El stack principal usa cinco servicios y requiere aproximadamente 3 GB de RAM. Antes de exponer la interfaz en una LAN, copia `.env.example` a `.env`, establece `ADMIN_PASSWORD` y `REDIS_PASSWORD`, y delimita `ROSARIO_ALLOWED_NETWORKS` si conoces el alcance autorizado. Consulta [configuración y autenticación](docs/reference.es.md#configuración).

Desde la raíz del repositorio, elige una de las dos opciones.

**Solo ROSario**

```sh
docker compose up -d --build
```

**ROSario con el laboratorio de simuladores**

```sh
docker compose -f docker-compose.yml -f docker-compose.test.yml -f docker-compose.lab.yml up -d --build
```

Abre `https://localhost:8443` (o la IP del host), inicia sesión con la contraseña configurada y cambia la contraseña inicial desde **Admin → Seguridad** si aún usas `rosario`. El certificado autofirmado requiere verificar su huella o sustituirlo por uno de confianza antes de introducir credenciales desde otros equipos. El recorrido habitual es **Campaña → Descubrimiento → Grafo → Auditoría → Hallazgos → Informe**.

Consulta la [referencia técnica](docs/reference.es.md) para autenticación, puertos y almacenamiento, y la [guía de integridad y copias](docs/data-integrity.md) antes de restaurar datos. El repositorio incluye los [simuladores básicos](docker-compose.test.yml) y los [servicios adicionales del laboratorio](docker-compose.lab.yml).

## Arquitectura

[Mapa de servicios, sesión y ciclo de vida de los datos](docs/architecture.es.md)

La animación sigue una tarea en segundo plano de una campaña ROS 2. La API envía la tarea a través de Redis al proceso de Celery correspondiente. Cuando recibe el resultado, el backend actualiza la campaña en SQLite y el navegador muestra el resultado.

![La petición viaja desde React hasta FastAPI y llega al proceso ROS 2 a través de Redis. FastAPI recibe el resultado, lo guarda en SQLite y actualiza la vista. ROS 1 tiene su propio proceso.](docs/media/architecture.gif)

[Interfaz React](frontend/src/) · [Backend FastAPI](backend/app/) · [Procesos ROS](workers/) · [Configuración de Compose](docker-compose.yml)

### Componentes y datos

| Componente | Responsabilidad |
|---|---|
| [React](frontend/src/App.tsx) y [Nginx](frontend/nginx.conf) | Nginx sirve la interfaz y reenvía `/api/` y `/ws/` a FastAPI. React comprueba la sesión antes de solicitar la campaña activa. |
| [FastAPI](backend/app/main.py) | Las [rutas](backend/app/routers/) reciben las peticiones, los [esquemas](backend/app/schemas/) validan los datos y los [servicios](backend/app/services/) aplican las reglas de la aplicación. |
| [SQLite](backend/app/database.py) | El backend guarda las campañas y los resultados en `/data/rosario.db`, dentro del volumen `app_data`. El [arranque](backend/app/startup.py) coordina los procesos para que uno solo inicialice y migre la base de datos. |
| [Redis](backend/app/config.py) y Celery | La base lógica 0 gestiona la cola y los resultados de Celery. La 1 contiene registros, actividad y flujos en tiempo real. Ambas comparten la memoria de una instancia. Compose desactiva las instantáneas de Redis. |

### Cómo interpretar el estado de los servicios

En [Docker Compose](docker-compose.yml), `/nginx-health` comprueba Nginx y `/health` indica si la API responde. Para evaluar el backend, Compose usa `/health/deep`, que también comprueba SQLite, Redis y los dos workers. Si falta uno de ellos, devuelve HTTP 503 aunque el inicio de sesión funcione. Consulta la [guía de integridad de datos](docs/data-integrity.md) para revisar las copias y la restauración.

<details>
<summary>Consultar la documentación bilingüe en local</summary>

Las preguntas frecuentes y las guías de arquitectura y recuperación también se pueden leer como sitio independiente. Desde la raíz del proyecto, utiliza un entorno de Python separado. El sitio generado queda en `qa/prepublicacion/site/`.

```sh
python3 -m pip install mkdocs==1.6.1 mkdocs-material==9.8.3
python3 -m mkdocs serve
```

</details>

## Antes de compartir un informe

La interfaz y los encabezados de los informes están disponibles en español e inglés. Las evidencias, las notas del operador y los registros antiguos conservan su redacción original. Aunque ocultes las direcciones, revisa el texto libre, las capturas y los adjuntos por si contienen datos identificativos.

- La [guía de privacidad](PRIVACY.es.md) explica qué datos se guardan en el navegador y en el servidor, qué se exporta y qué se envía por webhook.
- La [política de seguridad](SECURITY.es.md) describe los niveles de riesgo físico y cómo comunicar una vulnerabilidad en privado.

## Licencia

ROSario se distribuye bajo la [licencia de uso académico y no comercial](LICENSE.md). El uso comercial requiere permiso previo por escrito de los titulares. Conserva la licencia y sus avisos cuando redistribuyas copias.
