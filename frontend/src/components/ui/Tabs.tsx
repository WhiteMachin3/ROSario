import type { ReactNode } from "react";

export interface SegOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
}

/**
 * Segmented (pill) design-system control: the List/Topology pattern,
 * scan mode, scan profile… Centralizes repeated inline toggles.
 */
export function SegmentedControl<T extends string>({
  options, value, onChange, className = "",
}: { options: SegOption<T>[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={`inline-flex bg-surface-900 border border-surface-700 rounded-lg p-0.5 ${className}`} role="tablist">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onKeyDown={event => {
              const keys = ["ArrowLeft","ArrowRight","Home","End"];
              if (!keys.includes(event.key)) return;
              event.preventDefault();
              const count = options.length;
              const step = event.key === "ArrowLeft" ? -1 : 1;
              const index = event.key === "Home" ? 0 : event.key === "End" ? count-1
                : (options.indexOf(o)+step+count)%count;
              onChange(options[index].value);
              (event.currentTarget.parentElement?.children[index] as HTMLElement)?.focus();
            }}
            onClick={() => onChange(o.value)}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 ${
              on ? "bg-brand-600 text-white" : "text-gray-400 hover:text-gray-200"
            }`}
          >
            {o.icon}{o.label}
          </button>
        );
      })}
    </div>
  );
}
