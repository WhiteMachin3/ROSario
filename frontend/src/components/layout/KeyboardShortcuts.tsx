import { lazy, Suspense, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

const CommandPalette = lazy(() => import("./CommandPalette"));

function isTyping(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
}

export default function KeyboardShortcuts() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  // Global listener: opens with ⌘K/Ctrl+K; `g <x>` shortcuts when not typing.
  useEffect(() => {
    let gPending = false;
    let gTimer: number | undefined;
    const handler = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open], [aria-modal=true]") && !open) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (open) return;
      if (isTyping()) return;
      if (e.key === "g" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        gPending = true;
        window.clearTimeout(gTimer);
        gTimer = window.setTimeout(() => { gPending = false; }, 1000);
        return;
      }
      if (gPending) {
        gPending = false;
        window.clearTimeout(gTimer);
        const routes: Record<string, string> = {
          d: "/dashboard", a: "/audit", r: "/reports", t: "/targets", s: "/scan", g: "/graph",
        };
        const to = routes[e.key.toLowerCase()];
        if (to) { e.preventDefault(); navigate(to); }
      }
    };
    window.addEventListener("keydown", handler);
    return () => { window.removeEventListener("keydown", handler); window.clearTimeout(gTimer); };
  }, [open, navigate]);

  return open ? (
    <Suspense fallback={null}>
      <CommandPalette onClose={() => setOpen(false)} />
    </Suspense>
  ) : null;
}
