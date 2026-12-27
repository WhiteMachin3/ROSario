import CopyButton from "./CopyButton";

export default function CodeBlock({
  code, title, maxHeight = "16rem", className = "",
}: { code: string; title?: string; maxHeight?: string; className?: string }) {
  return (
    <div className={`rounded-lg border border-surface-700 bg-surface-900 overflow-hidden ${className}`}>
      {title && (
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-surface-700">
          <span className="text-[10px] uppercase tracking-wider text-gray-500">{title}</span>
          <CopyButton value={code} size={12} />
        </div>
      )}
      <pre
        className="m-0 p-3 font-mono text-[12px] leading-relaxed text-gray-300 overflow-auto"
        style={{ maxHeight }}
      >
        {code}
      </pre>
    </div>
  );
}
