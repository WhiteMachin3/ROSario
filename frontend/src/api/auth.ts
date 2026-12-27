import { api, silent } from "./client";

export interface AuthStatus {
  authenticated: boolean;
  using_default_password: boolean;
}

export const authApi = {
  status: () => api.get<AuthStatus>("/api/v1/auth/status", silent()).then((r) => r.data),
  login: (password: string) =>
    api.post<AuthStatus>("/api/v1/auth/login", { password }, silent()).then((r) => r.data),
  logout: () => api.post("/api/v1/auth/logout").then((r) => r.data),
  changePassword: (current_password: string, new_password: string) =>
    api
      .post<AuthStatus>("/api/v1/auth/change-password", { current_password, new_password }, silent())
      .then((r) => r.data),
};
