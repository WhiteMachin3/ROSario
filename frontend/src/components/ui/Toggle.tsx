import type { ReactNode } from "react";
import { Check } from "lucide-react";

/** Design system checkbox (controlled). */
export function Checkbox({
  checked, onChange, label, disabled,
}: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`inline-flex items-center gap-2.5 text-sm ${disabled ? "opacity-50" : "cursor-pointer"} text-gray-300`}>
      <span
        onClick={() => !disabled && onChange(!checked)}
        className={`w-[18px] h-[18px] rounded-md border flex items-center justify-center transition-colors ${
          checked ? "bg-brand-600 border-brand-600" : "bg-surface-700 border-surface-600"
        }`}
      >
        {checked && <Check size={12} className="text-white" strokeWidth={3} />}
      </span>
      {label}
    </label>
  );
}

/** Design system switch (sliding toggle). */
export function Switch({
  checked, onChange, label, disabled,
}: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`inline-flex items-center gap-2.5 text-sm ${disabled ? "opacity-50" : "cursor-pointer"} text-gray-300`}>
      <span
        role="switch"
        aria-checked={checked}
        onClick={() => !disabled && onChange(!checked)}
        className={`relative w-[38px] h-[21px] rounded-full transition-colors ${checked ? "bg-brand-600" : "bg-surface-600"}`}
      >
        <span className={`absolute top-0.5 w-[17px] h-[17px] rounded-full bg-white transition-all ${checked ? "left-[19px]" : "left-0.5"}`} />
      </span>
      {label}
    </label>
  );
}

/** Design system radio (controlled). */
export function Radio({
  checked, onChange, label, disabled,
}: { checked: boolean; onChange: () => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`inline-flex items-center gap-2.5 text-sm ${disabled ? "opacity-50" : "cursor-pointer"} text-gray-300`}>
      <span
        onClick={() => !disabled && onChange()}
        className={`w-[18px] h-[18px] rounded-full border flex items-center justify-center transition-colors ${
          checked ? "border-brand-500" : "border-surface-600 bg-surface-700"
        }`}
      >
        {checked && <span className="w-[9px] h-[9px] rounded-full bg-brand-500" />}
      </span>
      {label}
    </label>
  );
}
