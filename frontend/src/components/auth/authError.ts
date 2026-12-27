import { isAxiosError } from "axios";

export function authError(error: unknown, changingPassword = false) {
  if (!isAxiosError(error)) return "failed";
  if (error.code === "ECONNABORTED") return "timeout";
  if (error.code === "ERR_NETWORK") return "network";
  switch (error.response?.status) {
    case 401: return changingPassword ? "invalidCurrent" : "invalid";
    case 422: return "validation";
    case 429: return "throttled";
    default: return "failed";
  }
}
