import type {
  InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes, ReactNode,
} from "react";

const BASE =
  "w-full bg-surface-700 border border-surface-600 rounded-lg text-gray-100 font-mono text-sm " +
  "px-3 py-2 outline-none transition-colors placeholder:text-gray-600 " +
  "focus:border-brand-500 focus:ring-2 focus:ring-brand-500/15 " +
  "disabled:opacity-50 disabled:cursor-not-allowed";

function Label({ label, hint, children }: { label?: string; hint?: ReactNode; children: ReactNode }) {
  if (!label && !hint) return <>{children}</>;
  return (
    <label className="block">
      {label && <span className="block text-xs text-gray-400 mb-1.5">{label}</span>}
      {children}
      {hint && <span className="block text-[10px] text-gray-500 mt-1">{hint}</span>}
    </label>
  );
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: ReactNode;
}
export function Input({ label, hint, className = "", ...rest }: InputProps) {
  return (
    <Label label={label} hint={hint}>
      <input {...rest} className={`${BASE} ${className}`} />
    </Label>
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  hint?: ReactNode;
}
export function Select({ label, hint, className = "", children, ...rest }: SelectProps) {
  return (
    <Label label={label} hint={hint}>
      <select {...rest} className={`${BASE} ${className}`}>{children}</select>
    </Label>
  );
}

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  hint?: ReactNode;
}
export function Textarea({ label, hint, className = "", ...rest }: TextareaProps) {
  return (
    <Label label={label} hint={hint}>
      <textarea {...rest} className={`${BASE} resize-none ${className}`} />
    </Label>
  );
}
