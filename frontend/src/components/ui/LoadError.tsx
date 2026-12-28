import { RefreshCw } from "lucide-react";
import { useLanguage } from "../../i18n";
import Button from "./Button";

export default function LoadError({ retry }: { retry: () => void }) {
  const { text } = useLanguage();
  return (
    <div
      role="alert"
      className="flex flex-wrap gap-3 items-center justify-between rounded-xl border border-rose-800 bg-rose-950/30 p-4 text-sm text-rose-200"
    >
      {text.dataUnavailable}
      <Button variant="secondary" onClick={retry} icon={<RefreshCw size={14} />}>
        {text.refresh}
      </Button>
    </div>
  );
}
