import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { readPreference, savePreference } from "../preferences";
import { catalogs, normalize, type Language } from "./catalog";

export type { Language } from "./catalog";
export const preferenceKey = "rosario.language";

const LanguageContext = createContext<{
  language: Language;
  setLanguage: (language: Language) => void;
}>({ language: "en", setLanguage: () => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(() => normalize(readPreference(preferenceKey)));
  useEffect(() => {
    document.documentElement.lang = language;
    savePreference(preferenceKey, language);
  }, [language]);
  return <LanguageContext.Provider value={{ language, setLanguage }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const { language, setLanguage } = useContext(LanguageContext);
  return { language, setLanguage, text: catalogs[language] };
}

export function LanguageSelector({ compact = false }: { compact?: boolean }) {
  const { language, setLanguage, text } = useLanguage();
  return (
    <select
      aria-label={text.language}
      title={text.language}
      className="max-w-full rounded border border-surface-600 bg-surface-800 p-1 text-xs text-gray-200 focus-visible:ring-2 focus-visible:ring-brand-500"
      value={language}
      onChange={(event) => setLanguage(normalize(event.target.value))}
    >
      <option lang="en" value="en">{compact ? "EN" : "English"}</option>
      <option lang="es" value="es">{compact ? "ES" : "Español"}</option>
    </select>
  );
}

export function minimumLength(language: Language, count: number) {
  const singular = new Intl.PluralRules(language).select(count) === "one";
  const template = catalogs[language][singular ? "minimumOne" : "minimumOther"];
  return template.replace("{count}", new Intl.NumberFormat(language).format(count));
}
