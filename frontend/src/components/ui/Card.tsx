import type { ReactNode } from "react";

interface Props {
  children: ReactNode;
  className?: string;
  /** Padding interno. Default `p-4`. */
  padding?: string;
}

/** Container with standard theme chrome: bg-surface-800, border, rounded. */
export default function Card({ children, className = "", padding = "p-4" }: Props) {
  return (
    <div className={`bg-surface-800 border border-surface-600 rounded-lg ${padding} ${className}`}>
      {children}
    </div>
  );
}
