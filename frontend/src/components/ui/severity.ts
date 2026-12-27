/**
 * Centralized severity tokens: single source of truth for color/order
 * for severity, rather than redefining `severityColor` with variations in
 * each component that needs it.
 */
export type Severity = "info" | "low" | "medium" | "high" | "critical";

export const SEVERITY_ORDER: Severity[] = ["info", "low", "medium", "high", "critical"];

export const SEVERITY_RANK: Record<Severity, number> = {
  info: 0, low: 1, medium: 2, high: 3, critical: 4,
};

export const SEVERITY_BG: Record<Severity, string> = {
  critical: "bg-red-900 text-red-300",
  high:     "bg-orange-900 text-orange-300",
  medium:   "bg-yellow-900 text-yellow-300",
  low:      "bg-blue-900 text-blue-300",
  info:     "bg-surface-600 text-gray-400",
};

export const SEVERITY_BORDER: Record<Severity, string> = {
  critical: "border-red-500 shadow-red-500/50",
  high:     "border-orange-500 shadow-orange-500/40",
  medium:   "border-yellow-500 shadow-yellow-500/30",
  low:      "border-blue-500 shadow-blue-500/20",
  info:     "border-gray-500 shadow-gray-500/10",
};

export const SEVERITY_DOT: Record<Severity, string> = {
  critical: "bg-red-500",
  high:     "bg-orange-500",
  medium:   "bg-yellow-500",
  low:      "bg-blue-500",
  info:     "bg-gray-500",
};

export function maxSeverity(items: Severity[]): Severity | null {
  if (!items.length) return null;
  return items.reduce((a, b) => (SEVERITY_RANK[a] >= SEVERITY_RANK[b] ? a : b));
}
