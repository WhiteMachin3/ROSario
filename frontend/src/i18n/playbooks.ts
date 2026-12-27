import type { Language } from "./catalog";

const BUILTIN_PLAYBOOKS: Record<string, { en: { name: string; description: string }; es: { name: string; description: string } }> = {
  quick_recon: {
    en: { name: "Quick reconnaissance (ROS 2)", description: "Discover and enumerate the robot without changing its state: graph, parameters, SROS2 posture and misconfigurations." },
    es: { name: "Reconocimiento rápido (ROS 2)", description: "Descubre y enumera sin alterar el estado del robot: grafo, parámetros, postura de SROS2 y errores de configuración." },
  },
  nav2_attack: {
    en: { name: "Nav2 assessment (ROS 2)", description: "Focuses on the navigation stack: reconnaissance, navigation-goal assessment and Nav2 lifecycle-node shutdown." },
    es: { name: "Secuencia de ataque a Nav2 (ROS 2)", description: "Se centra en la pila de navegación: reconocimiento, ataque mediante objetivos de navegación y apagado de nodos lifecycle de Nav2." },
  },
  ros1_full_pentest: {
    en: { name: "Full ROS 1 penetration test", description: "Full ROS 1 sequence: rosmaster reconnaissance, parameter dump, misconfiguration checks and motion injection if the graph is exploitable." },
    es: { name: "Pentest completo de ROS 1", description: "Secuencia completa de ROS 1: reconocimiento del rosmaster, volcado de parámetros, revisión de errores de configuración e inyección de movimiento si el grafo es explotable." },
  },
  ros2_full_pentest: {
    en: { name: "Full ROS 2 penetration test", description: "Full sequence: reconnaissance, enumeration, security-posture checks and motion injection if reconnaissance finds an exploitable graph." },
    es: { name: "Pentest completo de ROS 2", description: "Secuencia completa: reconocimiento, enumeración, revisión de la postura de seguridad e inyección de movimiento si el reconocimiento encuentra un grafo explotable." },
  },
};

export function localizedPlaybookName(id: string, fallback: string, language: Language): string {
  return BUILTIN_PLAYBOOKS[id]?.[language].name ?? fallback;
}

export function localizedPlaybookDescription(id: string, fallback: string, language: Language): string {
  return BUILTIN_PLAYBOOKS[id]?.[language].description ?? fallback;
}
