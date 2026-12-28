import { interpolate } from "../../i18n/catalog";
import { readPreference, savePreference } from "../../preferences";
import { LanguageSelector, useLanguage } from "../../i18n";
import SafetyGuide from "../auth/SafetyGuide";
import { version } from "../../../package.json";
import { NavLink } from "react-router-dom";
import { useEffect, useState, useRef } from "react";
import { X, Shield, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { sidebarLinks } from "./navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useStore } from "../../store";
import { prefetchAdmin } from "../../hooks/queries";

const STORAGE_KEY = "rosario.sidebar.collapsed";

export default function Sidebar() {
  const { text } = useLanguage();
  const sidebar = useRef<HTMLElement>(null);
  const pinnedCount = useStore((s) => s.pinnedTopics.length);
  const mobileNavOpen = useStore((s) => s.mobileNavOpen);
  const setMobileNavOpen = useStore((s) => s.setMobileNavOpen);
  const qc = useQueryClient();
  // Prefetch on hover or keyboard focus.
  const prefetchAdminOnHover = () => prefetchAdmin(qc);
  // Use viewport width until the user chooses a layout.
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    const stored = readPreference(STORAGE_KEY);
    if (stored !== null) return stored === "1";
    return window.innerWidth < 900;
  });

  useEffect(() => {
    savePreference(STORAGE_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const trigger = document.activeElement;
    const desktop = matchMedia("(min-width: 640px)");
    const close = () => setMobileNavOpen(false);
    const onKey = (event:KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector('[aria-modal=true]')) close();
    };
    sidebar.current?.querySelector<HTMLButtonElement>("button")?.focus();
    desktop.addEventListener("change",close);
    window.addEventListener("keydown",onKey);
    return () => {
      desktop.removeEventListener("change",close);
      window.removeEventListener("keydown",onKey);
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  },[mobileNavOpen,setMobileNavOpen]);

  return (
    <>
      {mobileNavOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-30 sm:hidden"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}
      <aside ref={sidebar} id="main-navigation"
        className={`
          bg-surface-800 border-r border-surface-600 flex flex-col
          fixed inset-y-0 left-0 z-40 w-64 transform transition-transform duration-200
          ${mobileNavOpen ? "translate-x-0" : "-translate-x-full invisible sm:visible"}
          sm:static sm:z-auto sm:translate-x-0 sm:flex-shrink-0 sm:transition-[width]
          ${collapsed ? "sm:w-14" : "sm:w-56"}
        `}
        aria-label={text.mainNavigation}
      >
        <div className={`flex items-center gap-2.5 px-4 h-14 shrink-0 border-b border-surface-600 ${collapsed ? "sm:justify-center sm:gap-0 sm:px-3" : ""}`}>
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-brand-200 to-brand-400 flex items-center justify-center shrink-0">
            <Shield className="text-surface-900" size={15} strokeWidth={2.5} />
          </div>
          {(!collapsed || mobileNavOpen) && (
            <span className="text-lg font-bold tracking-wide text-gray-100">ROSario</span>
          )}
          <button className="sm:hidden ml-auto p-2" aria-label={text.close} onClick={()=>setMobileNavOpen(false)}>
            <X size={18}/>
          </button>
        </div>
        <nav className="flex-1 p-2 space-y-0.5 overflow-y-auto" aria-label={text.pages}>
          {sidebarLinks.map(({ to, label: key, icon: Icon }) => {
            const label = text[key];
            return (
              <NavLink
                key={to}
                style={["/graph", "/reports", "/campaigns"].includes(to) ? { marginTop: 16 } : undefined}
                to={to}
                title={collapsed ? label : undefined}
                aria-label={label}
                onMouseEnter={to === "/admin" ? prefetchAdminOnHover : undefined}
                onFocus={to === "/admin" ? prefetchAdminOnHover : undefined}
                onClick={() => setMobileNavOpen(false)}
                className={({ isActive }) =>
                  `flex items-center relative rounded-lg gap-3 py-2 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-inset px-3 ${
                    collapsed ? "sm:px-0 sm:justify-center" : ""
                  } ${
                    isActive
                      ? "bg-brand-900/60 text-brand-300 font-semibold shadow-[inset_3px_0_0_#22d3ee]"
                      : "text-gray-400 hover:text-gray-100 hover:bg-surface-700"
                  }`
                }
              >
                <Icon size={16} className="shrink-0" />
                {(!collapsed || mobileNavOpen) && <span className="flex-1">{label}</span>}
                {to === "/inspect" && pinnedCount > 0 && (
                  <span
                    className={`bg-brand-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                      collapsed && !mobileNavOpen ? "sm:absolute sm:right-1 sm:top-1" : ""
                    }`}
                    aria-label={interpolate(pinnedCount === 1 ? text.pinnedOne : text.pinnedMany, { count: String(pinnedCount) })}
                  >
                    {pinnedCount}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>
        <div className="flex flex-col items-center gap-1 border-t border-surface-600 py-2">
          <LanguageSelector compact={collapsed && !mobileNavOpen} />
          <SafetyGuide compact={collapsed && !mobileNavOpen} />
        </div>
        <button
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? text.expand : text.collapse}
          title={collapsed ? text.expand : text.collapse}
          className="hidden sm:flex items-center justify-center py-2 border-t border-surface-600 text-gray-500 hover:text-gray-200 hover:bg-surface-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-inset"
        >
          {collapsed ? <PanelLeftOpen size={14} /> : <PanelLeftClose size={14} />}
        </button>
        {(!collapsed || mobileNavOpen) && (
          <div className="px-4 py-3 border-t border-surface-600 text-xs text-gray-500">
            v{version}
          </div>
        )}
      </aside>
    </>
  );
}
