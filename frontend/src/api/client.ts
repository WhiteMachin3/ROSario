import { catalogs, normalize } from "../i18n/catalog";
import axios, { AxiosError, type AxiosRequestConfig, type InternalAxiosRequestConfig } from "axios";
import { useStore } from "../store";

const BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "";

export const api = axios.create({
  baseURL: BASE_URL,
  headers: { "Content-Type": "application/json" },
  timeout: 20000,
  // Include session cookies for cross-origin development requests.
  withCredentials: true,
});

// Send the explicit UI preference, independent of the browser's locale.
api.interceptors.request.use((config) => {
  config.headers.set("Accept-Language", normalize(document.documentElement.lang));
  return config;
});

/** Suppress the global toast when the caller handles the error inline. */
export function silent(config: AxiosRequestConfig = {}): AxiosRequestConfig {
  return { ...config, silent: true } as AxiosRequestConfig;
}

/** Translate local fallbacks while preserving server and third-party details. */
export function describeError(err: AxiosError): string {
  const language = normalize(document.documentElement.lang);
  const text = catalogs[language];
  if (err.code === "ECONNABORTED") return text.requestTimeout;
  if (err.code === "ERR_NETWORK") return text.serverUnavailable;
  const data = err.response?.data as unknown;
  if (typeof data === "string" && data) return data;
  if (data && typeof data === "object") {
    const detail = (data as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail) return detail;
    // Pydantic error codes identify standard validation messages without relying on their wording.
    if (Array.isArray(detail) && detail.length) {
      const first = detail[0] as { loc?: unknown[]; msg?: string; type?: string } | null;
      if (!first) return text.invalidData;
      const field = Array.isArray(first.loc) ? first.loc.slice(-1)[0] : "";
      const standard: Record<string, string> = {
        missing: text.requiredField,
        string_type: text.expectedText,
        int_parsing: text.expectedInteger,
        int_type: text.expectedInteger,
        bool_parsing: text.expectedBoolean,
        bool_type: text.expectedBoolean,
        json_invalid: text.invalidJson,
      };
      const localized = language === "es" && first.type && Object.prototype.hasOwnProperty.call(standard, first.type)
        ? standard[first.type]
        : undefined;
      const message = localized || first.msg || text.invalidData;
      return field ? `${field}: ${message}` : message;
    }
  }
  if (err.response) return `Error ${err.response.status}${err.response.statusText ? ` — ${err.response.statusText}` : ""}`;
  return err.message || text.unknownError;
}

api.interceptors.response.use(
  (resp) => resp,
  (err: AxiosError) => {
    if (axios.isCancel(err)) return Promise.reject(err);
    const cfg = err.config as (InternalAxiosRequestConfig & { silent?: boolean }) | undefined;
    // Return to sign-in once instead of showing an error for every pending request.
    if (err.response?.status === 401 && !cfg?.url?.includes("/api/v1/auth/")) {
      useStore.getState().setAuthStatus(false);
      return Promise.reject(err);
    }
    if (!cfg?.silent) {
      useStore.getState().pushToast({ message: describeError(err), tone: "error" });
    }
    return Promise.reject(err);
  }
);

// Match the page scheme to avoid mixed content.
const WS_SCHEME = window.location.protocol === "https:" ? "wss" : "ws";
export const WS_BASE = import.meta.env.VITE_WS_BASE_URL ?? `${WS_SCHEME}://${window.location.host}`;
