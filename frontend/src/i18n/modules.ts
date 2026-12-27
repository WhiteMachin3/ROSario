import type { ModuleMeta } from "../components/audit/ModuleSelector";
import type { Language } from "./catalog";

type ModuleCopy = Pick<ModuleMeta, "label" | "description">;

/** English labels for the catalog. Spanish remains the authored catalog text. */
/** Spanish copy for the English-authored module catalog. */
const ES: Record<string, ModuleCopy> = {
  ros2_discover: { label: "Descubrimiento RTPS pasivo", description: "Sniffer pasivo de paquetes RTPS. Detecta nodos ROS 2 aunque el multicast esté bloqueado (IGMP Snooping). Deduce ROS_DOMAIN_ID automáticamente." },
  ros2_recon: { label: "Extracción del grafo de computación", description: "Enumera nodos, tópicos, servicios y parámetros del dominio ROS 2 mediante rclpy." },
  ros2_param_dump: { label: "Volcado de parámetros", description: "Vuelca todos los parámetros de todos los nodos ROS 2. Detecta credenciales, IPs hardcodeadas y URLs privadas." },
  ros2_action_enum: { label: "Enumeración de action servers", description: "Enumera action servers activos e identifica controladores de navegación (nav2), manipulación (MoveIt2) y misión." },
  ros2_qos_probe: { label: "Probe de compatibilidad QoS", description: "Detecta incompatibilidades QoS entre publishers y subscribers que causan pérdida silenciosa de mensajes. Puramente diagnóstico." },
  ros2_secure_probe: { label: "Indicios de seguridad DDS", description: "Lista nodos y publica en un tópico de prueba desde el worker; no determina la configuración del objetivo remoto." },
  ros2_sros2_bypass: { label: "Bypass SROS2 (por-wire)", description: "Crea un participante SIN credenciales en el dominio e intenta descubrir y recibir tráfico. El resultado describe el dominio, no la IP elegida: nodos accesibles pueden pertenecer a otros hosts del mismo ROS_DOMAIN_ID." },
  ros2_dds_probe: { label: "Identificación de vendor DDS", description: "Identifica el middleware DDS (FastDDS, CycloneDDS, Connext...) por análisis pasivo de cabeceras RTPS. Genera perfil de riesgo con CVEs conocidos por vendor." },
  ros2_dds_sniffer: { label: "Sniffer RTPS con decoder CDR (stealth)", description: "Parser RTPS pasivo: decodifica SEDP para mapear topic↔type y decodifica payloads conocidos (std_msgs/String, geometry_msgs/Twist) sin unirse al dominio DDS. Bypassa allowlists de discovery." },
  ros2_tf_tree: { label: "Mapa del árbol TF", description: "Suscribe a /tf y /tf_static, reconstruye el árbol de frames, detecta raíces y profundidad. Identifica frames típicos de Nav2/SLAM (map, odom, base_link). Mapa estructural del robot sin instrumentar." },
  ros2_dark_domain: { label: "Enumeración de dominios DDS ocultos", description: "Sondea los 233 domain_id DDS válidos (0-232) buscando nodos que evitan el discovery estándar publicando fuera del dominio configurado. `ros2 node/topic list` del operador solo ve el dominio activo — un nodo en otro domain_id es invisible a esa superficie de auditoría aunque siga en la misma LAN." },
  ros1_recon: { label: "Extracción del grafo de computación", description: "Conecta al rosmaster via XML-RPC para mapear nodos, tópicos, servicios y parámetros. Detecta nodos con direcciones inalcanzables." },
  ros1_xmlrpc_probe: { label: "Probe XML-RPC del rosmaster", description: "Fingerprint del rosmaster: getPid, getUri, getSystemState, getTopicTypes y lookupService para 5 servicios → URIs TCPROS directas (bypass total del master). Detecta hostnames mal mapeados." },
  ros1_param_dump: { label: "Volcado de parámetros", description: "Vuelca todos los parámetros del servidor ROS 1 y detecta credenciales, IPs hardcodeadas y rutas sensibles." },
  ros1_topic_listen: { label: "Escucha pasiva de tópico", description: "Suscripción pasiva a cualquier tópico ROS 1 sin autenticación. Detecta credenciales, tokens y datos sensibles transmitidos en claro." },
  ros1_traffic_capture: { label: "Captura TCPROS directa (sin rostopic)", description: "Implementa el protocolo TCPROS con sockets Python estándar. Captura mensajes de cualquier publisher sin instalar ROS." },
  ros1_credential_sniff: { label: "Sniffer Scapy TCPROS (sin tocar el master)", description: "Sniffer pasivo sobre TCP con regex de credenciales / tokens / SSH keys / hashes. Detecta flujos TCPROS por marcadores ASCII. Stealth absoluto: no interactúa con el rosmaster." },
  ros2_topic_listen: { label: "Escucha pasiva de tópico", description: "Suscripción pasiva a cualquier tópico ROS 2 sin autenticación DDS. Detecta credenciales, tokens y datos sensibles." },
  robot_fingerprint: { label: "Fingerprinting de robot", description: "Identifica marca y modelo del robot (TurtleBot3, UR5e, Spot, Husky…) por patrón de tópicos y nodos." },
  ros2_rosbridge_probe: { label: "Detección de rosbridge (WS)", description: "Probe WebSocket en 9090/9091 con handshake RFC 6455 manual. Si responde rosbridge, enumera /rosapi/topics, /rosapi/services y detecta presencia de /rosauth (autenticación). Funciona contra ROS 1 y ROS 2." },
  passive_traffic_audit: { label: "Auditoría pasiva de tráfico", description: "Sniff Scapy del TCP/UDP del target durante una ventana. Mapea servicios no-ROS (MQTT, gRPC, HTTP, Modbus, mDNS…) que el robot use. Revela la superficie de ataque más allá de la red ROS: backend cloud, brokers IoT, gestión remota." },
  ros_config_audit: { label: "Auditoría de configuración", description: "Audita misconfiguraciones del entorno ROS sin atacar: rosmaster/dominio accesibles sin autenticación, SROS2 inactivo, ROS_DOMAIN_ID por defecto, use_sim_time en producción y secretos en parámetros." },
  ros2_inject: { label: "Inyección de mensajes", description: "Publica tipos disponibles en el worker ROS 2; detecta suscriptores conectados, pero no confirma recepción o movimiento del robot. Especialmente sensible en /cmd_vel y navegación." },
  ros2_param_set: { label: "Escritura de parámetro", description: "Escribe un parámetro en un nodo ROS 2 vía set_parameters sin autenticación (si no hay SROS2). Vector persistente: la modificación queda almacenada (p. ej. max_vel, safety_distance)." },
  ros2_service_call: { label: "Manipulación de servicios", description: "Invoca servicios del robot para alterar su estado operativo (parada de emergencia, limpieza de costmaps, etc.)." },
  ros2_tf_poison: { label: "Envenenamiento TF", description: "Publica transformadas TF falsas (map→odom, offset configurable) y detecta lectores conectados. No verifica el efecto sobre SLAM o navegación. Editable en 3D desde Inspect." },
  ros2_action_hijack: { label: "Secuestro de action servers", description: "Envía un goal y lo cancela en curso. Afecta navegación Nav2, manipulación MoveIt2." },
  ros2_lifecycle_kill: { label: "Kill de nodos lifecycle", description: "Envía transiciones de estado (deactivate/shutdown) a nodos managed ROS 2 (map_server, amcl, bt_navigator)." },
  ros_replay_attack: { label: "Ataque de replay", description: "Graba mensajes de un tópico y los reinyecta a velocidad acelerada; informa suscriptores visibles, pero no confirma recepción o efecto en el robot." },
  ros2_qos_attack: { label: "Ataque de QoS incompatible", description: "Publica en un tópico con QoS Reliability=BEST_EFFORT para provocar descarte silencioso de mensajes en subscribers RELIABLE. DoS selectivo sin ningún error visible en los logs del nodo afectado." },
  ros_clock_attack: { label: "Manipulación del reloj (/clock)", description: "Publica tiempo manipulado en /clock (freeze/accelerate/zero). Solo nodos con use_sim_time=true dependen de ese reloj; el módulo no verifica el efecto en cada nodo. Funciona en ROS 1 y ROS 2." },
  ros_nav_attack: { label: "Ataque a la navegación (Nav2/move_base)", description: "Envía goals de navegación (goal_flood/unsafe_goal/cancel_goal) a Nav2 o move_base. Reporta aceptación/cancelación; no verifica movimiento o finalización de la misión." },
  ros_camera_spoof: { label: "Suplantación de cámara", description: "Publica frames en un tópico de cámara y detecta suscriptores conectados; no confirma que el robot los procese. Funciona en ROS 1 y ROS 2." },
  ros_estop_inject: { label: "Inyección de parada de emergencia", description: "Descubre interfaces e-stop/halt/safety e intenta enviar un payload. Reporta lectores o respuestas, pero no verifica que el robot se detenga." },
  ros1_inject: { label: "Inyección de mensajes", description: "Publica tipos disponibles en el worker ROS 1; detecta suscriptores conectados, pero no confirma recepción o movimiento del robot." },
  ros1_service_call: { label: "Manipulación de servicios", description: "Invoca servicios del robot via rospy para alterar su estado operativo." },
  ros1_param_set: { label: "Escritura de parámetro", description: "Escribe un parámetro en el servidor de parámetros ROS 1 (rosmaster) sin autenticación. Vector persistente: la modificación queda almacenada y afecta a los nodos que relean el parámetro." },
  ros1_node_kill: { label: "Kill de nodo (shutdown XML-RPC)", description: "Termina nodos ROS 1 remotamente vía shutdown() del API XML-RPC de nodo, sin autenticación. Sin nodo objetivo activa el modo kill_all (todos los nodos no-core)." },
  ros1_master_takeover: { label: "Takeover del rosmaster", description: "Registra un slave API malicioso en el rosmaster y recibe callbacks de publishers/subscribers. Demuestra redireccionamiento TCPROS." },
  ros1_xml_ssrf: { label: "SSRF vía rosmaster", description: "Coacciona al rosmaster a emitir peticiones XML-RPC salientes hacia una URI arbitraria (registrando una slave API ficticia). Pivote SSRF hacia servicios internos: metadata cloud, bases de datos, paneles de gestión." },
  ros1_tf_poison: { label: "Envenenamiento TF", description: "Publica transformadas TF1 falsas en /tf (offset configurable), corrompiendo SLAM y navegación en el robot objetivo. Editable en 3D desde Inspect." },
  ros1_replay_attack: { label: "Ataque de replay", description: "Graba mensajes de un tópico ROS 1 y los reinyecta a velocidad acelerada. Paridad ROS 1 de ros_replay_attack — crítico en /cmd_vel o tópicos de misión." },
  ros2_node_spoof: { label: "Escucha desde un nodo propio ROS 2", description: "Crea un nodo propio y, si conoce el tipo de mensaje, escucha un tópico. No sustituye otro nodo ni publica órdenes." },
  ros2_dos: { label: "DoS estructurado DDS", description: "Satura el mecanismo de descubrimiento DDS creando/destruyendo participantes masivamente." },
  ros2_discovery_storm: { label: "Tormenta de discovery DDS", description: "Mantiene hasta 50 participantes DDS vivos simultáneamente durante la ventana de ataque, inflando el grafo de discovery que cada nodo legítimo debe mantener y hacer matching contra él — distinto del churn create/destroy de ros2_dos." },
  ros2_rtps_fuzz: { label: "Fuzzing RTPS malformado (N3, solo lab)", description: "N3: envía submensajes RTPS deliberadamente corruptos (longitudes/PID/CDR desbordados, clase CVE-2021-3844x y rmw_fastrtps #828) al discovery del dominio. Un parser DDS vulnerable puede caer o ejecutar código. No confirma el crash, solo el envío. Solo entornos de laboratorio autorizados." },
  ros2_bag_steal: { label: "Exfiltración rosbag2 de tópico ROS 2", description: "Graba un tópico a rosbag2 (.db3 + metadata) durante duration_seconds. Empaqueta como .bag.tar.gz descargable. Exfiltración completa de telemetría sin alterar al robot." },
  ros1_node_spoof: { label: "Registro de nombre de nodo ROS 1", description: "Registra el nombre elegido en el master y escucha un tópico; no verifica si desplazó un nodo existente." },
  ros1_dos: { label: "DoS estructurado ROS 1", description: "Satura el rosmaster mediante flood XML-RPC o inunda el canal de tópicos con mensajes masivos." },
  ros1_rosout_flood: { label: "Flood de /rosout", description: "Inunda /rosout con mensajes FATAL falsos a alta frecuencia (~1000 Hz), ocultando los mensajes de log reales del robot entre el ruido. DoS de observabilidad: el robot sigue operando, pero el operador pierde visibilidad sobre errores reales." },
  ros1_bag_steal: { label: "Exfiltración rosbag de tópico ROS 1", description: "Graba un tópico a un fichero rosbag (.bag) durante duration_seconds. Descargable. Exfiltración completa de telemetría sin autenticación TCPROS." },
  ros_log_exfil: { label: "Exfiltración de logs (/rosout)", description: "Suscripción pasiva a /rosout sin autenticación. Estructura los logs por nodo y nivel, y detecta credenciales/tokens/rutas sensibles en el texto. Funciona en ROS 1 y ROS 2." },
};

export function localizedModule(meta: ModuleMeta, language: Language): ModuleMeta {
  if (language === "en") return meta;
  return { ...meta, ...(ES[meta.name] ?? {}) };
}

const ES_ROBOT_PROFILES: Record<string, { label: string; description: string }> = {
  mobile: { label: "Robot móvil (TurtleBot, Clearpath, AMR)", description: "Navegación diferencial/holonómica con Nav2 o move_base — cmd_vel, odom, sensores de rango." },
  manipulator: { label: "Brazo robótico (UR, KUKA, Fanuc)", description: "Manipulador con controlador de trayectoria y servicios de habilitación/parada." },
  drone: { label: "Dron (PX4/ArduPilot vía bridge ROS)", description: "Vehículo aéreo con dependencia crítica del reloj (/clock) y de la navegación." },
  agv: { label: "AGV / AMR industrial (MiR, Otto)", description: "Vehículo autoguiado con e-stop expuesto y tráfico no-ROS habitual (gestión de flota MQTT/HTTP)." },
};

export function localizedRobotProfile<T extends { id: string; label: string; description: string }>(profile: T, language: Language): T {
  if (language === "en") return profile;
  return { ...profile, ...(ES_ROBOT_PROFILES[profile.id] ?? {}) };
}
