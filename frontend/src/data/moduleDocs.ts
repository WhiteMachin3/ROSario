/**
 * Curated per-module prose for the documentation reference (hybrid mode).
 *
 * Complements `MODULE_CATALOG` (label/description/phase/risk) and the manifest
 * from the live backend (parameters/duration). This covers the "why" that does not fit in
 * a one-line description: internal logic, outputs, and nuances.
 *
 * `how`      — how it works internally (the technique).
 * `produces` — findings or artifacts it generates.
 * `note`     — operational nuance: stealth, requirements, gotchas.
 */
export interface ModuleDoc {
  how: string;
  produces: string;
  note?: string;
}

const MODULE_DOCS_ES: Record<string, ModuleDoc> = {
  // ── RECON ROS 2 ────────────────────────────────────────────────────────────
  ros2_discover: {
    how: "Captura paquetes UDP con Scapy y filtra los que empiezan por los magic bytes RTPS. Del puerto destino deduce el ROS_DOMAIN_ID con la fórmula del estándar DDS (domain = (puerto − 7400) / 250), sin depender de multicast.",
    produces: "Lista de participantes ROS 2 detectados y el/los dominios DDS activos, aunque el IGMP snooping bloquee el descubrimiento por multicast.",
    note: "Pasivo total: no crea ningún participante, así que la víctima no ve un nodo nuevo en su discovery.",
  },
  ros2_recon: {
    how: "Crea un nodo rclpy efímero, deja asentar el discovery DDS unos segundos y consulta las APIs nativas del grafo (nodos, tópicos, servicios, acciones, tipos), en vez de parsear la CLI `ros2`, frágil entre distros.",
    produces: "El grafo de computación completo: nodos con sus namespaces, tópicos y tipos, servicios y action servers.",
    note: "Activo: al unirse al dominio aparece como participante. Es el recon más completo pero el menos sigiloso.",
  },
  ros2_param_dump: {
    how: "Enumera los nodos y, por cada uno, llama a list/get de su servicio de parámetros. Sobre nombre y valor aplica la heurística de secretos (credenciales, IPs, URLs, rutas).",
    produces: "Volcado de todos los parámetros, con findings por cada dato sensible detectado (clasificado por severidad).",
  },
  ros2_action_enum: {
    how: "Descubre los action servers del dominio y los clasifica por su interfaz: navegación (NavigateToPose), manipulación (MoveGroup/FollowJointTrajectory) y misión.",
    produces: "Inventario de puntos de control de alto nivel del robot — los objetivos naturales de un secuestro de acción.",
  },
  ros2_qos_probe: {
    how: "Compara los perfiles QoS (reliability, durability, history) anunciados por publishers y subscribers de cada tópico y busca combinaciones incompatibles.",
    produces: "Tópicos donde un emisor y un receptor nunca llegan a comunicarse por QoS incompatible — pérdida silenciosa de datos.",
    note: "Puramente diagnóstico: no escribe nada. Útil para entender por qué un robot 'pierde' mensajes.",
  },
  ros2_secure_probe: {
    how: "Lee ROS_SECURITY_* del worker y prueba desde él el listado de nodos y una publicación de prueba; esas señales no identifican la configuración del objetivo.",
    produces: "Indicios de participación desde el worker, limitados a severidad LOW. No identifica la política de seguridad del host remoto.",
    note: "DDS discovery es por dominio; los nodos observados pueden estar en otros hosts que compartan ROS_DOMAIN_ID.",
  },
  ros2_dds_probe: {
    how: "Analiza pasivamente cabeceras RTPS (vendor ID, locators, QoS por defecto) para identificar el middleware DDS: FastDDS, CycloneDDS, Connext…",
    produces: "Identificación del vendor DDS y un perfil de riesgo con CVEs conocidos asociados a esa implementación.",
  },
  ros2_dds_sniffer: {
    how: "Parser RTPS puro: lee los anuncios SEDP para mapear entityId→(tópico, tipo) y, cuando ve un DATA de un tópico de usuario, decodifica el payload CDR. Para tipos conocidos (String, Twist) lo decodifica con struct; para el resto, hex dump.",
    produces: "Contenido real de los mensajes (no solo presencia), incluyendo posibles secretos, sin instalar los .msg.",
    note: "Stealth: no crea participante DDS, así que bypassa cualquier allowlist de discovery. Solo decodifica tipos conocidos.",
  },
  ros2_tf_tree: {
    how: "Se suscribe a /tf y /tf_static, acumula las transformadas y reconstruye el árbol de frames: detecta raíces, profundidad y frames típicos de Nav2/SLAM (map, odom, base_link).",
    produces: "Mapa estructural del robot (su 'esqueleto' de coordenadas) sin necesidad de instrumentarlo.",
  },
  ros2_dark_domain: {
    how: "Por cada uno de los 233 domain_id DDS válidos (0-232), abre un contexto rclpy aislado y espera una ventana de 500ms de discovery SPDP — sin invocar el CLI ros2 (demasiado lento para 233 iteraciones), directamente vía la API de rclpy.",
    produces: "Lista de domain_id con nodos activos distintos del configurado en el target — nodos que `ros2 node/topic list` del operador nunca vería, porque solo mira el dominio activo.",
    note: "Recon activo pero de solo lectura: cada probe se une brevemente al dominio, no publica ni escribe nada.",
  },
  ros2_topic_listen: {
    how: "Se suscribe con rclpy a un tópico concreto (resolviendo su tipo) y escucha durante una ventana. Sobre el texto decodificado aplica la heurística de secretos en texto libre.",
    produces: "Mensajes capturados + findings por credenciales, tokens o IPs internas transmitidas en claro.",
    note: "Requiere tópico, tipo y definiciones del mensaje instaladas en el worker. Los tipos no disponibles producen un error de resolución.",
  },

  // ── RECON ROS 1 ────────────────────────────────────────────────────────────
  ros1_recon: {
    how: "Conecta al rosmaster por XML-RPC (puerto 11311) y llama a getSystemState/getTopicTypes para mapear el grafo. Marca nodos cuya URI anunciada es inalcanzable (hostnames mal mapeados).",
    produces: "Grafo de computación ROS 1: publishers, subscribers, servicios y la topología de nodos.",
  },
  ros1_xmlrpc_probe: {
    how: "Fingerprint profundo del rosmaster: getPid, getUri, getSystemState, getTopicTypes y lookupService. Resuelve las URIs TCPROS directas de los servicios, permitiendo hablar con los nodos saltándose el master.",
    produces: "Metadatos del master (PID, URI, sistema) y endpoints TCPROS directos de los servicios.",
  },
  ros1_param_dump: {
    how: "Recorre el servidor de parámetros del rosmaster (getParamNames + getParam) y aplica la heurística de secretos sobre nombres y valores.",
    produces: "Volcado completo del param server con findings por credenciales, IPs hardcodeadas y rutas sensibles.",
  },
  ros1_topic_listen: {
    how: "Resuelve el tipo del tópico (o usa AnyMsg como fallback), se suscribe con rospy y escucha. Aplica la heurística de secretos en texto libre sobre el contenido.",
    produces: "Mensajes capturados + findings por datos sensibles en claro.",
    note: "Cualquier nodo en la red puede suscribirse a cualquier tópico — no hay autenticación en ROS 1.",
  },
  ros1_traffic_capture: {
    how: "Reimplementa el protocolo TCPROS con sockets Python estándar: pregunta al publisher por XML-RPC (requestTopic), abre el socket TCP, hace el handshake de cabecera y decodifica los mensajes (length-prefixed).",
    produces: "Mensajes de cualquier publisher capturados sin instalar ROS ni usar `rostopic`, + findings de secretos.",
    note: "Demuestra que no hace falta el stack de ROS para leer un robot ROS 1: basta hablar su protocolo.",
  },
  ros1_credential_sniff: {
    how: "Sniffer Scapy puro sobre tráfico TCP. Identifica flujos TCPROS por sus marcadores ASCII (callerid=, topic=, md5sum=) y aplica regex de credenciales/tokens/SSH-keys/hashes sobre los bytes crudos.",
    produces: "Credenciales y secretos extraídos del cable, asociados a (origen, destino, puerto).",
    note: "Stealth absoluto: ni siquiera consulta al rosmaster. Solo escucha el medio.",
  },

  // ── RECON UNIVERSAL ─────────────────────────────────────────────────────────
  robot_fingerprint: {
    how: "Compara el conjunto de tópicos y nodos observados contra un diccionario de firmas de robots conocidos (TurtleBot3, UR5e, Spot, Husky, Jackal…) y puntúa la coincidencia.",
    produces: "Marca y modelo probables del robot, con nivel de confianza y candidatos alternativos.",
    note: "Funciona en ROS 1 y ROS 2 — solo necesita el grafo, no la versión.",
  },
  ros2_rosbridge_probe: {
    how: "Abre un WebSocket en 9090/9091 con handshake RFC 6455 manual. Si responde rosbridge, llama a /rosapi/topics y /rosapi/services y comprueba si existe /rosauth (autenticación).",
    produces: "Presencia de rosbridge, su inventario de tópicos/servicios y si exige autenticación.",
    note: "rosbridge expone el robot por WebSocket a navegadores — una superficie de ataque web sobre ROS.",
  },
  passive_traffic_audit: {
    how: "Sniff Scapy de todo el TCP/UDP del target durante una ventana y clasifica los servicios no-ROS por puerto y firma: MQTT, gRPC, HTTP, Modbus, mDNS…",
    produces: "Mapa de la superficie de ataque más allá de ROS: brokers IoT, backends cloud, interfaces de gestión.",
  },
  ros_config_audit: {
    how: "Consulta la configuración alcanzable por red sin atacar. En ROS 1 lee el rosmaster por XML-RPC (parámetros, use_sim_time, secretos); en ROS 2 enumera el dominio DDS y comprueba aislamiento (ROS_DOMAIN_ID), si SROS2 está aplicado y use_sim_time por nodo.",
    produces: "Un finding por misconfiguración (auth / dominio / sim_time / secretos) con su severidad: la postura de configuración del objetivo.",
    note: "Solo-lectura (fase recon). Lo que detecta son las debilidades que habilitan a los módulos de explotación; conviene lanzarlo tras el recon del grafo.",
  },
  ros_camera_spoof: {
    how: "Construye un sensor_msgs/Image del tamaño/encoding indicados (negro, ruido aleatorio o un frame propio en base64) y lo publica a ~10 Hz durante la ventana, contando suscriptores conectados.",
    produces: "HIGH si detecta suscriptores conectados; LOW si no observa ninguno. La conexión no confirma recepción ni cambios en la percepción del robot.",
    note: "Publica sensor_msgs/Image; no procesa el estado de percepción remoto. Identifica antes el tópico de cámara con el recon.",
  },
  ros_estop_inject: {
    how: "Busca en el grafo tópicos y servicios cuyo nombre case con patrones de parada de emergencia (e_stop, halt, safety…) y los dispara con el payload adecuado (Bool=true, Empty, std_srvs).",
    produces: "HIGH si se detecta un suscriptor o responde un servicio; INFO si solo se ven nombres coincidentes. No verifica que se active la parada.",
    note: "Envía un payload de prueba a interfaces con nombres e-stop/halt/safety. La respuesta no confirma el estado físico del robot; en ROS 2 el alcance es el dominio DDS.",
  },
  ros1_xml_ssrf: {
    how: "Registra una slave API arbitraria como 'suscriptor' en el rosmaster y fuerza un publisherUpdate: el master emite una petición XML-RPC saliente hacia esa URI. Deshace los registros al terminar.",
    produces: "HIGH si el master acepta la slave API arbitraria y emite el callback (primitiva SSRF confirmada); INFO si no.",
    note: "El master se convierte en pivote hacia servicios internos no expuestos (metadata cloud, bases de datos). No se observa la respuesta interna (va del master al objetivo).",
  },

  // ── EXPLOIT ROS 2 ───────────────────────────────────────────────────────────
  ros2_inject: {
    how: "Crea un publisher rclpy del tipo instalado en el worker y publica el payload durante la ventana, midiendo subscribers locales detectables.",
    produces: "HIGH si se detecta un suscriptor conectado; LOW si no se observan suscriptores. La conexión no confirma entrega, procesamiento ni efecto físico.",
    note: "El tipo de mensaje debe estar instalado en el worker (los mensajes de proyecto requieren añadir su paquete a la imagen y reconstruirla). ROS 2 espera hasta 3 s por DDS discovery antes de publicar; una prueba negativa no demuestra que el host rechace la publicación.",
  },
  ros2_param_set: {
    how: "Llama a set_parameters sobre un nodo en ejecución. Sin SROS2 la escritura se acepta sin autenticación.",
    produces: "La respuesta de set_parameters indica si se aceptó la escritura. El módulo no verifica el efecto posterior en el comportamiento del robot.",
    note: "El valor puede permanecer en el nodo tras la auditoría; el impacto depende de cómo lo use ese nodo.",
  },
  ros2_service_call: {
    how: "Resuelve el tipo del servicio, construye la request y la invoca. Permite disparar acciones operativas del robot (parada de emergencia, limpieza de costmaps, recarga de mapa…).",
    produces: "Respuesta del servicio invocado. Una respuesta no implica por sí sola que se haya producido el efecto físico esperado.",
  },
  ros2_tf_poison: {
    how: "Publica transformadas TF falsas (típicamente map→odom) con un offset de ~10 m y rotación, compitiendo con el emisor legítimo para corromper la localización.",
    produces: "Reporta TF publicado y suscriptores visibles. No confirma que SLAM o navegación usen la transformada ni que cambie su localización.",
  },
  ros2_action_hijack: {
    how: "Actúa como cliente del action server: envía goals arbitrarios y/o cancela los goals legítimos en curso (Nav2, MoveIt2).",
    produces: "Confirma si un action server acepta o cancela un goal. Eso no prueba que el robot se mueva o complete la misión.",
  },
  ros2_lifecycle_kill: {
    how: "Envía transiciones de estado (deactivate/shutdown) a nodos managed/lifecycle (map_server, amcl, bt_navigator) por su servicio de cambio de estado.",
    produces: "Respuesta de servicios lifecycle a una transición solicitada. No afirma que un componente cayó sin comprobar su nuevo estado.",
  },
  ros_replay_attack: {
    how: "Graba mensajes reales de un tópico durante una fase de captura y luego los reinyecta, opcionalmente acelerados o en reversa.",
    produces: "Reporta mensajes reinyectados y suscriptores visibles. No confirma recepción ni cambios de estado; el impacto depende del tópico y del nodo.",
  },
  ros2_qos_attack: {
    how: "Publica en el tópico objetivo con QoSProfile(reliability=BEST_EFFORT) y observa perfiles anunciados por endpoints.",
    produces: "Reporta perfiles QoS y endpoints compatibles/incompatibles. No confirma que un proceso remoto haya descartado mensajes ni que el tópico permita publicar sin autenticación.",
    note: "Un par BEST_EFFORT/RELIABLE incompatible puede impedir el emparejamiento; el módulo no observa los logs ni el estado interno del nodo remoto.",
  },
  ros2_rtps_fuzz: {
    how: "Construye paquetes RTPS con cabecera válida y submensajes DATA deliberadamente corruptos (longitud octetsToNextHeader que desborda el buffer, ParameterList con PID de longitud absurda, string CDR de longitud 0xFFFFFFFF) y los envía en bucle a los puertos de discovery del dominio (multicast SPDP + unicast del target).",
    produces: "Confirmación de envío (paquetes enviados, plantillas usadas); no observa el proceso del target, así que no confirma el crash — es un probe de robustez/DoS, no una prueba de impacto medido.",
    note: "N3: un parser DDS vulnerable (clase CVE-2021-3844x / rmw_fastrtps #828) puede caer o ejecutar código al recibirlo. Solo laboratorio o autorización explícita.",
  },
  ros2_sros2_bypass: {
    how: "Crea un participante DDS SIN credenciales en el dominio del target e intenta descubrir y recibir tráfico.",
    produces: "Si entra → confirma participación sin credenciales en al menos un participante del dominio. Si no observa nada, no identifica por sí solo la política aplicada.",
    note: "El resultado es de dominio, no de host: no prueba que el nodo descubierto pertenezca a la IP seleccionada.",
  },

  // ── EXPLOIT UNIVERSAL ───────────────────────────────────────────────────────
  ros_clock_attack: {
    how: "Publica tiempo manipulado en /clock (freeze, accelerate o zero). Si los nodos corren con use_sim_time=true, toman su tiempo de ahí.",
    produces: "Publica en /clock y consulta indicios de use_sim_time. No verifica por sí solo un salto de reloj ni el efecto sobre cada nodo.",
    note: "Funciona en ROS 1 y ROS 2. Solo los nodos que usan el reloj simulado pueden depender de /clock.",
  },
  ros_nav_attack: {
    how: "Construye y envía goals de navegación reales: inundación de goals, goal inseguro o cancelación, al action /navigate_to_pose (Nav2) o a /move_base_simple/goal (ROS 1).",
    produces: "Confirma si el action server acepta o cancela goals. Eso no prueba que el robot se mueva o complete la misión.",
  },

  // ── EXPLOIT ROS 1 ───────────────────────────────────────────────────────────
  ros1_inject: {
    how: "Resuelve la clase anunciada por el tópico o carga un tipo ROS 1 disponible y publica con rospy, midiendo conexiones de suscriptores.",
    produces: "HIGH si se detecta un suscriptor conectado; LOW si no se observan suscriptores. La conexión no confirma entrega, procesamiento ni efecto físico.",
    note: "Si el tópico anuncia un tipo distinto del solicitado, la ejecución se rechaza antes de publicar.",
  },
  ros1_service_call: {
    how: "Invoca un servicio ROS 1 vía rospy con la request construida a partir de su tipo, alterando el estado operativo del robot.",
    produces: "Resultado de la llamada — acción operativa disparada sin autenticación.",
  },
  ros1_param_set: {
    how: "Escribe un parámetro en el rosmaster (setParam). No hay autenticación: cualquiera en la red puede modificarlo.",
    produces: "Parámetro alterado de forma persistente; afecta a los nodos que lo relean.",
  },
  ros1_node_kill: {
    how: "Llama al método shutdown() del API XML-RPC de un nodo. Sin nodo objetivo, activa kill_all y termina todos los nodos no-core.",
    produces: "Terminación remota de nodos sin autenticación — denegación de servicio inmediata.",
    note: "El API de nodo ROS 1 expone shutdown() sin ninguna credencial.",
  },
  ros1_master_takeover: {
    how: "Registra un slave API malicioso en el rosmaster (registerSubscriber/Publisher) y recibe los callbacks de negociación, pudiendo redirigir conexiones TCPROS.",
    produces: "Demostración de redireccionamiento del master: man-in-the-middle a nivel de registro.",
  },
  ros1_tf_poison: {
    how: "Publica TF1 falsas en /tf compitiendo con el emisor legítimo, corrompiendo el árbol de transformadas.",
    produces: "SLAM y navegación con localización corrupta — mismo efecto que el gemelo ROS 2.",
  },
  ros1_replay_attack: {
    how: "Graba mensajes reales de un tópico ROS 1 vía rospy.Subscriber durante una fase de captura y los reinyecta con rospy.Publisher a 3x velocidad. Paridad ROS 1 de ros_replay_attack, mismo factor de aceleración y misma partición de progreso.",
    produces: "Demostración de replay: órdenes legítimas repetidas fuera de contexto (crítico en /cmd_vel o misión).",
  },

  // ── POST-EXPLOITATION ────────────────────────────────────────────────────────
  ros2_node_spoof: {
    how: "Crea un nodo ROS 2 con el nombre elegido y, si se indica el tipo de mensaje, se suscribe al tópico seleccionado.",
    produces: "Mensajes recibidos durante la ventana de escucha. No sustituye otro nodo ni altera el flujo del tópico.",
  },
  ros2_dos: {
    how: "Satura el mecanismo de descubrimiento DDS creando y destruyendo participantes masivamente, agotando los recursos de discovery.",
    produces: "Degradación o caída del plano de descubrimiento DDS del dominio.",
  },
  ros2_discovery_storm: {
    how: "A diferencia de ros2_dos (churn secuencial create→destroy), mantiene hasta 50 participantes DDS vivos SIMULTÁNEAMENTE durante toda la ventana de ataque, inflando el tamaño del grafo de discovery en vez de su tasa de altas/bajas.",
    produces: "Un grafo de discovery inflado que cada nodo legítimo del dominio debe mantener y hacer matching contra él, durante toda la ventana de ataque.",
    note: "rclpy.init()/create_node() no son thread-safe entre hilos concurrentes (arriesga un segfault) — por eso la 'tormenta' viene de la cantidad de participantes vivos, no de paralelismo real en su creación.",
  },
  ros2_bag_steal: {
    how: "Se suscribe a un tópico y lo graba a rosbag2 (.db3 + metadata) durante la ventana, empaquetándolo como descargable.",
    produces: "Exfiltración completa de telemetría (un rosbag descargable) sin alterar el robot.",
  },
  ros1_node_spoof: {
    how: "Registra en el master el nombre indicado por el auditor y se suscribe al tópico elegido. Puede coincidir con un nodo existente, pero no comprueba su desplazamiento.",
    produces: "Mensajes recibidos durante la ventana de escucha; no verifica que el nodo original haya sido sustituido.",
  },
  ros1_dos: {
    how: "DoS estructurado en dos modos: flood XML-RPC contra el rosmaster, o inundación del canal de un tópico con mensajes masivos.",
    produces: "Saturación del master o del tópico — denegación de servicio medible.",
  },
  ros1_rosout_flood: {
    how: "Publica mensajes rosgraph_msgs/Log de nivel FATAL en /rosout a ~1000 Hz (mismo patrón que la Topic Flood de ros1_dos, pero dirigido al canal de logging).",
    produces: "El canal /rosout inundado de ruido FATAL falso — cualquier monitor (rqt_console, rosout_agg, dashboards) ve los errores reales del robot ocultos entre el flood.",
    note: "DoS de observabilidad, no de red: el robot sigue operando con normalidad, pero su operador pierde visibilidad mientras dura el ataque.",
  },
  ros1_bag_steal: {
    how: "Graba un tópico a un fichero rosbag (.bag) durante la ventana, vía TCPROS sin autenticación.",
    produces: "Rosbag descargable con la telemetría exfiltrada.",
  },
  ros_log_exfil: {
    how: "Se suscribe pasivamente a /rosout, estructura los logs por nodo y nivel, y aplica la heurística de secretos sobre el texto.",
    produces: "Logs estructurados + findings por credenciales/tokens/rutas filtradas en mensajes de log.",
    note: "Funciona en ROS 1 y ROS 2; los logs suelen filtrar más de lo que sus autores creen.",
  },
};

const MODULE_DOCS_EN: Record<string, ModuleDoc> = {
  ros2_discover: {
    how: "Captures UDP packets with Scapy and filters RTPS magic bytes. It infers ROS_DOMAIN_ID from the destination port using the DDS standard formula, without relying on multicast.",
    produces: "Detected ROS 2 participants and active DDS domains, including when IGMP snooping blocks multicast discovery.",
    note: "Fully passive: it creates no participant and adds no node to the target's discovery graph.",
  },
  ros2_recon: {
    how: "Creates a temporary rclpy node, waits for DDS discovery, then queries native graph APIs for nodes, topics, services, actions and types instead of parsing the distro-dependent ros2 CLI.",
    produces: "The ROS 2 computation graph: nodes and namespaces, topics and types, services and action servers.",
    note: "Active: joining the domain makes the worker visible as a participant. It is the most complete but least stealthy recon module.",
  },
  ros2_param_dump: {
    how: "Enumerates nodes and calls each node's parameter list/get services. A secret-detection heuristic checks names and values for credentials, IP addresses, URLs and paths.",
    produces: "All readable parameters, with a finding for each sensitive value detected and its severity.",
  },
  ros2_action_enum: {
    how: "Discovers action servers in the domain and classifies their interfaces, including navigation (NavigateToPose), manipulation (MoveGroup/FollowJointTrajectory) and missions.",
    produces: "An inventory of the robot's high-level control points and potential action targets.",
  },
  ros2_qos_probe: {
    how: "Compares publisher and subscriber QoS profiles (reliability, durability and history) for each topic and identifies incompatible combinations.",
    produces: "Topics where incompatible QoS can prevent a publisher and subscriber from communicating, causing silent data loss.",
    note: "Diagnostic only; it does not write to the system. Useful when investigating why a robot drops messages.",
  },
  ros2_secure_probe: {
    how: "Reads ROS_SECURITY_* on the worker and tests node listing and a test publication from that worker. These signals do not reveal the target's configuration.",
    produces: "Signals about participation from the worker, limited to LOW severity. It does not identify the remote host's security policy.",
    note: "DDS discovery is domain-wide; observed nodes may be on other hosts sharing the same ROS_DOMAIN_ID.",
  },
  ros2_dds_probe: {
    how: "Passively analyzes RTPS headers (vendor ID, locators and default QoS) to identify middleware such as Fast DDS, Cyclone DDS or Connext.",
    produces: "DDS vendor identification and a risk profile based on known CVEs for that implementation.",
  },
  ros2_dds_sniffer: {
    how: "Parses RTPS announcements to map entity IDs to topics and types, then decodes CDR payloads for user-topic DATA. Known types such as String and Twist are decoded; others are shown as hex.",
    produces: "Message contents, rather than presence alone, including potential secrets, without installing message definitions.",
    note: "Does not create a DDS participant, so it can bypass discovery allowlists. It decodes only known message types.",
  },
  ros2_tf_tree: {
    how: "Subscribes to /tf and /tf_static, collects transforms and reconstructs the frame tree, including roots, depth and common Nav2/SLAM frames such as map, odom and base_link.",
    produces: "A structural map of the robot's coordinate frames without instrumenting it.",
  },
  ros2_dark_domain: {
    how: "Opens an isolated rclpy context for each of the 233 valid DDS domain IDs (0–232) and listens for a 500 ms SPDP discovery window, without the slower ros2 CLI.",
    produces: "Active nodes on domain IDs other than the target's configured domain that the operator's usual node/topic list would not show.",
    note: "Active but read-only reconnaissance: each probe briefly joins a domain and does not publish or write data.",
  },
  ros2_topic_listen: {
    how: "Subscribes with rclpy to a selected topic, resolves its type and listens for a time window. A text heuristic checks decoded content for secrets.",
    produces: "Captured messages and findings for credentials, tokens or internal IP addresses sent in clear text.",
    note: "Requires the topic, type and message definitions to be installed in the worker. Unsupported types fail resolution.",
  },
  ros1_recon: {
    how: "Connects to the rosmaster over XML-RPC (port 11311) and calls getSystemState/getTopicTypes to map the graph. Marks nodes whose advertised URI is unreachable, such as misconfigured hostnames.",
    produces: "The ROS 1 computation graph: publishers, subscribers, services and node topology.",
  },
  ros1_xmlrpc_probe: {
    how: "Fingerprints the rosmaster with getPid, getUri, getSystemState, getTopicTypes and lookupService. Resolves direct TCPROS service URIs so clients can reach nodes without going through the master.",
    produces: "Master metadata (PID, URI and system state) and direct TCPROS service endpoints.",
  },
  ros1_param_dump: {
    how: "Walks the rosmaster parameter server with getParamNames/getParam and checks names and values with a secret-detection heuristic.",
    produces: "A full parameter-server dump with findings for credentials, hard-coded IP addresses and sensitive paths.",
  },
  ros1_topic_listen: {
    how: "Resolves the topic type (or falls back to AnyMsg), subscribes with rospy and checks decoded free text for secrets.",
    produces: "Captured messages and findings for sensitive data sent in clear text.",
    note: "Any node on the network can subscribe to any ROS 1 topic; ROS 1 has no authentication.",
  },
  ros1_traffic_capture: {
    how: "Reimplements TCPROS with standard Python sockets: asks the publisher for requestTopic over XML-RPC, opens TCP, performs the header handshake and decodes length-prefixed messages.",
    produces: "Messages captured from publishers without installing ROS or using rostopic, plus secret findings.",
    note: "Demonstrates that reading a ROS 1 robot requires only its protocol, not the ROS software stack.",
  },
  ros1_credential_sniff: {
    how: "Passively sniffs TCP with Scapy, recognizes TCPROS markers (callerid=, topic=, md5sum=) and scans raw bytes for credentials, tokens, SSH keys and hashes.",
    produces: "Credentials and secrets observed on the wire, associated with source, destination and port.",
    note: "Fully passive: it does not query the rosmaster or interact with the target.",
  },
  robot_fingerprint: {
    how: "Compares observed topics and nodes with signatures for known robots (TurtleBot 3, UR5e, Spot, Husky, Jackal and others) and scores matches.",
    produces: "Likely robot make and model, confidence level and alternative candidates.",
    note: "Works with ROS 1 and ROS 2. It needs the graph, not the ROS version.",
  },
  ros2_rosbridge_probe: {
    how: "Performs a manual RFC 6455 WebSocket handshake on ports 9090/9091. If rosbridge responds, queries /rosapi/topics and /rosapi/services and checks whether /rosauth is present.",
    produces: "Whether rosbridge is present, its topic/service inventory and whether authentication is required.",
    note: "rosbridge exposes the robot to browsers over WebSocket, creating a web-facing surface for ROS.",
  },
  passive_traffic_audit: {
    how: "Uses Scapy to observe all target TCP/UDP traffic for a time window and classify non-ROS services by port and signature, including MQTT, gRPC, HTTP, Modbus and mDNS.",
    produces: "An attack-surface map beyond ROS, including IoT brokers, cloud backends and management interfaces.",
  },
  ros_config_audit: {
    how: "Checks network-accessible settings without running attacks. For ROS 1 it reads rosmaster parameters; for ROS 2 it enumerates DDS and checks domain isolation, SROS2 and use_sim_time.",
    produces: "Findings for configuration weaknesses involving authentication, domains, simulated time or secrets, with severity ratings.",
    note: "Read-only reconnaissance. Run after graph discovery to identify weaknesses that could enable exploit modules.",
  },
  ros_camera_spoof: {
    how: "Builds a sensor_msgs/Image using the selected size and encoding (black, random noise or a supplied base64 frame), publishes at about 10 Hz and counts connected subscribers.",
    produces: "HIGH when subscribers are detected, LOW otherwise. A connection does not confirm delivery or changes to the robot's perception.",
    note: "Publishes sensor_msgs/Image; it does not inspect remote perception state. Discover the camera topic first.",
  },
  ros_estop_inject: {
    how: "Searches graph topic and service names for emergency-stop patterns (e_stop, halt, safety) and sends a matching payload such as Bool=true, Empty or std_srvs.",
    produces: "HIGH if a subscriber or service response is detected; INFO if only matching names are found. It does not verify that the robot stops.",
    note: "Sends a test payload to interfaces with e-stop/halt/safety names. A response does not confirm the robot's physical state; ROS 2 scope is the DDS domain.",
  },
  ros1_xml_ssrf: {
    how: "Registers an arbitrary slave API as a subscriber with the rosmaster and triggers publisherUpdate, making the master send an outbound XML-RPC request to that URI. Removes registrations when finished.",
    produces: "HIGH if the master accepts the arbitrary slave API and sends the callback (SSRF primitive confirmed); INFO otherwise.",
    note: "The master can be used as a pivot to internal services. The module cannot observe the internal response, which travels from the master to the target.",
  },
  ros2_inject: {
    how: "Creates an rclpy publisher for a message type installed on the worker, publishes the payload during the run and measures locally detectable subscribers.",
    produces: "HIGH if a connected subscriber is detected, LOW otherwise. A connection does not confirm delivery, processing or physical effect.",
    note: "The message type must be installed on the worker. ROS 2 waits up to 3 seconds for DDS discovery; a negative result does not prove that the host rejects publication.",
  },
  ros2_param_set: {
    how: "Calls set_parameters on a running node. Without SROS2, the write requires no authentication.",
    produces: "The set_parameters response indicates whether the write was accepted. The module does not verify its later effect on robot behavior.",
    note: "A value may remain on the node after the audit. Impact depends on how that node uses it.",
  },
  ros2_service_call: {
    how: "Resolves the service type, builds a request and calls the service. This can trigger robot operations such as emergency stop, costmap clearing or map reload.",
    produces: "The response from the invoked service. A response alone does not prove that the expected physical effect occurred.",
  },
  ros2_tf_poison: {
    how: "Publishes false TF transforms (typically map→odom) with an offset and rotation, competing with the legitimate publisher and potentially corrupting localization.",
    produces: "Reports published transforms and visible subscribers. It does not confirm that SLAM or navigation used the transform or changed localization.",
  },
  ros2_action_hijack: {
    how: "Acts as an action client, sending arbitrary goals or canceling active goals on servers such as Nav2 and MoveIt 2.",
    produces: "Confirms whether an action server accepts or cancels a goal. This does not prove the robot moved or completed a mission.",
  },
  ros2_lifecycle_kill: {
    how: "Sends deactivate or shutdown transitions to managed lifecycle nodes such as map_server, amcl and bt_navigator through their state-change service.",
    produces: "The lifecycle service response to the requested transition. It does not claim that a component stopped without checking its new state.",
  },
  ros_replay_attack: {
    how: "Records real messages on a topic during a capture phase, then republishes them, optionally at higher speed or in reverse.",
    produces: "Reports replayed messages and visible subscribers. It does not confirm delivery or state changes; impact depends on the topic and node.",
  },
  ros2_qos_attack: {
    how: "Publishes to the target topic with QoSProfile(reliability=BEST_EFFORT) and observes endpoint profiles.",
    produces: "Reports QoS profiles and compatible/incompatible endpoints. It does not confirm that a remote process dropped messages or that the topic accepts unauthenticated publishers.",
    note: "An incompatible BEST_EFFORT/RELIABLE pair may prevent matching. The module cannot observe remote node logs or internal state.",
  },
  ros2_rtps_fuzz: {
    how: "Builds RTPS packets with valid headers and deliberately malformed DATA submessages, including overflowing lengths, oversized PID values and CDR strings, then sends them to domain discovery ports.",
    produces: "Confirms packet transmission and template use. It cannot observe the target process and therefore does not confirm a crash; this is a robustness/DoS probe, not measured impact.",
    note: "N3: vulnerable DDS parsers (including CVE-2021-3844x / rmw_fastrtps #828 classes) may crash or execute code. Authorized lab or explicit authorization only.",
  },
  ros2_sros2_bypass: {
    how: "Creates a DDS participant without credentials in the target domain and attempts to discover and receive traffic.",
    produces: "If participation succeeds, confirms unauthenticated access to at least one participant in the domain. No response alone does not identify the policy in use.",
    note: "Results apply to the domain, not a host: a discovered node may not belong to the selected IP.",
  },
  ros_clock_attack: {
    how: "Publishes manipulated time on /clock (freeze, accelerate or zero). Nodes with use_sim_time=true take their time from this topic.",
    produces: "Reports publication to /clock and checks for use_sim_time signals. It does not independently confirm a clock jump or the effect on each node.",
    note: "Works with ROS 1 and ROS 2. Only nodes using simulated time depend on /clock.",
  },
  ros_nav_attack: {
    how: "Sends navigation goals (goal flood, unsafe goal or cancellation) to Nav2's /navigate_to_pose action or the ROS 1 /move_base_simple/goal topic.",
    produces: "Confirms action-server goal acceptance or cancellation. This does not prove the robot moved or completed a mission.",
  },
  ros1_inject: {
    how: "Resolves the type advertised by a topic or loads a ROS 1 type installed on the worker, then publishes with rospy and measures subscriber connections.",
    produces: "HIGH if a connected subscriber is detected, LOW otherwise. A connection does not confirm delivery, processing or physical effect.",
    note: "If the topic advertises a different type from the requested one, execution is rejected before publication.",
  },
  ros1_service_call: {
    how: "Calls a ROS 1 service through rospy with a request built from its type, which can change the robot's operational state.",
    produces: "The service-call result. Operational actions can be triggered without authentication.",
  },
  ros1_param_set: {
    how: "Writes a parameter to the rosmaster with setParam. ROS 1 has no authentication, so any host on the network can modify it.",
    produces: "A persistent parameter change that affects nodes that read the value again.",
  },
  ros1_node_kill: {
    how: "Calls a node's shutdown() method through its XML-RPC API. Without a selected node, kill_all mode stops every non-core node.",
    produces: "Unauthenticated remote node shutdown and immediate denial of service.",
    note: "The ROS 1 node API exposes shutdown() without credentials.",
  },
  ros1_master_takeover: {
    how: "Registers a malicious slave API with the rosmaster and receives publisher/subscriber callbacks, which can redirect TCPROS connections.",
    produces: "Demonstrates master-level redirection and a registration-layer man-in-the-middle position.",
  },
  ros1_tf_poison: {
    how: "Publishes false ROS 1 transforms on /tf while competing with the legitimate publisher, potentially corrupting the transform tree.",
    produces: "Potentially corrupted SLAM and navigation localization, similar to the ROS 2 counterpart.",
  },
  ros1_replay_attack: {
    how: "Records real ROS 1 topic messages with rospy.Subscriber during a capture phase and republishes them with rospy.Publisher at 3× speed.",
    produces: "Demonstrates replaying legitimate commands out of context; high impact is possible on /cmd_vel or mission topics.",
  },
  ros2_node_spoof: {
    how: "Creates a ROS 2 node with the chosen name and subscribes to the selected topic when its message type is known.",
    produces: "Messages received during the listening window. It does not replace another node or alter topic traffic.",
  },
  ros2_dos: {
    how: "Overloads DDS discovery by creating and destroying participants at high volume, consuming discovery resources.",
    produces: "Potential degradation or failure of the domain's DDS discovery plane.",
  },
  ros2_discovery_storm: {
    how: "Unlike ros2_dos participant churn, keeps up to 50 DDS participants alive simultaneously for the full run, expanding the discovery graph rather than its create/destroy rate.",
    produces: "A larger discovery graph that every legitimate domain node must maintain and match throughout the run.",
    note: "rclpy.init()/create_node() are not thread-safe across threads, so the storm comes from many live participants rather than concurrent creation.",
  },
  ros2_bag_steal: {
    how: "Subscribes to a topic and records it to rosbag2 (.db3 plus metadata) during the run, then packages it for download.",
    produces: "A downloadable rosbag containing collected telemetry without changing robot state.",
  },
  ros1_node_spoof: {
    how: "Registers the operator-selected name with the master and listens to the chosen topic. It may match an existing node name but does not check whether that node was displaced.",
    produces: "Messages received during the listening window; it does not verify replacement of the original node.",
  },
  ros1_dos: {
    how: "Offers two structured denial-of-service modes: XML-RPC flooding against the rosmaster or flooding a topic channel with large messages.",
    produces: "Measured overload of the master or topic channel.",
  },
  ros1_rosout_flood: {
    how: "Publishes rosgraph_msgs/Log messages at FATAL level to /rosout at about 1000 Hz, targeting the logging channel.",
    produces: "False FATAL noise can hide real robot errors from monitors such as rqt_console, rosout_agg and dashboards.",
    note: "This disrupts observability, not the network: the robot may continue operating while the operator loses log visibility.",
  },
  ros1_bag_steal: {
    how: "Records a topic to a .bag file during the run over unauthenticated TCPROS.",
    produces: "A downloadable rosbag containing collected telemetry.",
  },
  ros_log_exfil: {
    how: "Passively subscribes to /rosout, organizes logs by node and level, and checks text with a secret-detection heuristic.",
    produces: "Structured logs and findings for credentials, tokens or sensitive paths exposed in log messages.",
    note: "Works with ROS 1 and ROS 2; logs often reveal more than their authors expect.",
  },
};

export function moduleDocFor(name: string, language: "en" | "es"): ModuleDoc | undefined {
  return language === "es" ? MODULE_DOCS_ES[name] ?? MODULE_DOCS_EN[name] : MODULE_DOCS_EN[name];
}
