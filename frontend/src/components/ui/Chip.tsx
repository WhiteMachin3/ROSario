import type { ReactNode } from "react";
import { useLanguage } from "../../i18n";
import { X } from "lucide-react";

/**
 * Design-system chip: a toggle filter (`active`/`onClick`) or a dismissible tag
 * (`onRemove`). Used for severity filters and graph entities.
 */
export default function Chip({
  children, active = false, onClick, onRemove, mono = false, disabled = false, className = "",
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
  /** Monospaced text (ROS entities, types, etc.). */
  mono?: boolean;
  /** Dim and disable interaction (e.g. a filter with 0 results). */
  disabled?: boolean;
  className?: string;
}) {
  const {text} = useLanguage();
  const interactive = !!onClick && !disabled;
  return (
    <span
      onClick={interactive ? onClick : undefined}
      role={interactive ? "button" : undefined}
      aria-pressed={interactive ? active : undefined}
      onKeyDown={interactive ? e => {
        if (e.target===e.currentTarget && (e.key==="Enter" || e.key===" ")) { e.preventDefault(); onClick?.(); }
      } : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-disabled={disabled || undefined}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
        mono ? "font-mono" : ""
      } ${
        active
          ? "border-brand-700 bg-brand-900/30 text-brand-300"
          : "border-surface-600 text-gray-400"
      } ${interactive ? "cursor-pointer hover:border-brand-700" : ""} ${
        disabled ? "opacity-30 cursor-not-allowed" : ""
      } ${className}`}
    >
      {children}
      {onRemove && !disabled && (
        <button type="button" aria-label={text.removeTag} className="text-gray-500 hover:text-gray-200"
          onClick={(e) => { e.stopPropagation(); onRemove(); }}
        ><X size={12}/></button>
      )}
    </span>
  );
}
