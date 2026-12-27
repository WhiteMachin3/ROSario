import { en } from "./en";
import { es } from "./es";

export type Language = "en" | "es";
export const catalogs = { en, es: { ...en, ...es } };

export function normalize(value: string | null): Language {
  return value === "es" ? "es" : "en";
}

/** Replace placeholders once so values containing braces or dollar signs stay literal. */
export function interpolate(template: string, values: Record<string, string | number>) {
  return template.replace(/\{(\w+)\}/g, (original, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : original
  );
}

/** Accessible labels for the shared React Flow viewport controls. */
export function graphControls(language: Language) {
  const text = catalogs[language];
  return {
    "controls.ariaLabel": text.graphControls,
    "controls.zoomIn.ariaLabel": text.zoomIn,
    "controls.zoomOut.ariaLabel": text.zoomOut,
    "controls.fitView.ariaLabel": text.fitGraph,
  };
}
