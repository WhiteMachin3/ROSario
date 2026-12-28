import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { useParams, useNavigate } from "react-router-dom";
import { BookOpen, Rocket, Target, Boxes, Network } from "lucide-react";
import GettingStarted from "./docs/GettingStarted";
import Methodology from "./docs/Methodology";
import Architecture from "./docs/Architecture";
import ModuleReference from "./docs/ModuleReference";
import { MODULE_CATALOG } from "../components/audit/ModuleSelector";

// Keep the section IDs stable for existing links.
const SECTIONS = [
  { id: "inicio", label: "docsGettingStarted", blurb: "docsGettingStartedHint", icon: Rocket, Component: GettingStarted },
  { id: "metodologia", label: "docsMethodology", blurb: "docsMethodologyHint", icon: Target, Component: Methodology },
  { id: "arquitectura", label: "docsArchitecture", blurb: "docsArchitectureHint", icon: Network, Component: Architecture },
  { id: "modulos", label: "docsModules", blurb: "docsModulesHint", icon: Boxes, Component: ModuleReference },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

export default function DocsPage() {
  const { text } = useLanguage();
  const { section } = useParams<{ section?: string }>();
  const navigate = useNavigate();
  const active = (SECTIONS.find((s) => s.id === section) ?? SECTIONS[0]);
  const Active = active.Component;

  return (
    <div className="flex flex-col md:flex-row gap-3 md:gap-6 max-w-6xl mx-auto">
      {/* Section navigation */}
      <aside className="hidden md:block w-56 shrink-0">
        <div className="sticky top-4 space-y-3">
          <div className="flex items-center gap-2 px-1 text-gray-200">
            <BookOpen size={18} className="text-brand-400" />
            <h1 className="text-base font-semibold">{text.documentation}</h1>
          </div>
          <nav className="space-y-1">
            {SECTIONS.map((s) => {
              const Icon = s.icon;
              const isActive = s.id === active.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => navigate(`/docs/${s.id}`)}
                  className={`w-full flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                    isActive ? "bg-surface-700 text-gray-100" : "text-gray-400 hover:bg-surface-800 hover:text-gray-200"
                  }`}
                >
                  <Icon size={15} className={`mt-0.5 shrink-0 ${isActive ? "text-brand-400" : ""}`} />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium leading-tight">{text[s.label]}</span>
                    <span className="block text-[11px] text-gray-500 leading-tight">{interpolate(text[s.blurb], { count: String(MODULE_CATALOG.length) })}</span>
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      </aside>

      {/* Compact navigation on mobile */}
      <div className="md:hidden w-full">
        <MobileSelector active={active.id} onChange={(id) => navigate(`/docs/${id}`)} />
      </div>

      {/* Content */}
      <article className="flex-1 min-w-0 pb-16">
        <div className="md:hidden mb-4" />
        <Active />
      </article>
    </div>
  );
}

function MobileSelector({ active, onChange }: { active: SectionId; onChange: (id: SectionId) => void }) {
  const { text } = useLanguage();
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-3 mb-2 border-b border-surface-600">
      {SECTIONS.map((s) => (
        <button
          key={s.id}
          type="button"
          onClick={() => onChange(s.id)}
          className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-medium ${
            s.id === active ? "bg-brand-700 text-white" : "bg-surface-800 text-gray-400"
          }`}
        >
          {text[s.label]}
        </button>
      ))}
    </div>
  );
}

