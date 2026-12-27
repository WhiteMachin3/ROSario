# ROSario · Catálogo de módulos

[Volver al README](../README.es.md) · [Referencia técnica](reference.es.md) · [English](modules.md)

## Cómo leer el catálogo

Estos son los **52 identificadores integrados** registrados en los dos procesos de Celery: 18 exclusivos de ROS 1, 25 de ROS 2 y 9 compartidos. El complemento `custom_example_recon` es una plantilla adicional; con los dos procesos y esa plantilla disponibles, la API devuelve 53 entradas. La lista visible depende de qué procesos respondan y se almacena temporalmente en caché.

La fase (`recon`, `exploit`, `post`) describe el tipo de operación. **N0–N3 es riesgo físico potencial, no gravedad del hallazgo.** N2 y N3 requieren confirmación explícita también desde la API; un identificador desconocido se trata como N3. El resultado depende del robot, la conectividad, los tipos de mensaje instalados y la configuración DDS. Una publicación, respuesta o suscriptor visible no demuestra por sí solo un efecto físico.

Los parámetros exigidos, los opcionales y la duración predeterminada proceden del manifiesto del proceso activo; consúltalos en la interfaz o en `GET /api/v1/audits/modules` con una sesión de operador. Los módulos de red `ros2_rosbridge_probe` y `passive_traffic_audit` pueden evaluar un host sin ROS detectado. Los demás módulos compartidos necesitan una versión ROS conocida.

## ROS 1

| Identificador | Fase | Riesgo físico | Función |
| --- | --- | --- | --- |
| `ros1_bag_steal` | `post` | N1 | **Exfiltración rosbag de tópico ROS 1**. Graba un tópico a un fichero rosbag (.bag) durante duration_seconds. Descargable. Crea una grabación descargable de los mensajes recibidos durante la ventana configurada. |
| `ros1_credential_sniff` | `recon` | N0 | **Sniffer Scapy TCPROS (sin tocar el master)**. Sniffer pasivo sobre TCP con regex de credenciales / tokens / SSH keys / hashes. Detecta flujos TCPROS por marcadores ASCII. No consulta al rosmaster; solo observa el tráfico accesible desde la interfaz de captura. |
| `ros1_dos` | `post` | N3 | **DoS estructurado ROS 1**. Satura el rosmaster mediante flood XML-RPC o inunda el canal de tópicos con mensajes masivos. |
| `ros1_inject` | `exploit` | N3 | **Inyección de mensajes**. Publica tipos disponibles en el worker ROS 1; detecta suscriptores conectados, pero no confirma recepción o movimiento del robot. |
| `ros1_master_takeover` | `exploit` | N3 | **Takeover del rosmaster**. Registra un slave API malicioso en el rosmaster y recibe callbacks de publishers/subscribers. Registra una API alternativa y observa las respuestas del maestro; el resultado no confirma una interceptación efectiva. |
| `ros1_node_kill` | `exploit` | N3 | **Kill de nodo (shutdown XML-RPC)**. Solicita `shutdown()` a la API XML-RPC de un nodo. Sin nodo objetivo, puede intentar detener varios nodos no esenciales. |
| `ros1_node_spoof` | `post` | N2 | **Registro de nombre de nodo ROS 1**. Registra el nombre elegido en el master y escucha un tópico; no verifica si desplazó un nodo existente. |
| `ros1_param_dump` | `recon` | N1 | **Volcado de parámetros**. Vuelca todos los parámetros del servidor ROS 1 y detecta credenciales, IPs hardcodeadas y rutas sensibles. |
| `ros1_param_set` | `exploit` | N3 | **Escritura de parámetro**. Escribe un parámetro en el servidor de parámetros ROS 1 (rosmaster) sin autenticación. Vector persistente: la modificación queda almacenada y afecta a los nodos que relean el parámetro. |
| `ros1_recon` | `recon` | N1 | **Extracción del grafo de computación**. Conecta al rosmaster via XML-RPC para mapear nodos, tópicos, servicios y parámetros. Detecta nodos con direcciones inalcanzables. |
| `ros1_replay_attack` | `exploit` | N3 | **Ataque de replay**. Graba mensajes de un tópico ROS 1 y los reinyecta a velocidad acelerada. Paridad ROS 1 de ros_replay_attack — crítico en /cmd_vel o tópicos de misión. |
| `ros1_rosout_flood` | `post` | N2 | **Flood de /rosout**. Inunda /rosout con mensajes FATAL falsos a alta frecuencia (~1000 Hz), ocultando los mensajes de log reales del robot entre el ruido. Puede dificultar la revisión de los mensajes reales; no garantiza que el robot siga operando ni que se pierdan alertas. |
| `ros1_service_call` | `exploit` | N3 | **Manipulación de servicios**. Invoca servicios del robot via rospy para alterar su estado operativo. |
| `ros1_tf_poison` | `exploit` | N3 | **Envenenamiento TF**. Publica transformadas TF1 falsas en /tf (offset configurable), con posible efecto en la localización si algún nodo las utiliza. Editable en 3D desde Inspect. |
| `ros1_topic_listen` | `recon` | N1 | **Escucha pasiva de tópico**. Suscripción pasiva a cualquier tópico ROS 1 sin autenticación. Detecta credenciales, tokens y datos sensibles transmitidos en claro. |
| `ros1_traffic_capture` | `recon` | N1 | **Captura TCPROS directa (sin rostopic)**. Implementa el protocolo TCPROS con sockets Python estándar. Captura mensajes de cualquier publisher sin instalar ROS. |
| `ros1_xml_ssrf` | `exploit` | N2 | **SSRF vía rosmaster**. Coacciona al rosmaster a emitir peticiones XML-RPC salientes hacia una URI arbitraria (registrando una slave API ficticia). Pivote SSRF hacia servicios internos: metadata cloud, bases de datos, paneles de gestión. |
| `ros1_xmlrpc_probe` | `recon` | N1 | **Probe XML-RPC del rosmaster**. Fingerprint del rosmaster: getPid, getUri, getSystemState, getTopicTypes y lookupService para 5 servicios → URIs TCPROS directas (bypass total del master). Detecta hostnames mal mapeados. |

## ROS 2

| Identificador | Fase | Riesgo físico | Función |
| --- | --- | --- | --- |
| `ros2_action_enum` | `recon` | N1 | **Enumeración de action servers**. Enumera action servers activos e identifica controladores de navegación (nav2), manipulación (MoveIt2) y misión. |
| `ros2_action_hijack` | `exploit` | N3 | **Secuestro de action servers**. Envía un goal y lo cancela en curso. Afecta navegación Nav2, manipulación MoveIt2. |
| `ros2_bag_steal` | `post` | N1 | **Exfiltración rosbag2 de tópico ROS 2**. Graba un tópico a rosbag2 (.db3 + metadata) durante duration_seconds. Empaqueta como .bag.tar.gz descargable. Exfiltración completa de telemetría sin alterar al robot. |
| `ros2_dark_domain` | `recon` | N1 | **Enumeración de dominios DDS ocultos**. Sondea los 233 domain_id DDS válidos (0-232) buscando nodos que evitan el discovery estándar publicando fuera del dominio configurado. `ros2 node/topic list` del operador solo ve el dominio activo — un nodo en otro domain_id es invisible a esa superficie de auditoría aunque siga en la misma LAN. |
| `ros2_dds_probe` | `recon` | N0 | **Identificación de vendor DDS**. Identifica el middleware DDS (FastDDS, CycloneDDS, Connext...) por análisis pasivo de cabeceras RTPS. Genera perfil de riesgo con CVEs conocidos por vendor. |
| `ros2_dds_sniffer` | `recon` | N0 | **Sniffer RTPS con decoder CDR (stealth)**. Parser RTPS pasivo: decodifica SEDP para mapear topic↔type y decodifica payloads conocidos (std_msgs/String, geometry_msgs/Twist) sin unirse al dominio DDS. Puede observar tráfico accesible en la interfaz aun sin unirse al dominio DDS. |
| `ros2_discover` | `recon` | N0 | **Descubrimiento RTPS pasivo**. Sniffer pasivo de paquetes RTPS. Detecta nodos ROS 2 aunque el multicast esté bloqueado (IGMP Snooping). Deduce ROS_DOMAIN_ID automáticamente. |
| `ros2_discovery_storm` | `post` | N3 | **Tormenta de discovery DDS**. Mantiene hasta 50 participantes DDS vivos simultáneamente durante la ventana de ataque, inflando el grafo de discovery que cada nodo legítimo debe mantener y hacer matching contra él — distinto del churn create/destroy de ros2_dos. |
| `ros2_dos` | `post` | N3 | **DoS estructurado DDS**. Satura el mecanismo de descubrimiento DDS creando/destruyendo participantes masivamente. |
| `ros2_inject` | `exploit` | N3 | **Inyección de mensajes**. Publica tipos disponibles en el worker ROS 2; detecta suscriptores conectados, pero no confirma recepción o movimiento del robot. Especialmente sensible en /cmd_vel y navegación. |
| `ros2_lifecycle_kill` | `exploit` | N3 | **Kill de nodos lifecycle**. Envía transiciones de estado (deactivate/shutdown) a nodos managed ROS 2 (map_server, amcl, bt_navigator). |
| `ros2_node_spoof` | `post` | N2 | **Escucha desde un nodo propio ROS 2**. Crea un nodo propio y, si conoce el tipo de mensaje, escucha un tópico. No sustituye otro nodo ni publica órdenes. |
| `ros2_param_dump` | `recon` | N1 | **Volcado de parámetros**. Intenta leer los parámetros de los nodos visibles en el dominio ROS 2. Detecta credenciales, IPs hardcodeadas y URLs privadas. |
| `ros2_param_set` | `exploit` | N3 | **Escritura de parámetro**. Escribe un parámetro en un nodo ROS 2 vía set_parameters sin autenticación (si no hay SROS2). La respuesta del servicio indica si aceptó el cambio; el efecto posterior depende del nodo. |
| `ros2_qos_attack` | `exploit` | N3 | **Ataque de QoS incompatible**. Publica con QoS `BEST_EFFORT` y compara la compatibilidad con los suscriptores observados. No demuestra pérdida de mensajes legítimos ni un DoS remoto. |
| `ros2_qos_probe` | `recon` | N1 | **Probe de compatibilidad QoS**. Detecta incompatibilidades QoS entre publishers y subscribers que causan pérdida silenciosa de mensajes. Puramente diagnóstico. |
| `ros2_recon` | `recon` | N1 | **Extracción del grafo de computación**. Enumera nodos, tópicos, servicios y parámetros del dominio ROS 2 mediante rclpy. |
| `ros2_rtps_fuzz` | `exploit` | N3 | **Fuzzing RTPS malformado (N3, solo lab)**. N3: envía submensajes RTPS deliberadamente corruptos (longitudes/PID/CDR desbordados, clase CVE-2021-3844x y rmw_fastrtps #828) al discovery del dominio. Un parser DDS vulnerable puede caer o ejecutar código. No confirma el crash, solo el envío. Solo entornos de laboratorio autorizados. |
| `ros2_secure_probe` | `recon` | N1 | **Indicios de seguridad DDS**. Lista nodos y publica en un tópico de prueba desde el worker; no determina la configuración del objetivo remoto. |
| `ros2_service_call` | `exploit` | N3 | **Manipulación de servicios**. Invoca servicios del robot para alterar su estado operativo (parada de emergencia, limpieza de costmaps, etc.). |
| `ros2_sros2_bypass` | `exploit` | N1 | **Prueba de acceso SROS2 sin credenciales**. Crea un participante SIN credenciales en el dominio e intenta descubrir y recibir tráfico. El resultado describe el dominio, no la IP elegida: nodos accesibles pueden pertenecer a otros hosts del mismo ROS_DOMAIN_ID. |
| `ros2_tf_poison` | `exploit` | N3 | **Envenenamiento TF**. Publica transformadas TF falsas (map→odom, offset configurable) y detecta lectores conectados. No verifica el efecto sobre SLAM o navegación. Editable en 3D desde Inspect. |
| `ros2_tf_tree` | `recon` | N1 | **Mapa del árbol TF**. Suscribe a /tf y /tf_static, reconstruye el árbol de frames, detecta raíces y profundidad. Identifica frames típicos de Nav2/SLAM (map, odom, base_link). Mapa estructural del robot sin instrumentar. |
| `ros2_topic_listen` | `recon` | N1 | **Escucha pasiva de tópico**. Suscripción pasiva a cualquier tópico ROS 2 sin autenticación DDS. Detecta credenciales, tokens y datos sensibles. |
| `ros_replay_attack` | `exploit` | N3 | **Ataque de replay**. Graba mensajes de un tópico y los reinyecta a velocidad acelerada; informa suscriptores visibles, pero no confirma recepción o efecto en el robot. |

## ROS 1 / ROS 2

| Identificador | Fase | Riesgo físico | Función |
| --- | --- | --- | --- |
| `passive_traffic_audit` | `recon` | N0 | **Auditoría pasiva de tráfico**. Sniff Scapy del TCP/UDP del target durante una ventana. Mapea servicios no-ROS (MQTT, gRPC, HTTP, Modbus, mDNS…) que el robot use. Revela la superficie de ataque más allá de la red ROS: backend cloud, brokers IoT, gestión remota. |
| `robot_fingerprint` | `recon` | N1 | **Fingerprinting de robot**. Identifica marca y modelo del robot (TurtleBot3, UR5e, Spot, Husky…) por patrón de tópicos y nodos. |
| `ros2_rosbridge_probe` | `recon` | N1 | **Detección de rosbridge (WS)**. Probe WebSocket en 9090/9091 con handshake RFC 6455 manual. Si responde rosbridge, enumera /rosapi/topics, /rosapi/services y detecta presencia de /rosauth (autenticación). Funciona contra ROS 1 y ROS 2. |
| `ros_camera_spoof` | `exploit` | N3 | **Suplantación de cámara**. Publica frames en un tópico de cámara y detecta suscriptores conectados; no confirma que el robot los procese. Funciona en ROS 1 y ROS 2. |
| `ros_clock_attack` | `exploit` | N3 | **Manipulación del reloj (/clock)**. Publica tiempo manipulado en /clock (freeze/accelerate/zero). Solo nodos con use_sim_time=true dependen de ese reloj; el módulo no verifica el efecto en cada nodo. Funciona en ROS 1 y ROS 2. |
| `ros_config_audit` | `recon` | N1 | **Auditoría de configuración**. Audita misconfiguraciones del entorno ROS sin atacar: rosmaster/dominio accesibles sin autenticación, SROS2 inactivo, ROS_DOMAIN_ID por defecto, use_sim_time en producción y secretos en parámetros. |
| `ros_estop_inject` | `exploit` | N3 | **Inyección de parada de emergencia**. Descubre interfaces e-stop/halt/safety e intenta enviar un payload. Reporta lectores o respuestas, pero no verifica que el robot se detenga. |
| `ros_log_exfil` | `post` | N1 | **Exfiltración de logs (/rosout)**. Suscripción pasiva a /rosout sin autenticación. Estructura los logs por nodo y nivel, y detecta credenciales/tokens/rutas sensibles en el texto. Funciona en ROS 1 y ROS 2. |
| `ros_nav_attack` | `exploit` | N3 | **Ataque a la navegación (Nav2/move_base)**. Envía goals de navegación (goal_flood/unsafe_goal/cancel_goal) a Nav2 o move_base. Reporta aceptación/cancelación; no verifica movimiento o finalización de la misión. |

## Interpretación de resultados

Los módulos de captura pueden crear archivos PCAP o bag descargables si la tarea llega a completarse. Los módulos que modifican parámetros o registros pueden dejar cambios; la restauración solo se ofrece cuando el módulo conserva un estado anterior compatible. Verifica cada resultado y el estado del robot antes de concluir que una prueba tuvo efecto. La [política de seguridad](../SECURITY.es.md) explica los niveles y las precauciones operativas.
