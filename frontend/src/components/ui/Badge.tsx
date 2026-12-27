import { useLanguage } from "../../i18n";
import type { ReactNode } from "react";
import { SEVERITY_BG, type Severity } from "./severity";

type Tone = "neutral" | "brand" | "success" | "warning" | "danger";

interface BadgeProps {
  children: ReactNode;
  tone?: Tone;
  className?: string;
}

const TONES: Record<Tone, string> = {
  neutral: "bg-surface-700 text-gray-300",
  brand:   "bg-brand-900/60 text-brand-300",
  success: "bg-green-900 text-green-300",
  warning: "bg-yellow-900 text-yellow-300",
  danger:  "bg-red-900 text-red-300",
};

export function Badge({ children, tone = "neutral", className = "" }: BadgeProps) {
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${TONES[tone]} ${className}`}>
      {children}
    </span>
  );
}

interface SeverityBadgeProps {
  severity: Severity;
  className?: string;
}

export function SeverityBadge({ severity, className = "" }: SeverityBadgeProps) {
  const { text } = useLanguage();
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded font-bold ${SEVERITY_BG[severity]} ${className}`}>
      {(text[severity] ?? severity).toUpperCase()}
    </span>
  );
}
