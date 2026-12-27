import { useMemo } from "react";
import { interpolate, type Language } from "../../i18n/catalog";

export function useDashboardFormats(language: Language) {
  return useMemo(() => {
    const formatCount = new Intl.NumberFormat(language).format;
    const plural = new Intl.PluralRules(language);
    const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 });
    const decimal = new Intl.NumberFormat(language, { maximumFractionDigits: 2 });
    const countLabel = (value: number, singular: string, pluralForm: string) =>
      interpolate(plural.select(value) === "one" ? singular : pluralForm, { count: formatCount(value) });
    return { formatCount, percent, decimal, countLabel };
  }, [language]);
}
