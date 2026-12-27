import { useLanguage } from "../../i18n";

export default function PageFallback() {
  const { text } = useLanguage();
  return (
    <div role="status" className="flex items-center justify-center h-full text-xs text-gray-500">
      {text.loading}
    </div>
  );
}
