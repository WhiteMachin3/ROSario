import { useLanguage } from "../../i18n";
import { Callout, Code, CodeBlock, DocSection, DocSubsection, DocTable } from "../../components/docs/DocPrimitives";

/**
 * Documentation — Internal architecture and API reference.
 * Which parts make up ROSario, what each uses, and the backend HTTP surface.
 */
export default function Architecture() {
  const { text, language } = useLanguage();
  const t = (es: string, en: string) => language === "en" ? en : es;
  return (
    <div className="space-y-10">
      <DocSection id="vision" title={t("Arquitectura en una imagen", "Architecture at a glance")}>
        <p>
          {t("ROSario consta de cuatro componentes y workers que interactúan con la red del robot. El frontend nunca habla con ROS directamente: todo pasa por el backend, que distribuye el trabajo pesado a los workers mediante una cola. Los resultados llegan en tiempo real por WebSocket.", "ROSario has four components plus workers that interact with the robot network. The frontend never communicates with ROS directly: requests pass through the backend, which dispatches intensive work to workers through a queue. Results stream back over WebSocket.")}
        </p>
        <CodeBlock>{(language === "en" ? `  Browser
     │  HTTP (REST) + WebSocket
     ▼
  ┌─────────────┐   tasks (Celery)    ┌──────────────┐
  │  Backend    │ ───────────────────▶│  Redis       │
  │  FastAPI    │◀─────────────────── │  queue + bus│
  │  SQLite     │   logs / progress   └──────┬───────┘
  └─────────────┘                            │ consume
                                    ┌─────────▼─────────┐
                                    │ worker-ros1 / ros2│  network_mode: host
                                    │ rospy · rclpy ·   │ ───▶ robot network
                                    │ scapy · DDS/RTPS  │      (XML-RPC, TCPROS, DDS)
                                    └───────────────────┘` : `  Navegador
     │  HTTP (REST) + WebSocket
     ▼
  ┌─────────────┐   tareas (Celery)   ┌──────────────┐
  │  Backend    │ ───────────────────▶│  Redis       │
  │  FastAPI    │◀─────────────────── │  cola + bus  │
  │  SQLite     │   logs / progreso   └──────┬───────┘
  └─────────────┘                            │ consume
                                    ┌─────────▼─────────┐
                                    │ worker-ros1 / ros2│  network_mode: host
                                    │ rospy · rclpy ·   │ ───▶ red del robot
                                    │ scapy · DDS/RTPS  │      (XML-RPC, TCPROS, DDS)
                                    └───────────────────┘`)}</CodeBlock>
        <Callout tone="info" title={t("Por qué los workers usan la red del host", "Why workers use host networking")}>
          {language === "en" ? <>A worker must speak the robot's LAN protocols to assess a robot: XML-RPC and TCPROS for ROS 1, and DDS/RTPS multicast or unicast for ROS 2. Workers therefore use <Code>network_mode: host</Code> with <Code>NET_RAW</Code>/<Code>NET_ADMIN</Code> capabilities for packet capture and raw sockets. The backend and frontend stay on the internal bridge. The backend binds to <Code>127.0.0.1:8000</Code>; the frontend is the entry point and exposes TLS on <Code>0.0.0.0:8443</Code> by default, with HTTP redirected from <Code>0.0.0.0:8080</Code>. Configure this with <Code>FRONTEND_BIND</Code> and the frontend ports.</> : <>Para evaluar un robot, un worker debe comunicarse mediante los protocolos de su LAN: XML-RPC y TCPROS para ROS 1, y multicast o unicast DDS/RTPS para ROS 2. Por eso los workers usan <Code>network_mode: host</Code> y las capacidades <Code>NET_RAW</Code>/<Code>NET_ADMIN</Code> para capturar paquetes y abrir sockets raw. El backend y el frontend permanecen en el bridge interno. El backend escucha en <Code>127.0.0.1:8000</Code>; el frontend es el punto de entrada y expone TLS en <Code>0.0.0.0:8443</Code> de forma predeterminada, con redirección HTTP desde <Code>0.0.0.0:8080</Code>. Configúralo con <Code>FRONTEND_BIND</Code> y los puertos del frontend.</>}
        </Callout>
      </DocSection>

      <DocSection id="componentes" title={t("Los componentes y qué usan", "Components and technologies")}>
        <DocSubsection title={t("Backend — la API y el orquestador", "Backend — API and orchestration")}>
          <p>
            {language === "en" ? <>A <strong>FastAPI</strong> service running on <strong>Uvicorn</strong>. It defines campaigns, scans, audits, targets and reports; stores their state; and dispatches tasks to workers. It queues modules rather than running them.</> : <>Un servicio <strong>FastAPI</strong> sobre <strong>Uvicorn</strong>. Define campañas, escaneos, auditorías, targets e informes; conserva su estado y distribuye tareas a los workers. Los módulos se encolan, no se ejecutan en el backend.</>}
          </p>
          <DocTable
            head={[text.docsComponent, text.docsTechnology, text.docsPurpose]}
            rows={[
              [t("API web", "Web API"), "FastAPI 0.111 + Uvicorn", t("Endpoints REST + WebSocket, validación y OpenAPI.", "REST and WebSocket endpoints, validation and OpenAPI.")],
              [t("ORM / datos", "ORM / data"), "SQLAlchemy 2.0 + SQLite", t("Persistencia de campañas, targets, sesiones e informes.", "Campaign, target, session and report persistence.")],
              [t("Esquemas", "Schemas"), "Pydantic 2", t("Validación de entrada/salida y configuración.", "Input/output validation and settings.")],
              [t("Cola", "Queue"), "Celery 5.3 (Redis broker)", t("Encola módulos para los workers (ros1/ros2).", "Queues modules for workers (ros1/ros2).")],
              ["Scoring", "CVSS + MITRE mapping", t("CVSS por finding y técnica ATT&CK.", "CVSS scores for findings and ATT&CK techniques.")],
            ]}
          />
        </DocSubsection>

        <DocSubsection title={t("Workers — interacción con el robot", "Workers — robot interaction")}>
          <p>
            {language === "en" ? <>Separate images (<strong>Noetic</strong> for ROS 1, <strong>Humble</strong> for ROS 2) provide each stack's runtime. They consume tasks from Redis and run the requested module.</> : <>Hay imágenes separadas (<strong>Noetic</strong> para ROS 1 y <strong>Humble</strong> para ROS 2) porque cada stack incluye su propio runtime. Consumen tareas de Redis y ejecutan el módulo solicitado.</>}
          </p>
          <DocTable
            head={[text.docsComponent, text.docsTechnology, text.docsPurpose]}
            rows={[
              [t("Cliente ROS 1", "ROS 1 client"), "rospy + XML-RPC", t("Comunicación con el rosmaster y los nodos.", "Communicates with the rosmaster and nodes.")],
              [t("Cliente ROS 2", "ROS 2 client"), "rclpy + DDS/RTPS", t("Discovery y pub/sub sobre el dominio DDS.", "Discovery and pub/sub over the DDS domain.")],
              [t("Captura de red", "Network capture"), "Scapy 2.7", t("Captura pasiva, parser RTPS/TCPROS y sockets raw.", "Passive capture, RTPS/TCPROS parsing and raw sockets.")],
              [t("Contratos compartidos", "Shared contracts"), "rosario_contracts", t("Base común de módulos: esquemas, helpers, MITRE y CVSS.", "Shared module foundation: schemas, helpers, MITRE and CVSS.")],
            ]}
          />
          <Callout tone="tip" title="rosario_contracts">
            {t("La lógica independiente de ROS (validación, heurística de secretos y creación de findings), junto con módulos compatibles con ambas versiones como clock_attack y log_exfil, vive en un paquete compartido que puede probarse sin ROS. Cada worker actúa como adaptador de su API (rospy o rclpy).", "ROS-independent logic (validation, secret heuristics and finding construction), along with cross-version modules such as clock_attack and log_exfil, lives in a shared package that can be tested without ROS. Each worker adapts its ROS API (rospy or rclpy).")}
          </Callout>
        </DocSubsection>

        <DocSubsection title={text.docsFrontend}>
          <DocTable
            head={[text.docsComponent, text.docsTechnology, text.docsPurpose]}
            rows={[
              ["UI", "React 18 + Vite + TypeScript", text.docsSpa],
              [text.docsStyling, "Tailwind CSS", text.docsTheme],
              [text.docsServerState, "TanStack Query", text.docsCache],
              [text.docsUiState, "Zustand", text.docsZustand],
              [text.docsGraphics, "@xyflow/react · dagre · three.js", text.docsGraphDisplay],
            ]}
          />
        </DocSubsection>

        <DocSubsection title={t("Redis — cola y bus de eventos", "Redis — queue and event bus")}>
          <p>
            {language === "en" ? <>Redis serves two roles: it is the Celery <strong>broker</strong> (the module queue) and the <strong>event bus</strong> through which workers publish logs and progress. The backend forwards them to the browser over WebSocket so you can follow an audit live.</> : <>Redis cumple dos funciones: es el <strong>broker</strong> de Celery (la cola de módulos) y el <strong>bus de eventos</strong> por el que los workers publican logs y progreso. El backend los reenvía al navegador por WebSocket para mostrar el avance de la auditoría en directo.</>}
          </p>
        </DocSubsection>
      </DocSection>

      <DocSection id="flujo-datos" title={t("Cómo fluye una auditoría por dentro", "How an audit flows through the system")}>
        <ol className="list-decimal pl-5 space-y-1.5">
          <li>{language === "en" ? <>The frontend sends the target and module to <Code>POST /api/v1/audits</Code>.</> : <>El frontend envía el target y el módulo mediante <Code>POST /api/v1/audits</Code>.</>}</li>
          <li>{language === "en" ? <>The backend creates an <strong>AuditSession</strong> in SQLite and queues a Celery task on the stack's queue (<Code>ros1</Code> or <Code>ros2</Code>).</> : <>El backend crea una <strong>AuditSession</strong> en SQLite y encola una tarea Celery en la cola de la versión (<Code>ros1</Code> o <Code>ros2</Code>).</>}</li>
          <li>{language === "en" ? <>The corresponding worker takes the task, instantiates the module and runs <Code>run()</Code> against the robot.</> : <>El worker correspondiente toma la tarea, instancia el módulo y ejecuta <Code>run()</Code> contra el robot.</>}</li>
          <li>{language === "en" ? <>During execution, it publishes <strong>logs and progress</strong> through Redis; the backend forwards them over WebSocket for live updates.</> : <>Durante la ejecución publica <strong>logs y progreso</strong> en Redis; el backend los reenvía por WebSocket para mostrarlos en directo.</>}</li>
          <li>{language === "en" ? <>When it finishes, the worker returns an <strong>AuditReport</strong> with findings (severity, evidence, MITRE, CVSS). The backend stores it and updates the target's <em>security score</em>.</> : <>Al terminar, el worker devuelve un <strong>AuditReport</strong> con findings (severidad, evidencia, MITRE y CVSS). El backend lo guarda y actualiza el <em>security score</em> del target.</>}</li>
        </ol>
      </DocSection>

      <DocSection id="api" title={t("Referencia de API", "API reference")}>
        <p>
          {language === "en" ? <>The backend exposes a versioned REST API under <Code>/api/v1</Code>. The interface uses the same API, so every operation shown here can be automated. FastAPI provides interactive documentation at:</> : <>El backend expone una API REST versionada bajo <Code>/api/v1</Code>. Esta interfaz usa la misma API, por lo que todas sus operaciones se pueden automatizar. FastAPI genera documentación interactiva en:</>}
        </p>
        <DocTable
          head={[t("Recurso", "Resource"), "URL (backend :8000)"]}
          rows={[
            [t("Swagger UI (interactivo)", "Swagger UI (interactive)"), <Code>/docs</Code>],
            ["ReDoc", <Code>/redoc</Code>],
            [t("Esquema OpenAPI (JSON)", "OpenAPI schema (JSON)"), <Code>/openapi.json</Code>],
          ]}
        />
        <Callout tone="warning">
          {language === "en" ? <>Every API route except <Code>/health*</Code>, <Code>/api/v1/auth/login</Code> and <Code>/api/v1/auth/status</Code> requires a <strong>session</strong> (signed cookie). The backend binds to <Code>127.0.0.1</Code>; do not expose it directly to the network. Normal access goes through the frontend at <Code>https://localhost:8443</Code> (TLS required; port 80 redirects to 443).</> : <>Toda la API salvo <Code>/health*</Code>, <Code>/api/v1/auth/login</Code> y <Code>/api/v1/auth/status</Code> exige una <strong>sesión</strong> (cookie firmada). El backend escucha solo en <Code>127.0.0.1</Code>; no lo expongas directamente a la red. El acceso normal pasa por el frontend en <Code>https://localhost:8443</Code> (TLS obligatorio; el puerto 80 redirige al 443).</>}
        </Callout>

        <DocSubsection title={text.docsSystemHealth}>
          <DocTable
            head={[text.docsHttpMethod, text.docsRoute, text.docsPurpose]}
            rows={[
              [<Code>GET</Code>, "/health", text.docsLiveness],
              [<Code>GET</Code>, "/health/deep", text.docsDeepHealth],
              [<Code>GET</Code>, "/api/v1/system/info", text.docsHostMetrics],
            ]}
          />
        </DocSubsection>

        <DocSubsection title={text.docsAuthentication}>
          <DocTable
            head={[text.docsHttpMethod, text.docsRoute, text.docsPurpose]}
            rows={[
              [<Code>GET</Code>, "/api/v1/auth/status", text.docsAuthStatus],
              [<Code>POST</Code>, "/api/v1/auth/login", text.docsAuthLogin],
              [<Code>POST</Code>, "/api/v1/auth/logout", text.docsAuthLogout],
              [<Code>POST</Code>, "/api/v1/auth/change-password", text.docsPassword],
            ]}
          />
        </DocSubsection>

        <DocSubsection title={text.campaigns}>
          <DocTable
            head={[text.docsHttpMethod, text.docsRoute, text.docsPurpose]}
            rows={[
              [<Code>GET</Code>, "/api/v1/campaigns", text.docsCampaignsList],
              [<Code>POST</Code>, "/api/v1/campaigns", text.docsCampaignCreate],
              [<Code>GET</Code>, "/api/v1/campaigns/active", text.docsCampaignActive],
              [<Code>POST</Code>, "/api/v1/campaigns/{id}/activate", text.docsCampaignActivate],
              [<Code>PATCH/DELETE</Code>, "/api/v1/campaigns/{id}", text.docsCampaignEdit],
            ]}
          />
        </DocSubsection>

        <DocSubsection title={t("Reconocimiento y targets", "Reconnaissance and targets")}>
          <DocTable
            head={[text.docsHttpMethod, text.docsRoute, text.docsPurpose]}
            rows={[
              [<Code>GET</Code>, "/api/v1/scans/interfaces", t("Interfaces de red disponibles para escanear.", "Available network interfaces for scanning.")],
              [<Code>POST</Code>, "/api/v1/scans", t("Lanza un escaneo de red.", "Starts a network scan.")],
              [<Code>GET</Code>, "/api/v1/scans · /{id}", t("Lista o consulta un escaneo.", "Lists scans or retrieves one scan.")],
              [<Code>GET</Code>, "/api/v1/targets · /{id}", t("Inventario y detalle de hosts descubiertos.", "Discovered host inventory and details.")],
              [<Code>POST</Code>, "/api/v1/targets/{id}/recon-deep", t("Ejecuta reconocimiento profundo en un target.", "Runs deep reconnaissance on a target.")],
              [<Code>GET</Code>, "/api/v1/targets/{id}/severity_map", t("Desglose de severidad y security score.", "Severity breakdown and security score.")],
            ]}
          />
        </DocSubsection>

        <DocSubsection title={t("Auditorías (lanzar módulos)", "Audits (run modules)")}>
          <DocTable
            head={[text.docsHttpMethod, text.docsRoute, text.docsPurpose]}
            rows={[
              [<Code>GET</Code>, "/api/v1/audits/modules", t("Catálogo de módulos (manifest).", "Module catalog (manifest).")],
              [<Code>POST</Code>, "/api/v1/audits", t("Lanza un módulo contra un target.", "Runs a module against a target.")],
              [<Code>GET</Code>, "/api/v1/audits · /{id}", t("Lista sesiones o consulta una sesión.", "Lists sessions or retrieves one session.")],
              [<Code>POST</Code>, "/api/v1/audits/{id}/cancel", t("Cancela una sesión en curso.", "Cancels a running session.")],
              [<Code>GET</Code>, "/api/v1/audits/{id}/logs · /pcap · /bag", t("Descarga logs, PCAP o rosbag de una sesión.", "Downloads session logs, PCAP or rosbag files.")],
            ]}
          />
        </DocSubsection>

        <DocSubsection title={t("Informes, payloads y tópicos", "Reports, payloads and topics")}>
          <DocTable
            head={[text.docsHttpMethod, text.docsRoute, text.docsPurpose]}
            rows={[
              [<Code>GET</Code>, "/api/v1/reports", t("Lista informes de la campaña.", "Lists campaign reports.")],
              [<Code>GET</Code>, "/api/v1/reports/aggregate", t("Findings deduplicados de toda la campaña.", "Deduplicated findings across the campaign.")],
              [<Code>GET</Code>, "/api/v1/reports/export/{id}", t("Exporta un informe.", "Exports a report.")],
              [<Code>GET/POST/PATCH/DELETE</Code>, "/api/v1/payloads", t("Biblioteca de payloads de inyección.", "Injection payload library.")],
              [<Code>POST/DELETE</Code>, "/api/v1/topics/subscribe", t("Suscripción en vivo a un tópico (Inspector).", "Live topic subscription (Inspector).")],
            ]}
          />
        </DocSubsection>

        <DocSubsection title={t("Tiempo real (WebSocket)", "Real-time events (WebSocket)")}>
          <p>
            {language === "en" ? <>Session logs and progress, as well as the topic Inspector stream, arrive over <strong>WebSocket</strong> rather than REST. The frontend subscribes when a session opens and receives each log line and progress update as the worker emits it.</> : <>Los logs y el progreso de cada sesión, además del stream del Inspector de tópicos, llegan por <strong>WebSocket</strong>, no por REST. El frontend se suscribe al abrir una sesión y recibe cada línea de log y actualización de progreso a medida que el worker las emite.</>}
          </p>
        </DocSubsection>
      </DocSection>
    </div>
  );
}

