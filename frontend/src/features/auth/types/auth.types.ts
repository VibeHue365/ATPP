import type { BackendUserProfileResponse } from "../../users/types/users.types";

export interface User {
  id: string;
  email: string;
  phone?: string;
  fullName: string;
  gender?: "MALE" | "FEMALE" | "OTHER";
  dateOfBirth?: string;
  avatar?: string;
  isEmailVerified: boolean;
  roles?: string[];
  createdAt: string;
}

export interface RegisterResponse {
  message: string;
  demoOtp?: string;
}

export interface VerifyEmailResponse {
  message: string;
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: BackendUserProfileResponse;
  roles: string[];
  permissions: string[];
}

export interface ForgotPasswordResponse {
  message: string;
  demoResetToken?: string;
}

export interface MessageResponse {
  message: string;
}

export interface SecurityAccountSummary {
  email: string;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
  hasLocalPassword: boolean;
  authProviders: string[];
  passwordChangedAt: string | null;
  lastLoginAt: string | null;
  failedLoginAttempts: number;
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
  provider: 'LOCAL' | 'GOOGLE' | string;
  status: 'SUCCESS' | 'FAILED' | string;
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

export interface RevokeSessionResponse {
  success: boolean;
  revokedSessionId: string;
  message: string;
}

export interface RevokeOtherSessionsResponse {
  success: boolean;
  revokedCount: number;
  message: string;
}
