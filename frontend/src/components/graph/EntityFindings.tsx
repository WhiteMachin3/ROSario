import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { reportsApi } from "../../api/reports";
import { useLanguage } from "../../i18n";
import { SEVERITY_BG } from "../ui/severity";
import LoadError from "../ui/LoadError";

// Reports have no entity ID. Show exact ROS name mentions as references only.
export default function EntityFindings({ targetId, name }: { targetId: string; name: string }) {
  const { text } = useLanguage();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["reports", "by-target", targetId],
    queryFn: () => reportsApi.byTarget(targetId),
  });
  if (isLoading) return <p role="status">{text.loading}</p>;
  if (isError) return <LoadError retry={refetch} />;
  const mentions = (data ?? [])
    .filter((r) => r.target_id === targetId)
    .flatMap((report) =>
      report.findings
        .filter(
          (f) =>
            f.annotation?.status !== "false_positive" &&
            [f.title, f.description, f.evidence].some((field) =>
              field?.split(/[^a-zA-Z0-9_/]+/).includes(name),
            ),
        )
        .map((finding) => ({ report, finding })),
    );
  return (
    <div className="space-y-3">
      <p className="text-gray-400">{text.graphMentions}</p>
      {!mentions.length && <p>{text.noMatchingFindings}</p>}
      {mentions.map(({ finding, report }, index) => (
        <Link
          key={report.id + ":" + index}
          to={"/reports?report=" + encodeURIComponent(report.id)}
          className="block rounded-lg border border-surface-500 hover:border-brand-400 p-3 break-words"
        >
          <span className={`rounded px-2 py-0.5 ${SEVERITY_BG[finding.severity]}`}>
            {text[finding.severity]}
          </span>
          <p className="mt-2 font-semibold">{finding.title}</p>
          <p className="mt-1 text-gray-400">{report.module_name} →</p>
        </Link>
      ))}
    </div>
  );
}
