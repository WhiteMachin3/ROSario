import { useLanguage } from "../../i18n";
import { Callout, Code, DocSection, DocSubsection, DocTable, Kbd, Step, Steps } from "../../components/docs/DocPrimitives";
import { MODULE_CATALOG } from "../../components/audit/ModuleSelector";

/**
 * Documentation — Getting started and workflow guide.
 * What ROSario is, how it is organized, and the campaign → scan → audit → report cycle.
 */
export default function GettingStarted() {
  const { text, language } = useLanguage();
  const t = (es: string, en: string) => language === "en" ? en : es;
  return (
    <div className="space-y-10">
      <DocSection id="que-es" title={text.docsOverview}>
        <p>
          {text.docsOverviewDetail}
        </p>
        <p>
          {text.docsNetworkTrust}
        </p>
        <Callout tone="warning" title={text.authorizedUse}>
          {text.docsAuthorizationDetail}
        </Callout>
      </DocSection>

      <DocSection id="arquitectura" title={t("Cómo está montado", "How ROSario is deployed")}>
        <p>
          {t("ROSario se ejecuta como un conjunto de contenedores. No necesitas conocer los detalles para usarlo, pero ayuda saber qué hace cada componente:", "ROSario runs as a stack of containers. You do not need to know these details to use it, but it helps to understand each component:")}
        </p>
        <DocTable
          head={[t("Componente", "Component"), t("Rol", "Role")]}
          rows={[
            [<><strong>Frontend</strong></>, t("Esta interfaz web (React), desde la que se inician las operaciones.", "The React web interface used to start operations.")],
            [<><strong>Backend</strong> (API)</>, t("FastAPI coordina campañas, escaneos, auditorías e informes y guarda el estado en SQLite.", "FastAPI coordinates campaigns, scans, audits and reports, and stores state in SQLite.")],
            [<><strong>Workers</strong> ROS 1 / ROS 2</>, t("Ejecutan los módulos de auditoría en la red del host para comunicarse mediante XML-RPC, TCPROS y DDS/RTPS.", "Run assessment modules on the host network to communicate over XML-RPC, TCPROS and DDS/RTPS.")],
            [<><strong>Redis</strong></>, t("Cola de tareas Celery entre backend y workers, y bus de logs en vivo.", "Celery task queue between backend and workers, and live log bus.")],
          ]}
        />
        <Callout tone="info">
          {t("Los módulos no se ejecutan en el navegador ni en el backend: se envían a un worker, que interactúa con la red del robot. Por eso los resultados llegan en streaming (logs y progreso en vivo).", "Modules do not run in your browser or the backend. They are dispatched to a worker that interacts with the robot network, so results arrive as a live stream of logs and progress.")}
        </Callout>
      </DocSection>

      <DocSection id="flujo" title={t("El flujo de trabajo", "Workflow")}>
        <p>{t("Una auditoría típica tiene cuatro pasos. Todo se organiza en torno a una ", "A typical assessment has four steps, organized around a ")}<strong>{text.campaigns.toLowerCase()}</strong>:</p>
        <Steps>
          <Step n={1} title={t("Elige o crea una campaña", "Choose or create a campaign")}>
            {language === "en" ? <>A campaign groups the targets, scans, audits and reports for an assessment. Its CIDR <em>scope</em> is informational; <code>ROSARIO_ALLOWED_NETWORKS</code> restricts permitted destinations. Choose a campaign when you open the app.</> : <>Una campaña agrupa los targets, escaneos, auditorías e informes de una evaluación. Su <em>scope</em> CIDR es informativo; <code>ROSARIO_ALLOWED_NETWORKS</code> restringe los destinos permitidos. Elige una campaña al abrir la aplicación.</>}
          </Step>
          <Step n={2} title={t("Reconocimiento (Scan)", "Reconnaissance (Scan)")}>
            {language === "en" ? <>From <strong>Reconnaissance</strong>, scan the network to discover hosts, ports and, especially, ROS. Hosts where ROS is detected become <strong>targets</strong>. Choose a profile: <strong>Full</strong> (aggressive, for a lab) or <strong>Physical-safe</strong> (avoids probes that could hang a real robot).</> : <>Desde <strong>Reconocimiento</strong>, escanea la red para descubrir hosts, puertos y, sobre todo, ROS. Los hosts donde se detecta ROS pasan a ser <strong>targets</strong>. Elige un perfil: <strong>Completo</strong> (agresivo, para laboratorio) o <strong>Seguro para sistemas físicos</strong> (evita sondas que podrían bloquear un robot real).</>}
          </Step>
          <Step n={3} title={t("Auditoría de módulos", "Module audit")}>
            {language === "en" ? <>In <strong>Audits</strong>, choose a target and a <strong>module</strong>. Each run is an <strong>audit session</strong> with its logs, progress and artifacts (PCAPs, rosbags). You can follow it in real time.</> : <>En <strong>Auditorías</strong>, elige un target y un <strong>módulo</strong>. Cada ejecución crea una <strong>sesión de auditoría</strong> con logs, progreso y artefactos (PCAP, rosbags). Puedes seguirla en tiempo real.</>}
          </Step>
          <Step n={4} title={text.reports}>
            {language === "en" ? <>Each module produces <strong>findings</strong> with severity. The target accumulates a <strong>security score</strong>, and Reports shows deduplicated campaign findings with their MITRE techniques and remediation guidance.</> : <>Cada módulo genera <strong>findings</strong> con severidad. El target acumula un <strong>security score</strong>; Informes muestra los hallazgos deduplicados de la campaña con sus técnicas MITRE y recomendaciones de mitigación.</>}
          </Step>
        </Steps>
        <Callout tone="tip" title={t("Atajo: Escaneo rápido", "Shortcut: Quick scan")}>
          {language === "en" ? <>The target list and each target profile include a <strong>Quick scan</strong> button. It runs the essential reconnaissance modules in parallel for that target's ROS version, without asking for parameters. It is the fastest way to move from a discovered host to an initial assessment.</> : <>La lista de targets y cada perfil incluyen el botón <strong>Escaneo rápido</strong>. Ejecuta en paralelo el reconocimiento esencial según la versión de ROS del target, sin pedir parámetros. Es la forma más rápida de pasar de un host detectado a una primera evaluación.</>}
        </Callout>
      </DocSection>

      <DocSection id="conceptos" title={text.docsConcepts}>
        <DocTable
          head={[text.docsTerm, text.docsDefinition]}
          rows={[
            [<><strong>{text.campaigns}</strong></>, t("Evaluación de alto nivel que agrupa targets, escaneos, auditorías e informes. El scope CIDR es informativo; ROSARIO_ALLOWED_NETWORKS establece la allowlist efectiva.", "A high-level assessment grouping targets, scans, audits and reports. The CIDR scope is informational; ROSARIO_ALLOWED_NETWORKS defines the effective allowlist.")],
            [<><strong>Target</strong></>, t("Host descubierto con o sin ROS. Acumula puertos, datos del sistema operativo, grafo ROS, findings y un security score.", "A discovered host with or without ROS. It accumulates ports, OS details, ROS graph data, findings and a security score.")],
            [<><strong>{text.attackModule}</strong></>, t(`Técnica ofensiva concreta (hay ${MODULE_CATALOG.length} en el catálogo), con una fase (recon/exploit/post) y parámetros.`, `A specific offensive technique (${MODULE_CATALOG.length} in the catalog), with a phase (recon/exploit/post) and parameters.`)],
            [<><strong>{t("Sesión de auditoría", "Audit session")}</strong></>, t("Ejecución de un módulo contra un target, con logs, progreso y artefactos.", "A module run against a target, with logs, progress and artifacts.")],
            [<><strong>Finding</strong></>, t("Hallazgo con severidad (critical→info), evidencia, confianza, técnica MITRE y remediación.", "A finding with severity (critical→info), evidence, confidence, a MITRE technique and remediation guidance.")],
            [<><strong>Payload</strong></>, t("Plantilla de mensaje reutilizable para módulos de inyección (por ejemplo, un Twist de prueba).", "Reusable message template for injection modules (for example, a test Twist message).")],
            [<><strong>Security score</strong></>, t("Puntuación del target de 0 a 100: 100 − 30·crit − 15·high − 5·med − 1·low. Si no aparece, aún no se ha evaluado.", "Target score from 0 to 100: 100 − 30·crit − 15·high − 5·med − 1·low. If absent, the target has not been assessed yet.")],
            [<><strong>{t("Riesgo físico", "Physical risk")}</strong></>, t("Nivel N0–N3 del posible efecto de ejecutar un módulo contra un robot real (pasivo → posible daño). Es distinto de la severidad; N2/N3 requieren confirmación.", "N0–N3 estimate of a module's potential effect on a real robot (passive → possible damage). It is separate from severity; N2/N3 require confirmation.")],
          ]}
        />
      </DocSection>

      <DocSection id="ui" title={t("Moverte por la interfaz", "Navigating the interface")}>
        <DocSubsection title={t("Las páginas", "Pages")}>
          <DocTable
          head={[text.docsPage, t("Para qué", "Purpose")]}
            rows={[
              [text.dashboard, t("Postura de la campaña: vulnerabilidades agregadas, operaciones en curso, estado de recursos y actividad reciente.", "Campaign posture: aggregated vulnerabilities, running operations, resource health and recent activity.")],
              [text.scan, t("Lanza y revisa escaneos de red.", "Start and review network scans.")],
              [text.targets, t("Inventario de hosts, ordenado por riesgo o mostrado como topología de red; abre cada perfil de target.", "Host inventory, sorted by risk or shown as a network topology; open each target profile.")],
              [text.audits, t("Elige un target y un módulo; ejecuta auditorías con logs en vivo.", "Choose a target and module, then run audits with live logs.")],
              [text.rosGraph, t("Muestra el grafo ROS de un target (nodos y tópicos).", "Displays a target's ROS graph (nodes and topics).")],
              [text.topicInspector, t("Escucha varios tópicos en tiempo real.", "Streams multiple topics in real time.")],
              [text.reports, text.docsReportsHelp],
              [text.findings, t("Lista de findings agregados, filtrable por severidad, técnica o target.", "Aggregated findings, filterable by severity, technique or target.")],
              [text.triage, text.docsTriageHelp],
              [text.playbooks, t("Automatiza secuencias de módulos con condiciones y variables del grafo descubierto.", "Automates module sequences using conditions and variables from the discovered graph.")],
              [text.bags, t("Artefactos de captura (.bag/.db3) generados por los módulos de exfiltración.", "Capture artifacts (.bag/.db3) generated by exfiltration modules.")],
              [text.payloads, t("Biblioteca de payloads de inyección.", "Injection payload library.")],
              [text.campaigns, text.docsCampaignHelp],
              [text.admin, text.docsAdminHelp],
            ]}
          />
        </DocSubsection>
        <DocSubsection title={t("Atajos de teclado", "Keyboard shortcuts")}>
          <p>
            {language === "en" ? <>Press <Kbd>⌘</Kbd>+<Kbd>K</Kbd> (or <Kbd>Ctrl</Kbd>+<Kbd>K</Kbd>) to open the <strong>command palette</strong>. Navigate to any page or run a module by typing its name. In the app, press <Code>g</Code> followed by a key to jump between sections (<Code>g d</Code> dashboard, <Code>g a</Code> audits, <Code>g r</Code> reports…).</> : <>Pulsa <Kbd>⌘</Kbd>+<Kbd>K</Kbd> (o <Kbd>Ctrl</Kbd>+<Kbd>K</Kbd>) para abrir la <strong>paleta de comandos</strong>. Navega a cualquier página o inicia un módulo escribiendo su nombre. Dentro de la aplicación, pulsa <Code>g</Code> y luego una tecla para saltar entre secciones (<Code>g d</Code> panel, <Code>g a</Code> auditorías, <Code>g r</Code> informes…).</>}
          </p>
        </DocSubsection>
      </DocSection>
    </div>
  );
}
