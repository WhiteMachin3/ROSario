import { useLanguage } from "../../i18n";

interface SkeletonProps {
  className?: string;
}

export function Skeleton({ className = "" }: SkeletonProps) {
  return (
    <div
      className={`rounded animate-shimmer bg-[length:200%_100%] bg-gradient-to-r from-surface-700/60 via-surface-600 to-surface-700/60 ${className}`}
      aria-hidden="true"
    />
  );
}

export function SkeletonList({ rows = 5, className = "" }: { rows?: number; className?: string }) {
  const { text } = useLanguage();
  return (
    <div className={`space-y-1.5 ${className}`} role="status" aria-label={text.loading}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="border border-surface-600 rounded p-2.5 space-y-2">
          <div className="flex items-center gap-2">
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-2.5 w-full" />
          <Skeleton className="h-2 w-2/3" />
        </div>
      ))}
    </div>
  );
}
