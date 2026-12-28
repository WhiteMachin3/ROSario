import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Loader2 } from "lucide-react";

type Variant = "primary" | "danger" | "secondary" | "ghost";
type Size = "xs" | "sm" | "md";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  /** Disable the button while the request is pending. */
  loading?: boolean;
}

const VARIANTS: Record<Variant, string> = {
  primary:   "bg-brand-400 hover:bg-brand-300 text-surface-900 font-semibold border-transparent",
  danger:    "bg-red-900 hover:bg-red-700 text-white border-transparent",
  secondary: "bg-surface-700 hover:bg-surface-600 text-gray-200 border-surface-500",
  ghost:     "bg-transparent hover:bg-surface-700 text-gray-300 border-transparent",
};

const SIZES: Record<Size, string> = {
  xs: "text-[11px] px-2 py-1 gap-1",
  sm: "text-xs px-3 py-2 gap-1.5",
  md: "text-sm px-4 py-2 gap-2",
};

const SPINNER: Record<Size, number> = { xs: 11, sm: 13, md: 15 };

export default function Button({
  variant = "primary",
  size = "sm",
  icon,
  loading = false,
  children,
  className = "",
  type = "button",
  disabled,
  ...rest
}: Props) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
      className={`
        inline-flex items-center justify-center rounded-lg border transition-colors
        focus:outline-none focus:ring-2 focus:ring-brand-500/60 focus:ring-offset-2 focus:ring-offset-surface-900
        disabled:opacity-40 disabled:cursor-not-allowed
        ${VARIANTS[variant]} ${SIZES[size]} ${className}
      `}
    >
      {loading ? <Loader2 size={SPINNER[size]} className="animate-spin" /> : icon}
      {children}
    </button>
  );
}
