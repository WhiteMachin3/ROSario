import DestructiveDialog from "./DestructiveDialog";
import type { Campaign } from "../../api/types";
import { useLanguage } from "../../i18n";

interface Props {
  campaign: Campaign;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function DeleteCampaignDialog({ campaign, deleting, onCancel, onConfirm }: Props) {
  const { text, language } = useLanguage();
  return (
    <DestructiveDialog
      title={<>{text.deleteSession} <span className="font-mono text-red-300">{campaign.name}</span></>}
      confirmText={text.confirmRemoval}
      busy={deleting}
      onCancel={onCancel}
      onConfirm={onConfirm}
    >
      <p>
        {text.sessionRemoval}{" "}
        <strong className="text-gray-200">{text.scans} · {campaign.scan_count.toLocaleString(language)}</strong>
        {" / "}<strong className="text-gray-200">{text.audits} · {campaign.audit_count.toLocaleString(language)}</strong>
      </p>
      {campaign.is_active && <p className="text-yellow-400 mt-2">{text.activeRemoval}</p>}
      <p className="text-red-400 mt-2">{text.irreversible}</p>
    </DestructiveDialog>
  );
}
