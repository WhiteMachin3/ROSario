import { useLanguage } from "../../i18n";
import { useState, type ReactNode } from "react";
import { Copy, Check } from "lucide-react";

interface Props {
  value: string;
  label?: string;
  children?: ReactNode;
  className?: string;
  size?: number;
}

export default function CopyButton({ value, label, children, className = "", size = 12 }: Props) {
  const { text } = useLanguage();
  const [copied, setCopied] = useState(false);

  async function copy(e: React.MouseEvent) {
    e.stopPropagation();
    e.preventDefault();
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Support browsers without the Clipboard API.
      const ta = document.createElement("textarea");
      ta.value = value; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); } catch { /* Clipboard access may be restricted. */ }
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={copied ? text.copied : label ?? text.copy}
      aria-label={copied ? text.copied : label ?? text.copy}
      className={`inline-flex items-center gap-1 text-gray-500 hover:text-gray-200 focus:outline-none focus:ring-1 focus:ring-brand-500/60 rounded transition-colors ${className}`}
    >
      {copied ? <Check size={size} className="text-green-400" /> : <Copy size={size} />}
      {children}
    </button>
  );
}
