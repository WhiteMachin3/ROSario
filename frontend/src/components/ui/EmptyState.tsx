import type { ReactNode } from "react";

interface Props {
  icon?: ReactNode;
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export default function EmptyState({ icon, title, description, action, className = "" }: Props) {
  return (
    <div className={`flex flex-col items-center text-center rounded-xl border border-dashed border-surface-500 bg-surface-800/50 px-6 py-10 ${className}`}>
      {icon && (
        <div className="w-11 h-11 rounded-xl bg-brand-900/50 flex items-center justify-center text-brand-300 mb-3">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-gray-200">{title}</h3>
      {description && <p className="mt-2 text-sm leading-relaxed text-gray-500 max-w-xs">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
