import { Callout, Code, DocSection, DocSubsection, DocTable } from "../../components/docs/DocPrimitives";
import { MODULE_CATALOG } from "../../components/audit/ModuleSelector";
import { useLanguage } from "../../i18n";

/**
 * Documentation — ROS methodology and concepts.
 * Kill chain, ROS 1 and ROS 2 threat models, severity/scoring, and MITRE.
 */
export default function Methodology() {
  const { language, text } = useLanguage();
  const t = (es: string, en: string) => language === "en" ? en : es;
  return (
    <div className="space-y-10">
      <DocSection id="kill-chain" title={t("La cadena de ataque de ROSario", "ROSario assessment phases")}>
        <p>
          {t(`Los ${MODULE_CATALOG.length} módulos se organizan en tres fases que representan las etapas de una evaluación de seguridad de robots. La interfaz de Auditorías los agrupa así:`, `The ${MODULE_CATALOG.length} modules are organized into three phases that reflect stages of a robot security assessment. The Audits interface groups them as follows:`)}
        </p>
        <DocTable
          head={[t("Fase", "Phase"), t("Objetivo", "Goal"), t("Ejemplos", "Examples")]}
          rows={[
            [<span className="text-blue-400 font-semibold">{text.phaseRecon}</span>, t("Descubre y caracteriza sin modificar el sistema: nodos, tópicos, parámetros, secretos y superficie de ataque.", "Discover and characterize without changing the system: nodes, topics, parameters, secrets and attack surface."), "ros2_discover, ros1_recon, param_dump, dds_sniffer"],
            [<span className="text-yellow-400 font-semibold">{text.phaseExploit}</span>, t("Interactúa con el robot mediante escrituras, inyecciones, llamadas, secuestros o modificaciones.", "Interact with the robot through writes, injections, calls, hijacks or modifications."), "inject, service_call, tf_poison, action_hijack, nav_attack"],
            [<span className="text-red-400 font-semibold">{text.phasePost}</span>, t("Observa, extrae datos o degrada el servicio mediante escucha, capturas o denegación de servicio.", "Observe, extract data or degrade service through listening, capture or denial of service."), "node_spoof, bag_steal, dos, log_exfil"],
          ]}
        />
        <Callout tone="tip">
          {t("Empieza siempre por el reconocimiento. La mayoría de los módulos de explotación necesitan conocer los tópicos, servicios o nodos que descubre esa fase.", "Start with reconnaissance. Most exploitation modules need to know which topics, services or nodes exist, as discovered in that phase.")}
        </Callout>
        <Callout tone="info">
          {language === "en" ? <><strong>Suggested next steps (automatic chaining).</strong> After reconnaissance, the report suggests relevant exploitation modules and pre-fills their parameters (for example, <Code>/cmd_vel</Code> → command injection; camera → image spoofing; e-stop → trigger the stop). <em>Launch</em> opens the configured launcher. ROSario <strong>suggests but does not run</strong> the next step: the operator must start it and confirm physical risk for levels 2 and 3.</> : <><strong>Próximos pasos (encadenado automático).</strong> Tras el reconocimiento, el informe propone módulos de explotación relevantes y completa sus parámetros (por ejemplo, <Code>/cmd_vel</Code> → inyección de comandos; cámara → suplantación de imagen; e-stop → activar la parada). <em>Lanzar</em> abre el formulario configurado. ROSario <strong>propone, pero no ejecuta</strong> el siguiente paso: el operador debe iniciarlo y confirmar el riesgo físico en los niveles 2 y 3.</>}
        </Callout>
        <Callout tone="tip">
          {language === "en" ? <><strong>Playbooks.</strong> Automate module sequences with conditions (for example, inject into <Code>/cmd_vel</Code> only if reconnaissance finds an exploitable graph) and <Code>{"{auto:…}"}</Code> variables filled from the discovered graph. Every step remains a separate, auditable session.</> : <><strong>Playbooks.</strong> Automatizan secuencias de módulos con condiciones (por ejemplo, inyectar en <Code>/cmd_vel</Code> solo si el reconocimiento encuentra un grafo explotable) y variables <Code>{"{auto:…}"}</Code> que se completan a partir del grafo. Cada paso sigue siendo una sesión individual y auditable.</>}
        </Callout>
        <Callout tone="warning" title={t("Límites y reversión", "Limits and reversibility")}>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              {language === "en" ? <>The <em>revert</em> option is available only in modules that declare it: </> : <>La opción <em>deshacer</em> (revert) solo aparece en los módulos que la declaran: </>}{" "}
              <Code>ros1/ros2_param_set</Code> (restaura el valor previo),{" "}
              <Code>ros2_lifecycle_kill</Code> ({t("reactiva nodos", "reactivates nodes")}) {t("y", "and")}{" "}
              <Code>ros1/ros2_tf_poison</Code> ({t("el botón solo informa de que el efecto terminó al finalizar el módulo; no hay estado persistente que restaurar", "the button only reports that the effect ended when the module finished; there is no persistent state to restore")}). {t("Los demás módulos no ofrecen revert; sus efectos transitorios terminan cuando el módulo finaliza.", "Other modules do not offer revert; their transient effects end when the module finishes.")}
            </li>
          </ul>
        </Callout>
      </DocSection>

      <DocSection id="ros1" title={t("Modelo de amenaza — ROS 1", "ROS 1 threat model")}>
        <p>
          {language === "en" ? <>ROS 1 centers on the <strong>rosmaster</strong>, an XML-RPC server on port <Code>11311</Code> that acts as a directory. Nodes register with it and query which nodes publish each topic. Data travels over <strong>TCPROS</strong>, a direct TCP connection between nodes.</> : <>ROS 1 se organiza alrededor del <strong>rosmaster</strong>, un servidor XML-RPC en el puerto <Code>11311</Code> que actúa como directorio. Los nodos se registran y consultan quién publica cada tópico. Los datos se transfieren por <strong>TCPROS</strong>, una conexión TCP directa entre nodos.</>}
        </p>
        <DocSubsection title={t("Riesgos principales", "Key risks")}>
          <ul className="list-disc pl-5 space-y-1.5">
            <li><strong>{t("Sin autenticación.", "No authentication.")}</strong> {t("El master atiende a cualquiera; la API XML-RPC de cada nodo incluso expone", "The master accepts requests from anyone; each node's XML-RPC API can expose")} <Code>shutdown()</Code> {t("sin credenciales.", "without credentials.")}</li>
            <li><strong>{t("Sin cifrado.", "No encryption.")}</strong> {t("TCPROS viaja en texto claro: quien captura el tráfico puede leer mensajes y cabeceras (callerid, topic, md5sum).", "TCPROS traffic is plaintext: anyone capturing traffic can read messages and headers (callerid, topic, md5sum).")}</li>
            <li><strong>{t("Servidor de parámetros expuesto.", "Exposed parameter server.")}</strong> {t("Cualquiera puede leer y escribir parámetros, que a veces contienen credenciales o IP codificadas.", "Anyone can read and write parameters, which may contain credentials or hardcoded IP addresses.")}</li>
            <li><strong>{t("Confianza en el registro.", "Registration trust.")}</strong> {t("Registrar un nodo con el nombre de otro o una slave API falsa puede alterar registros o provocar callbacks. Hay que verificar si la sustitución tuvo efecto.", "Registering a node under another node's name or advertising a fake slave API can alter registrations or trigger callbacks. Any actual replacement must be verified.")}</li>
          </ul>
        </DocSubsection>
        <Callout tone="info">
          {t("Módulos como ros1_traffic_capture y ros1_credential_sniff muestran que no hace falta instalar ROS: basta comunicarse con TCPROS/XML-RPC mediante sockets para observar una red ROS 1.", "Modules such as ros1_traffic_capture and ros1_credential_sniff show that ROS does not need to be installed: sockets speaking TCPROS/XML-RPC are enough to observe a ROS 1 network.")}
        </Callout>
      </DocSection>

      <DocSection id="ros2" title={t("Modelo de amenaza — ROS 2", "ROS 2 threat model")}>
        <p>
          {language === "en" ? <>ROS 2 removes the master and uses <strong>DDS</strong> (Data Distribution Service) over the <strong>RTPS</strong> wire protocol. Discovery is distributed: participants announce themselves over multicast or unicast, and messages use <strong>CDR</strong> serialization. <strong>ROS_DOMAIN_ID</strong> maps to UDP ports; it separates domains but is not a security boundary.</> : <>ROS 2 elimina el master y usa <strong>DDS</strong> (Data Distribution Service) sobre el protocolo <strong>RTPS</strong>. El descubrimiento es distribuido: los participantes se anuncian por multicast o unicast y los mensajes usan serialización <strong>CDR</strong>. <strong>ROS_DOMAIN_ID</strong> se asigna a puertos UDP; separa dominios, pero no es una frontera de seguridad.</>}
        </p>
        <DocSubsection title={t("Riesgos principales", "Key risks")}>
          <ul className="list-disc pl-5 space-y-1.5">
            <li><strong>{t("Dominio abierto por defecto.", "Open domain by default.")}</strong> {t("Sin DDS-Security, cualquier participante del dominio puede descubrir, leer y escribir.", "Without DDS Security, any domain participant may discover, read and write data.")}</li>
            <li><strong>{t("domain_id no aísla.", "domain_id does not isolate.")}</strong> {t("Se deriva del puerto y puede configurarse libremente; no autentica participantes.", "It is derived from the port and can be set freely; it does not authenticate participants.")}</li>
            <li><strong>{t("RTPS puede inspeccionarse.", "RTPS can be inspected.")}</strong> {t("Un sniffer puede relacionar tópicos y tipos leyendo anuncios SEDP y decodificar payloads sin unirse al dominio.", "A sniffer can map topics to types from SEDP announcements and decode payloads without joining the domain.")}</li>
            <li><strong>{t("Actions y lifecycle.", "Actions and lifecycle.")}</strong> {t("Nav2/MoveIt2 exponen action servers y nodos gestionados que pueden ser objeto de secuestro o desactivación.", "Nav2/MoveIt2 expose action servers and managed nodes that may be hijacked or disabled.")}</li>
          </ul>
        </DocSubsection>
        <DocSubsection title="SROS2 / DDS-Security">
          <p>
            {language === "en" ? <>ROS 2's native security mechanism is <strong>SROS2</strong>, which enables DDS-level authentication, access control and encryption. <Code>ros2_secure_probe</Code> reads worker environment signals and tests domain participation; it cannot confirm the remote host's configuration. <Code>ros2_sros2_bypass</Code> attempts to join without credentials and observes the selected DDS domain. Discovery is domain-based, not IP-based: discovered nodes may belong to other hosts with the same <Code>ROS_DOMAIN_ID</Code>. A positive result does not prove that the selected target or all its topics are accessible; a negative result alone does not identify which policy blocked access.</> : <>El mecanismo de seguridad nativo de ROS 2 es <strong>SROS2</strong>, que activa autenticación, control de acceso y cifrado a nivel DDS. <Code>ros2_secure_probe</Code> lee señales del entorno del worker y prueba la participación en el dominio; no puede confirmar la configuración del host remoto. <Code>ros2_sros2_bypass</Code> intenta entrar sin credenciales y observa el dominio DDS seleccionado. El descubrimiento funciona por dominio, no por IP: los nodos encontrados pueden pertenecer a otros hosts con el mismo <Code>ROS_DOMAIN_ID</Code>. Un resultado positivo no confirma que el target seleccionado ni todos sus tópicos permitan acceso; uno negativo tampoco identifica por sí solo qué política lo bloqueó.</>}
          </p>
        </DocSubsection>
        <DocSubsection title={t("Alcance del target ROS 2", "ROS 2 target scope")}>
          <p>
            {language === "en" ? <>A ROS 2 target provides an IP and <Code>ROS_DOMAIN_ID</Code>, but rclpy-based modules operate on the DDS domain and do not connect to a remote node by IP. If multiple robots share the domain, graph data and tests may include participants from all of them. Interpret findings at the domain level unless evidence identifies the affected host or node.</> : <>Un target ROS 2 aporta una IP y un <Code>ROS_DOMAIN_ID</Code>, pero los módulos basados en rclpy operan en el dominio DDS y no se conectan a un nodo remoto por IP. Si varios robots comparten el dominio, el grafo y las pruebas pueden incluir participantes de todos ellos. Interpreta los findings a nivel de dominio, salvo que la evidencia identifique el host o nodo afectado.</>}
          </p>
        </DocSubsection>
      </DocSection>

      <DocSection id="severidad" title={t("Severidad, confianza y scoring", "Severity, confidence and scoring")}>
        <p>{t("Cada finding tiene una severidad y una confianza. El security score del target las agrega:", "Each finding has a severity and confidence rating. The target's security score aggregates them:")}</p>
        <DocTable
          head={[t("Severidad", "Severity"), t("Peso en el score", "Score weight"), t("Significado típico", "Typical meaning")]}
          rows={[
            [<span className="text-red-400 font-bold">critical</span>, "−30", t("Control directo del robot o credenciales (inyección en /cmd_vel, dominio abierto).", "Direct robot control or exposed credentials (injection into /cmd_vel, open domain).")],
            [<span className="text-orange-400 font-bold">high</span>, "−15", t("Acceso amplio sin autenticación (servidor de parámetros, grafo expuesto, secretos en claro).", "Broad unauthenticated access (parameter server, exposed graph, plaintext secrets).")],
            [<span className="text-yellow-400 font-bold">medium</span>, "−5", t("Exposición relevante sin impacto directo confirmado.", "Relevant exposure without confirmed direct impact.")],
            [<span className="text-blue-300 font-bold">low</span>, "−1", t("Fugas menores, como rutas del sistema o metadatos.", "Minor leaks such as system paths or metadata.")],
            [<span className="text-gray-400 font-bold">info</span>, "0", t("Información contextual; no reduce la puntuación.", "Contextual information; does not reduce the score.")],
          ]}
        />
        <Callout tone="info" title={t("Puntuación del target", "Target score")}>
          <Code>score = max(0, 100 − 30·crit − 15·high − 5·med − 1·low)</Code>. {t("Un target sin informes aún no tiene score (no evaluado), lo que es distinto de 100 (evaluado sin hallazgos penalizables). La", "A target with no reports has no score yet (not assessed), which differs from a score of 100 (assessed with no penalized findings). ")}<strong>{t("La confianza", "Confidence")}</strong> {t("(confirmed / potential) distingue un efecto medido de una exposición estructural; por ejemplo, una inyección con suscriptores conectados es", "(confirmed / potential) distinguishes a measured effect from a structural exposure. For example, an injection with connected subscribers is")} <em>confirmed</em>.
        </Callout>
      </DocSection>

      <DocSection id="riesgo-fisico" title={t("Riesgo físico y severidad", "Physical risk and severity")}>
        <p>
          {language === "en" ? <><strong>Severity</strong> measures how much a finding affects security posture; <strong>physical risk</strong> measures how a module could affect a real robot <em>when run</em>. These are separate dimensions: <Code>ros2_bag_steal</Code> has high severity but N1 physical risk (listen-only), while an aggressive network scan can be N3 even though it is not an attack module. The UI shows each module's level:</> : <><strong>Severidad</strong> mide cuánto afecta un hallazgo a la postura de seguridad; el <strong>riesgo físico</strong> mide cómo podría afectar un módulo a un robot real <em>al ejecutarlo</em>. Son dimensiones distintas: <Code>ros2_bag_steal</Code> tiene severidad alta y riesgo físico N1 (solo escucha), mientras que un escaneo agresivo puede ser N3 aunque no sea un módulo de ataque. La UI muestra el nivel de cada módulo:</>}
        </p>
        <DocTable
          head={[t("Nivel", "Level"), t("Qué hace en la red", "Network activity"), t("Ejemplos", "Examples")]}
          rows={[
            [<span className="text-green-400 font-bold">N0 {t("Pasivo", "Passive")}</span>, t("Solo escucha el tráfico; no transmite al robot.", "Listen-only; sends no traffic to the robot."), "ros2_dds_sniffer, passive_traffic_audit, credential_sniff"],
            [<span className="text-blue-300 font-bold">N1 {t("Activo", "Active")}</span>, t("Se une o consulta sin modificar el estado del objetivo; puede emitir tráfico de prueba.", "Joins or queries without changing target state; may send test traffic."), "recon, param_dump, topic_listen, bag_steal"],
            [<span className="text-orange-400 font-bold">N2 {t("Interacción sensible", "Sensitive interaction")}</span>, t("Puede alterar registros o crear participantes con un nombre elegido; no se presupone que sustituya a otro nodo.", "May alter registrations or create participants under a chosen name; replacement of another node is not assumed."), "ros1_node_spoof, ros2_node_spoof"],
            [<span className="text-red-400 font-bold">N3 {t("Impacto físico", "Physical impact")}</span>, t("Puede mover o dañar el robot, o interrumpir su servicio.", "May move or damage the robot, or interrupt its service."), "inject, nav_attack, service_call, clock_attack, dos"],
          ]}
        />
        <Callout tone="warning" title={t("Confirmación obligatoria para N2/N3", "N2/N3 confirmation required")}>
          {language === "en" ? <>Running a level 2 or 3 module opens a confirmation dialog explaining <strong>why</strong> that specific module is hazardous (for example, "publishes to /cmd_vel → the robot moves"). This provides a deliberate pause before interacting with real hardware.</> : <>Al ejecutar un módulo de nivel 2 o 3, aparece un diálogo que explica <strong>por qué</strong> ese módulo concreto puede ser peligroso (por ejemplo, «publica en /cmd_vel → el robot se mueve»). Es una pausa consciente antes de interactuar con hardware real.</>}
        </Callout>
        <Callout tone="info" title={t("El perfil de escaneo requiere cuidado", "Use care with scan profiles")}>
          {language === "en" ? <>Network scanning defaults to an <strong>aggressive</strong> profile (<Code>nmap -sV -O -T4</Code> plus an active SPDP probe), which is known to hang fragile TCP stacks on OT and embedded devices. The Reconnaissance form also offers a <strong>Physical-safe</strong> profile that removes <Code>-sV</Code>/<Code>-O</Code>, lowers intensity to <Code>-T2</Code> and disables the SPDP probe (RTPS sniffing remains passive). Use this profile for production robots.</> : <>El escaneo de red usa por defecto un perfil <strong>agresivo</strong> (<Code>nmap -sV -O -T4</Code> y una sonda SPDP activa), que puede bloquear pilas TCP frágiles de dispositivos OT y embebidos. El formulario de Reconocimiento también ofrece un perfil <strong>Seguro para sistemas físicos</strong>, que elimina <Code>-sV</Code>/<Code>-O</Code>, reduce la intensidad a <Code>-T2</Code> y desactiva la sonda SPDP (la captura RTPS sigue siendo pasiva). Usa este perfil con robots en producción.</>}
        </Callout>
      </DocSection>

      <DocSection id="mitre" title="MITRE ATT&CK">
        <p>
          {language === "en" ? <>Each module maps findings to <strong>MITRE ATT&CK</strong> techniques from both the <strong>Enterprise</strong> matrix (T1046 Network Service Discovery, T1040 Network Sniffing, T1565 Data Manipulation, T1499 Endpoint DoS…) and the <strong>ICS</strong> matrix (T0846 Remote System Discovery, T0855 Unauthorized Command Message, T0836 Modify Parameter…), which is more relevant to cyber-physical systems such as robots. This helps a defense team place ROSario findings in a familiar framework.</> : <>Cada módulo relaciona sus hallazgos con técnicas de <strong>MITRE ATT&CK</strong>, tanto de la matriz <strong>Enterprise</strong> (T1046 Network Service Discovery, T1040 Network Sniffing, T1565 Data Manipulation, T1499 Endpoint DoS…) como de <strong>ICS</strong> (T0846 Remote System Discovery, T0855 Unauthorized Command Message, T0836 Modify Parameter…), más relevante para sistemas ciberfísicos como los robots. Así, los equipos de defensa pueden situar los findings de ROSario en un marco conocido.</>}
        </p>
      </DocSection>
    </div>
  );
}
