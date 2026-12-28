import {Link} from "react-router-dom";
import {EmptyState} from "../components/ui";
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
      <div className="flex flex-wrap gap-3 items-center justify-between">
        <div className="flex items-center gap-2">
          <Layers size={16} className="text-brand-400" />
          <h2 className="text-lg font-semibold text-gray-100">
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
        <EmptyState icon={<Eye size={21}/>} title={text.noPinnedTopics} description={text.pinTopicHelp}
          action={<Link to="/graph" className="text-sm font-semibold text-brand-300 hover:underline">{text.rosGraph} →</Link>} />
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
