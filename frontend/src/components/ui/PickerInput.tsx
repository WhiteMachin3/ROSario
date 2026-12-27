import { X } from "lucide-react";
import { useState } from "react";
import { useLanguage } from "../../i18n";

export interface PickerOption { value: string; label: string }

export default function PickerInput({
  label,
  value,
  onChange,
  options,
  placeholder,
  resetKey,
  sourceLabel = "RECON",
  selectPlaceholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: PickerOption[];
  placeholder?: string;
  resetKey?: string;
  sourceLabel?: string;
  selectPlaceholder?: string;
}) {
  const { text } = useLanguage();
  const [manual, setManual] = useState(false);

  // When resetKey changes (module changed) reset manual mode
  const [lastKey, setLastKey] = useState(resetKey);
  if (resetKey !== lastKey) {
    setLastKey(resetKey);
    if (manual) setManual(false);
  }

  if (options.length === 0) {
    return (
      <div>
        <label className="text-xs text-gray-400">{label}</label>
        <input
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder={placeholder}
          className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:border-brand-500"
        />
      </div>
    );
  }

  const matchedBySelect = options.some(o => o.value === value);

  return (
    <div>
      <label className="text-xs text-gray-400 flex items-center gap-1.5">
        {label}
        <span className="text-[9px] text-green-600 font-semibold">● {sourceLabel}</span>
      </label>
      {!manual ? (
        <select
          value={matchedBySelect ? value : ""}
          onChange={e => {
            if (e.target.value === "__other__") {
              setManual(true);
              onChange("");
            } else {
              onChange(e.target.value);
            }
          }}
          className="mt-1 w-full bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:border-brand-500"
        >
          <option value="">{selectPlaceholder ?? text.selectFromGraph}</option>
          {options.map(o => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
          <option value="__other__">{text.otherManual}</option>
        </select>
      ) : (
        <div className="flex gap-1 mt-1">
          <input
            autoFocus
            value={value}
            onChange={e => onChange(e.target.value)}
            placeholder={placeholder}
            className="flex-1 bg-surface-700 border border-surface-600 rounded px-2 py-1.5 text-sm font-mono focus:outline-none focus:border-brand-500"
          />
          <button
            type="button"
            onClick={() => { setManual(false); onChange(""); }}
            className="text-xs text-gray-500 hover:text-gray-300 px-2 border border-surface-600 rounded"
            title={text.backToSelector}
          ><X size={12} /></button>
        </div>
      )}
    </div>
  );
}
