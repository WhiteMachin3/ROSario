// Catalog of MITRE ATT&CK technique names used by the modules.
// Mirror of workers/shared/rosario_contracts/mitre.py (Enterprise Txxxx + ICS T0xxx).
// When adding a technique in the backend, add its readable name here.

export const MITRE_TECHNIQUE_NAMES: Record<string, string> = {
  // Enterprise
  T1046: "Network Service Discovery",
  T1082: "System Information Discovery",
  T1552: "Unsecured Credentials",
  T1040: "Network Sniffing",
  T1005: "Data from Local System",
  T1106: "Native API",
  T1557: "Adversary-in-the-Middle",
  T1489: "Service Stop",
  T1499: "Endpoint Denial of Service",
  "T1499.001": "Endpoint DoS: OS Exhaustion Flood",
  "T1565.001": "Data Manipulation: Stored Data",
  "T1565.002": "Data Manipulation: Transmitted Data",
  T1590: "Gather Victim Network Information",
  T1592: "Gather Victim Host Information",
  "T1592.002": "Gather Victim Host Info: Software",
  T1133: "External Remote Services",
  T1190: "Exploit Public-Facing Application",
  // ICS
  T0886: "Remote Services (ICS)",
  T0846: "Remote System Discovery (ICS)",
  T0842: "Network Sniffing (ICS)",
  T0811: "Data from Information Repositories (ICS)",
  T0855: "Unauthorized Command Message (ICS)",
  T0836: "Modify Parameter (ICS)",
  T0832: "Manipulation of View (ICS)",
  T0831: "Manipulation of Control (ICS)",
  T0830: "Adversary-in-the-Middle (ICS)",
  T0856: "Spoof Reporting Message (ICS)",
  T0814: "Denial of Service (ICS)",
  T0813: "Denial of Control (ICS)",
};

/** Readable technique name, or the ID itself if unknown. */
export function mitreName(id: string): string {
  return MITRE_TECHNIQUE_NAMES[id] ?? id;
}

/** Canonical URL on attack.mitre.org (sub-technique Txxxx.yyy → Txxxx/yyy/). */
export function mitreUrl(id: string): string {
  return `https://attack.mitre.org/techniques/${id.replace(".", "/")}/`;
}

/** True if the technique belongs to the ICS matrix (T0xxx). */
export function isIcsTechnique(id: string): boolean {
  return /^T0\d/.test(id);
}

// --- CVSS helpers ---

/** Qualitative category for a CVSS 3.1 base score. */
export function cvssSeverity(
  score: number
): "none" | "low" | "medium" | "high" | "critical" {
  if (score <= 0) return "none";
  if (score < 4) return "low";
  if (score < 7) return "medium";
  if (score < 9) return "high";
  return "critical";
}

/** Tailwind classes (bg+text) for a CVSS score badge. */
export function cvssBadgeClass(score: number): string {
  const sev = cvssSeverity(score);
  return {
    none: "bg-surface-700 text-gray-300",
    low: "bg-sky-900/60 text-sky-300",
    medium: "bg-yellow-900/60 text-yellow-300",
    high: "bg-orange-900/60 text-orange-300",
    critical: "bg-red-900/70 text-red-300",
  }[sev];
}
