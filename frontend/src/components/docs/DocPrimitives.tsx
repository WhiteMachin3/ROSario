import type { ReactNode } from "react";
import { Info, AlertTriangle, ShieldAlert, Lightbulb } from "lucide-react";

/**
 * Presentation primitives for in-app documentation (native React rendering,
 * without a Markdown library). They maintain the app’s Tailwind style and
 * give documentation pages a consistent visual language: anchored sections,
 * callouts, tables, keyboard shortcuts, and code blocks.
 */

/** Section title with a navigable anchor (#id) for the side index. */
export function DocSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 space-y-3">
      <h2 className="group flex items-center gap-2 text-lg font-semibold text-gray-100 border-b border-surface-600 pb-2">
        <a href={`#${id}`} className="text-brand-500/0 group-hover:text-brand-500/70 transition-colors -ml-5 pr-1" aria-hidden>
          #
        </a>
        {title}
      </h2>
      <div className="space-y-3 text-sm leading-relaxed text-gray-300">{children}</div>
    </section>
  );
}

/** Subtitle within a section. */
export function DocSubsection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-2 pt-1">
      <h3 className="text-sm font-semibold text-gray-200">{title}</h3>
      <div className="space-y-2 text-sm leading-relaxed text-gray-300">{children}</div>
    </div>
  );
}

type Tone = "info" | "warning" | "danger" | "tip";

const TONE: Record<Tone, { icon: typeof Info; ring: string; bg: string; fg: string }> = {
  info:    { icon: Info,         ring: "border-blue-900/60",   bg: "bg-blue-950/30",   fg: "text-blue-300" },
  tip:     { icon: Lightbulb,    ring: "border-emerald-900/60", bg: "bg-emerald-950/30", fg: "text-emerald-300" },
  warning: { icon: AlertTriangle, ring: "border-yellow-900/60", bg: "bg-yellow-950/30", fg: "text-yellow-300" },
  danger:  { icon: ShieldAlert,  ring: "border-red-900/60",    bg: "bg-red-950/30",    fg: "text-red-300" },
};

/** Highlighted notice (info / tip / warning / danger). */
export function Callout({ tone = "info", title, children }: { tone?: Tone; title?: string; children: ReactNode }) {
  const t = TONE[tone];
  const Icon = t.icon;
  return (
    <div className={`flex gap-3 rounded-lg border ${t.ring} ${t.bg} px-3.5 py-3`}>
      <Icon size={16} className={`${t.fg} shrink-0 mt-0.5`} />
      <div className="space-y-1 text-sm text-gray-300">
        {title && <p className={`font-semibold ${t.fg}`}>{title}</p>}
        <div className="leading-relaxed">{children}</div>
      </div>
    </div>
  );
}

/** Simple table with a header. `rows` is a matrix of cells (string or node). */
export function DocTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-surface-600">
      <table className="w-full text-xs">
        <thead className="bg-surface-800">
          <tr>
            {head.map((h, i) => (
              <th key={i} className="text-left font-semibold text-gray-300 px-3 py-2 border-b border-surface-600 whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className="odd:bg-surface-800/40">
              {r.map((c, ci) => (
                <td key={ci} className="px-3 py-2 align-top text-gray-300 border-b border-surface-700/60">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Keyboard shortcut. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex items-center rounded border border-surface-500 bg-surface-700 px-1.5 py-0.5 font-mono text-[10px] text-gray-200 shadow-sm">
      {children}
    </kbd>
  );
}

/** Inline monospaced code. */
export function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-surface-700/80 px-1.5 py-0.5 font-mono text-[12px] text-brand-300">{children}</code>;
}

/** Code block (preformatted). */
export function CodeBlock({ children }: { children: ReactNode }) {
  return (
    <pre className="overflow-x-auto rounded-lg border border-surface-600 bg-surface-900 px-3.5 py-3 font-mono text-[12px] leading-relaxed text-gray-300">
      {children}
    </pre>
  );
}

/** Styled ordered list of numbered steps. */
export function Steps({ children }: { children: ReactNode }) {
  return <ol className="space-y-2.5 list-none">{children}</ol>;
}

export function Step({ n, title, children }: { n: number; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-700 text-[11px] font-bold text-white">
        {n}
      </span>
      <div className="space-y-1 pt-0.5">
        <p className="font-medium text-gray-200">{title}</p>
        {children && <div className="text-sm text-gray-400 leading-relaxed">{children}</div>}
      </div>
    </li>
  );
}
