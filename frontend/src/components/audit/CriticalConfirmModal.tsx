import { useLanguage } from "../../i18n";
import { interpolate } from "../../i18n/catalog";
import { AlertTriangle } from "lucide-react";

// Shared confirmation for operations at physical risk levels N2 and N3.
export default function CriticalConfirmModal({
  moduleName,
  physRisk,
  reason,
  onConfirm,
  onCancel,
}: {
  moduleName: string;
  physRisk: 2 | 3;
  reason: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { text } = useLanguage();
  return (
    <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50">
      <div className="bg-surface-800 border border-red-900 rounded-lg p-6 max-w-sm w-full mx-4 space-y-4">
        <div className="flex items-center gap-2">
          <AlertTriangle size={18} className="text-red-400" />
          <h3 className="text-sm font-bold text-red-400">
            {physRisk === 3 ? text.physicalDamage : text.physicalInterference}
          </h3>
        </div>
        <p className="text-xs text-gray-300">
          {interpolate(physRisk === 3 ? text.physicalDamageDetail : text.physicalInterferenceDetail, { module: moduleName })}
        </p>
        <p className="text-[11px] text-gray-300 bg-surface-900 rounded px-2.5 py-2 border border-surface-700">
          <span className="text-gray-500">{text.riskReason}</span>{" "}{reason}
        </p>
        <p className="text-xs text-yellow-400">
          {text.physicalUseLimit}
        </p>
        <div className="flex gap-2 justify-end">
          <button
            onClick={onCancel}
            className="text-xs px-4 py-1.5 rounded border border-surface-500 text-gray-300 hover:border-gray-400"
          >
            {text.cancel}
          </button>
          <button
            onClick={onConfirm}
            className="text-xs px-4 py-1.5 rounded bg-red-900 hover:bg-red-700 text-white font-bold"
          >
            {text.confirmExecution}
          </button>
        </div>
      </div>
    </div>
  );
}
