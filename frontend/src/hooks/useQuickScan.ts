import { useState } from "react";
import { auditsApi } from "../api/audits";
import { silent } from "../api/client";
import { useStore } from "../store";
import { useServerCache, qk } from "./queries";
import { useLanguage } from "../i18n";
import { interpolate } from "../i18n/catalog";

/**
 * "Quick scan": launches a curated subset of reconnaissance modules in parallel
 * based on the target ROS version without asking for parameters. Reduces the time
 * to the first insight (from several minutes for deep recon to ~30 s).
 *
 * Lightweight version of `recon-deep` (which runs the full pipeline); here only the
 * essential discovery modules run. Frontend-only: N `auditsApi.create` calls.
 */
const QUICK_MODULES = {
  ros1: ["ros1_recon", "ros1_param_dump", "passive_traffic_audit"],
  ros2: ["ros2_discover", "ros2_recon", "ros2_param_dump", "passive_traffic_audit"],
};

/** Quick-scan modules for a given ROS version. */
export function quickModulesFor(rosVersion?: string | null): string[] {
  if (rosVersion === "1") return QUICK_MODULES.ros1;
  if (rosVersion === "1+2") return [...new Set([...QUICK_MODULES.ros1, ...QUICK_MODULES.ros2])];
  return QUICK_MODULES.ros2; // "2" or unknown → assume ROS 2 (same as recon-deep)
}

export function useQuickScan() {
  const { text } = useLanguage();
  // ID of the target whose scan is being launched (to disable its button).
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const pushToast = useStore((s) => s.pushToast);
  const qc = useServerCache();

  async function run(target: { id: string; ros_version?: string | null }) {
    const modules = quickModulesFor(target.ros_version);
    setLaunchingId(target.id);
    try {
      // silent: individual failures do not show toasts; report the aggregate.
      const results = await Promise.allSettled(
        modules.map((m) => auditsApi.create({ target_id: target.id, module_name: m }, silent())),
      );
      const ok = results.filter((r) => r.status === "fulfilled").length;
      // Refresh sessions so new audits appear immediately.
      qc.invalidateQueries({ queryKey: qk.sessions });
      pushToast({
        message: ok > 0
          ? interpolate(text.quickScanStarted, { count: ok, total: modules.length })
          : text.quickScanFailed,
        tone: ok > 0 ? "success" : "error",
      });
    } finally {
      setLaunchingId(null);
    }
  }

  return {
    run,
    launchingId,
    isLaunching: (id: string) => launchingId === id,
  };
}
