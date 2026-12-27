import { useLanguage } from "../../i18n";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import type { Target } from "../../api/types";
import { useStore } from "../../store";
import TargetInfoPanel from "./TargetInfoPanel";

interface Props {
  targets: Target[];
}

const rosVersionBadge = (v: string | null) => {
  if (v === "1") return <span className="px-1.5 py-0.5 rounded text-xs bg-yellow-900 text-yellow-300">ROS 1</span>;
  if (v === "2") return <span className="px-1.5 py-0.5 rounded text-xs bg-blue-900 text-blue-300">ROS 2</span>;
  return <span className="px-1.5 py-0.5 rounded text-xs bg-surface-600 text-gray-400">?</span>;
};

export default function ScanResultTable({ targets }: Props) {
  const { text } = useLanguage();
  const navigate = useNavigate();
  const setSelectedTarget = useStore((s) => s.setSelectedTarget);
  const [expanded, setExpanded] = useState<string | null>(null);

  if (targets.length === 0) {
    return <p className="text-gray-500 text-sm mt-4">{text.noActiveTargets}</p>;
  }

  return (
    <div className="mt-4 space-y-1">
      {targets.map((t) => {
        const isOpen = expanded === t.id;
        const osSummary = t.os_info?.name
          ? t.os_info.name.split(" ").slice(0, 4).join(" ")
          : null;
        const svcCount = t.services_json ? Object.keys(t.services_json).length : 0;
        const webCount = t.web_info?.length ?? 0;

        return (
          <div key={t.id} className="border border-surface-600 rounded-lg overflow-hidden bg-surface-800">
            {/* Fila principal */}
            <div className="flex items-center gap-3 px-4 py-2.5 text-sm">
              {/* Expand toggle */}
              <button
                onClick={() => setExpanded(isOpen ? null : t.id)}
                className="text-gray-500 hover:text-gray-300 text-[10px] w-4 shrink-0"
              >
                {isOpen ? "▼" : "▶"}
              </button>

              {/* IP */}
              <span className="font-mono text-green-400 w-32 shrink-0">{t.ip}</span>

              {/* Hostname / OS */}
              <span className="text-gray-400 text-xs truncate flex-1 min-w-0">
                {osSummary ?? t.hostname ?? "—"}
              </span>

              {/* Badges */}
              <div className="flex items-center gap-1.5 shrink-0">
                {rosVersionBadge(t.ros_version)}
                {webCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded text-xs bg-purple-900 text-purple-300">
                    {webCount} web
                  </span>
                )}
                {svcCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded text-xs bg-surface-600 text-gray-400">
                    {svcCount} svc
                  </span>
                )}
              </div>

              {/* Ports */}
              <span className="text-gray-500 text-xs font-mono w-28 shrink-0 text-right">
                {t.open_ports.join(", ") || "—"}
              </span>

              {/* Actions */}
              <div className="flex gap-2 shrink-0">
                <button
                  onClick={() => { setSelectedTarget(t); navigate(`/target/${t.id}`); }}
                  className="text-xs text-emerald-400 hover:underline"
                  title={text.targetProfileHint}
                >
                  {text.targetProfile}
                </button>
                <button
                  onClick={() => { setSelectedTarget(t); navigate(`/graph/${t.id}`); }}
                  className="text-xs text-blue-400 hover:underline"
                >
                  {text.graphShort}
                </button>
                <button
                  onClick={() => { setSelectedTarget(t); navigate("/audit"); }}
                  className="text-xs text-brand-500 hover:underline"
                >
                  Atacar
                </button>
              </div>
            </div>

            {/* Expanded panel */}
            {isOpen && (
              <div className="border-t border-surface-700 px-8 py-3 bg-surface-900">
                <TargetInfoPanel target={t} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
