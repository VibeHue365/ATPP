import httpClient from '@/apis/httpClient';
import type { BackendUser, LoginPayload, LoginResponse, MessageResponse, RegisterPayload } from '@/types/auth';

export interface SecurityAccountSummary {
  email?: string;
  isEmailVerified?: boolean;
  hasPassword: boolean;
  linkedProviders?: string[];
  passwordChangedAt?: string | null;
  lastLoginAt?: string | null;
  failedLoginAttempts?: number;
}

export interface ActiveSessionItem {
  id: string;
  isCurrent: boolean;
  deviceName: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string | null;
  lastActiveAt: string | null;
  expiresAt: string | null;
}

export interface LoginHistoryItem {
  id: string;
  provider: string;
  status: string;
  ipAddress: string | null;
  userAgent: string | null;
  loggedInAt: string | null;
  failureReason: string | null;
}

export interface SecurityOverviewResponse {
  account: SecurityAccountSummary;
  securityScore: number;
  activeSessions: ActiveSessionItem[];
  loginHistory: LoginHistoryItem[];
}

export const authApi = {
  login: (payload: LoginPayload) => httpClient.post<never, LoginResponse>('/auth/login', payload),
  loginGoogleMobile: (idToken: string) => httpClient.post<never, LoginResponse>('/auth/google/mobile', { idToken }),
  exchangeOAuthCode: (code: string) => httpClient.post<never, LoginResponse>('/auth/oauth/exchange', { code }),
  register: (payload: RegisterPayload) => httpClient.post<never, MessageResponse & { demoOtp?: string }>('/auth/register', payload),
  verifyEmail: (payload: { email: string; otp: string }) => httpClient.post<never, MessageResponse>('/auth/verify-email', payload),
  resendVerification: (email: string) => httpClient.post<never, MessageResponse & { demoOtp?: string }>('/auth/resend-verification', { email }),
  forgotPassword: (email: string) => httpClient.post<never, MessageResponse & { demoResetToken?: string }>('/auth/forgot-password', { email }),
  resetPassword: (payload: { token: string; newPassword: string }) => httpClient.post<never, MessageResponse>('/auth/reset-password', payload),
  changePassword: (payload: { currentPassword: string; newPassword: string }) => httpClient.post<never, MessageResponse>('/auth/change-password', payload),
  setPassword: (payload: { newPassword: string }) => httpClient.post<never, MessageResponse>('/auth/set-password', payload),
  getSecurityOverview: () => httpClient.get<never, SecurityOverviewResponse>('/auth/security-overview'),
  revokeSession: (sessionId: string) => httpClient.delete<never, { success: boolean; message: string }>(`/auth/sessions/${encodeURIComponent(sessionId)}`),
  revokeOtherSessions: () => httpClient.post<never, { success: boolean; revokedCount: number; message: string }>('/auth/sessions/revoke-others', {}),
  logout: () => httpClient.post<never, MessageResponse>('/auth/logout'),
  me: () => httpClient.get<never, BackendUser>('/users/me'),
};
