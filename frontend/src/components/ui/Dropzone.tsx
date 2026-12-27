import { useLanguage } from "../../i18n";
import { useRef, useState, type ReactNode } from "react";
import { UploadCloud } from "lucide-react";

export default function Dropzone({
  onFile, accept, title, hint, className = "",
}: {
  onFile?: (file: File) => void;
  accept?: string;
  title?: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  const { text } = useLanguage();
  const [active, setActive] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function pick(files: FileList | null) {
    if (files && files[0]) onFile?.(files[0]);
  }

  return (
    <div
      onClick={() => inputRef.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setActive(true); }}
      onDragLeave={() => setActive(false)}
      onDrop={(e) => { e.preventDefault(); setActive(false); pick(e.dataTransfer.files); }}
      className={`cursor-pointer rounded-xl border-[1.5px] border-dashed p-7 text-center transition-colors ${
        active ? "border-brand-500 bg-brand-900/10" : "border-surface-600 bg-surface-900"
      } ${className}`}
    >
      <input ref={inputRef} type="file" accept={accept} className="hidden" onChange={(e) => pick(e.target.files)} />
      <div className="w-11 h-11 rounded-xl bg-surface-800 flex items-center justify-center mx-auto mb-3">
        <UploadCloud size={20} className="text-brand-300" />
      </div>
      <p className="text-sm text-gray-200">{title === undefined ? text.chooseFile : title}</p>
      {hint && <p className="text-[11px] text-gray-500 mt-1">{hint}</p>}
    </div>
  );
}
