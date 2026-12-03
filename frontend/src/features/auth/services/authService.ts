import { httpClient } from "../../../services/httpClient";
import type {
  ForgotPasswordResponse,
  LoginResponse,
  MessageResponse,
  RegisterResponse,
  RevokeOtherSessionsResponse,
  RevokeSessionResponse,
  SecurityOverviewResponse,
  VerifyEmailResponse,
} from "../types/auth.types";

export const authService = {
  async register(payload: any): Promise<RegisterResponse> {
    return httpClient.post<RegisterResponse>("/auth/register", payload);
  },

  async verifyEmail(payload: any): Promise<VerifyEmailResponse> {
    return httpClient.post<VerifyEmailResponse>("/auth/verify-email", payload);
  },

  async resendVerification(payload: any): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>(
      "/auth/resend-verification",
      payload,
    );
  },

  async login(payload: any): Promise<LoginResponse> {
    return httpClient.post<LoginResponse>("/auth/login", payload);
  },

  async exchangeOAuthCode(code: string): Promise<LoginResponse> {
    return httpClient.post<LoginResponse>("/auth/oauth/exchange", { code });
  },

  async logout(): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>("/auth/logout");
  },

  async getPermissions(): Promise<{ roles: string[]; permissions: string[] }> {
    return httpClient.get<{ roles: string[]; permissions: string[] }>(
      "/auth/me/permissions",
    );
  },

  async changePassword(payload: {
    currentPassword: string;
    newPassword: string;
  }): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>("/auth/change-password", payload);
  },

  async setPassword(payload: { newPassword: string }): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>("/auth/set-password", payload);
  },

  async getSecurityOverview(): Promise<SecurityOverviewResponse> {
    return httpClient.get<SecurityOverviewResponse>("/auth/security-overview");
  },

  async revokeSession(sessionId: string): Promise<RevokeSessionResponse> {
    return httpClient.delete<RevokeSessionResponse>(
      `/auth/sessions/${encodeURIComponent(sessionId)}`,
    );
  },

  async revokeOtherSessions(): Promise<RevokeOtherSessionsResponse> {
    return httpClient.post<RevokeOtherSessionsResponse>(
      "/auth/sessions/revoke-others",
    );
  },

  async forgotPassword(payload: any): Promise<ForgotPasswordResponse> {
    return httpClient.post<ForgotPasswordResponse>(
      "/auth/forgot-password",
      payload,
    );
  },

  async resetPassword(payload: any): Promise<MessageResponse> {
    return httpClient.post<MessageResponse>("/auth/reset-password", payload);
  },
};
