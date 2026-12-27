import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { localizedModule } from "../../i18n/modules";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, CornerDownLeft, Crosshair } from "lucide-react";
import { navigation } from "./navigation";
import { useStore } from "../../store";
import { MODULE_CATALOG } from "../audit/ModuleSelector";

interface Command {
  id: string;
  label: string;
  hint?: string;
  group: "navigation" | "module";
  icon: React.ReactNode;
  run: () => void;
  keywords?: string;
}

const RISK_DOT: Record<string, string> = {
  critical: "bg-red-500", high: "bg-orange-500", medium: "bg-yellow-500", low: "bg-blue-500",
};

export default function CommandPalette({ onClose }: { onClose: () => void }) {
  const { text, language } = useLanguage();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const setPendingModule = useStore((s) => s.setPendingModule);
  const pushToast = useStore((s) => s.pushToast);

  const commands: Command[] = useMemo(() => {
    const nav: Command[] = navigation.map(({ to, label, icon: Icon }) => ({
      id: `nav:${to}`,
      label: text[label],
      group: "navigation",
      icon: <Icon size={14} />,
      run: () => navigate(to),
    }));
    const mods: Command[] = MODULE_CATALOG.map((m) => {
      const localized = localizedModule(m, language);
      return {
        id: `mod:${m.name}`,
        label: m.name,
        hint: localized.label,
        group: "module",
        keywords: `${localized.label} ${localized.description} ros${m.ros} ${m.phase} ${m.risk}`,
        icon: <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${RISK_DOT[m.risk] ?? "bg-gray-500"}`} />,
        run: () => {
          setPendingModule(m.name);
          navigate("/audit");
          pushToast({ message: interpolate(text.selectTargetForModule, { module: m.name }), tone: "info" });
        },
      };
    });
    return [...nav, ...mods];
  }, [navigate, setPendingModule, pushToast, text, language]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) =>
      c.label.toLowerCase().includes(q) ||
      c.hint?.toLowerCase().includes(q) ||
      c.keywords?.toLowerCase().includes(q)
    );
  }, [commands, query]);

  useEffect(() => {
    const trigger = document.activeElement;
    inputRef.current?.focus();
    return () => { if (trigger instanceof HTMLElement) trigger.focus(); };
  }, []);

  // Clamp the active index when filtering.
  useEffect(() => { setActive(0); }, [query]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") { onClose(); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, filtered.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const cmd = filtered[active];
      if (cmd) { cmd.run(); onClose(); }
    }
  }

  // Auto-scroll to the active item.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active]);

  // Build groups while preserving order
  let runningIdx = 0;
  const groups: { name: string; items: { cmd: Command; idx: number }[] }[] = [];
  for (const cmd of filtered) {
    let g = groups.find((x) => x.name === cmd.group);
    if (!g) { g = { name: cmd.group, items: [] }; groups.push(g); }
    g.items.push({ cmd, idx: runningIdx++ });
  }

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center pt-[15vh] px-4 bg-black/60 backdrop-blur-sm"
      onClick={() => onClose()}
      role="dialog"
      aria-modal="true"
      aria-label={text.commandPalette}
    >
      <div
        className="w-full max-w-xl bg-surface-800 border border-surface-600 rounded-lg shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-3 border-b border-surface-700">
          <Search size={15} className="text-gray-500 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={text.commandPlaceholder}
            className="flex-1 bg-transparent py-3 text-sm text-gray-200 focus:outline-none placeholder:text-gray-600"
            aria-label={text.searchCommand}
          />
          <kbd className="text-[10px] text-gray-500 border border-surface-600 rounded px-1.5 py-0.5">esc</kbd>
        </div>

        <div ref={listRef} className="max-h-[55vh] overflow-y-auto py-1">
          {filtered.length === 0 && (
            <p className="px-4 py-6 text-center text-xs text-gray-500">{text.noCommandMatches}</p>
          )}
          {groups.map((g) => (
            <div key={g.name}>
        <p className="px-3 pt-2 pb-1 text-[10px] uppercase tracking-wider text-gray-600">{g.name === "navigation" ? text.paletteNavigation : text.paletteModuleGroup}</p>
              {g.items.map(({ cmd, idx }) => (
                <button
                  key={cmd.id}
                  data-idx={idx}
                  onMouseEnter={() => setActive(idx)}
                  onClick={() => { cmd.run(); onClose(); }}
                  className={`w-full text-left flex items-center gap-2.5 px-3 py-2 text-sm transition-colors ${
                    idx === active ? "bg-surface-700 text-gray-100" : "text-gray-300 hover:bg-surface-700/50"
                  }`}
                >
                  <span className="text-gray-500 shrink-0 flex items-center">{cmd.icon}</span>
                <span className={cmd.group === "module" ? "font-mono text-brand-300" : ""}>{cmd.label}</span>
                  {cmd.hint && <span className="text-xs text-gray-500 truncate">· {cmd.hint}</span>}
                  {idx === active && <CornerDownLeft size={12} className="ml-auto text-gray-500 shrink-0" />}
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className="px-3 py-1.5 border-t border-surface-700 flex items-center gap-3 text-[10px] text-gray-600">
          <span className="flex items-center gap-1"><Crosshair size={10} /> {text.paletteShortcutHelp}</span>
          <span className="ml-auto">{text.paletteArrowHelp}</span>
        </div>
      </div>
    </div>
  );
}
