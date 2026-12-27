import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";
import { Eye, Layers, X } from "lucide-react";
import { useStore } from "../store";
import TopicInspector from "../components/topics/TopicInspector";

export default function InspectPage() {
  const { language, text } = useLanguage();
  const pinnedTopics = useStore((s) => s.pinnedTopics);
  const unpinTopic   = useStore((s) => s.unpinTopic);
  const clearPinned  = useStore((s) => s.clearPinned);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers size={16} className="text-brand-500" />
          <h2 className="text-sm font-semibold text-gray-200">
            {text.topicInspector}
            {pinnedTopics.length > 0 && (
              <span className="ml-2 text-xs font-normal text-gray-500">
                {interpolate(pinnedTopics.length === 1 ? text.pinnedOne : text.pinnedMany, {
                  count: new Intl.NumberFormat(language).format(pinnedTopics.length),
                })}
              </span>
            )}
          </h2>
        </div>
        {pinnedTopics.length > 0 && (
          <button
            onClick={clearPinned}
            className="flex items-center gap-1 text-xs text-gray-500 hover:text-red-400 transition-colors"
          >
            <X size={12} />
            {text.clearPinned}
          </button>
        )}
      </div>

      {pinnedTopics.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-center">
          <Eye size={36} className="text-gray-700 mb-4" />
          <p className="text-gray-400 text-sm mb-1">{text.noPinnedTopics}</p>
          <p className="text-gray-600 text-xs max-w-xs">
            {text.pinTopicHelp}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {pinnedTopics.map((p) => (
            <TopicInspector
              key={p.id}
              targetId={p.targetId}
              topic={p.topic}
              messageType={p.messageType}
              onClose={() => unpinTopic(p.id)}
              mode="card"
            />
          ))}
        </div>
      )}
    </div>
  );
}
