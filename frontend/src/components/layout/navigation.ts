import {
  LayoutDashboard, ScanSearch, Server, Swords, Network, ShieldAlert,
  Layers, FileText, Package, FolderKanban, Settings, BookOpen, ListChecks, ClipboardCheck, Database,
} from "lucide-react";

export const navigation = [
  { to: "/dashboard", label: "dashboard", icon: LayoutDashboard },
  { to: "/scan", label: "scan", icon: ScanSearch },
  { to: "/targets", label: "targets", icon: Server },
  { to: "/audit", label: "audits", icon: Swords },
  { to: "/graph", label: "rosGraph", icon: Network },
  { to: "/targets?view=topology", label: "topology", icon: Network },
  { to: "/inspect", label: "topicInspector", icon: Layers },
  { to: "/reports", label: "reports", icon: FileText },
  { to: "/findings", label: "findings", icon: ShieldAlert },
  { to: "/triage", label: "triage", icon: ClipboardCheck },
  { to: "/bag", label: "bags", icon: Database },
  { to: "/playbooks", label: "playbooks", icon: ListChecks },
  { to: "/payloads", label: "payloads", icon: Package },
  { to: "/campaigns", label: "campaigns", icon: FolderKanban },
  { to: "/docs", label: "documentation", icon: BookOpen },
  { to: "/admin", label: "admin", icon: Settings },
] as const;

export const sidebarLinks = [
  "/dashboard",
  "/scan",
  "/targets",
  "/audit",
  "/graph",
  "/inspect",
  "/reports",
  "/findings",
  "/triage",
  "/playbooks",
  "/bag",
  "/payloads",
  "/campaigns",
  "/docs",
  "/admin",
].map((path) => navigation.find(({ to }) => to === path)!);
