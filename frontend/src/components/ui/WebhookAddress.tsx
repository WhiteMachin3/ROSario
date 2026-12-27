import { useState } from "react";
import { useLanguage } from "../../i18n";

export default function WebhookAddress({ url, format }: { url: string; format: string }) {
  const { text } = useLanguage();
  const [visible, setVisible] = useState(false);

  return (
    <div className="mt-1.5 text-xs text-gray-400">
      <span>Webhook ({format})</span>
      <button
        type="button"
        aria-expanded={visible}
        className="ml-2 text-brand-300 hover:underline"
        onClick={() => setVisible((previous) => !previous)}
      >
        {visible ? text.hideWebhook : text.showWebhook}
      </button>
      {visible && <code className="block break-all select-all">{url}</code>}
    </div>
  );
}
