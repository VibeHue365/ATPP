import axios from 'axios';
import httpClient, { API_BASE_URL } from '@/apis/httpClient';
import { tokenStorage } from '@/utils/storage';

export type IdentityPurpose = 'PROVIDER_KYC' | 'BOOKING_HANDOVER';
export type IdentityRetentionStatus = 'ACTIVE' | 'LEGAL_HOLD' | 'PURGED';
export type IdentityOcrSummaryStatus =
  | 'NOT_STARTED'
  | 'OCR_PASSED'
  | 'NEEDS_MANUAL_REVIEW'
  | 'OCR_FAILED';

export interface IdentityDocumentSummary {
  documentId: string | null;
  hasIdentityCard: boolean;
  purpose: IdentityPurpose;
  contextId: string;
  contextCode: string | null;
  hasFrontImage: boolean;
  hasBackImage: boolean;
  idNumberMasked: string | null;
  fullName: string | null;
  ocrStatus: IdentityOcrSummaryStatus;
  ocrConfidence: number | null;
  ocrWarnings: string[];
  consentAccepted: boolean;
  consentVersion: string | null;
  consentedAt: string | null;
  encryptionAlgorithm: string;
  encryptionKeyId: string | null;
  retention: {
    status: IdentityRetentionStatus;
    expiresAt: string | null;
    remainingSeconds: number | null;
    legalHoldReason: string | null;
    purgedAt: string | null;
    purgeReason: string | null;
  };
  canViewImages: boolean;
  canPurgeEarly: boolean;
  capturedAt: string | null;
  capturedBy: string | null;
  notes: string | null;
  frontUrl: string | null;
  backUrl: string | null;
}

export interface IdentityAuditLogEntry {
  id: string;
  action: string;
  actorRole: string;
  actorLabel: string | null;
  side: 'front' | 'back' | null;
  reason: string | null;
  denialReason: string | null;
  watermarkApplied: boolean;
  ipAddress: string | null;
  createdAt: string;
  entryHashShort: string | null;
}

export const IDENTITY_AUDIT_ACTION_LABELS: Record<string, string> = {
  CONSENT_ACCEPTED: 'Đồng ý bảo mật NĐ 13/2023',
  UPLOADED: 'Tải & mã hóa AES-256-GCM',
  OCR_COMPLETED: 'Kiểm tra OCR hoàn tất',
  OCR_FAILED: 'OCR không đạt / cần kiểm tra',
  VIEW_GRANTED: 'Mở xem đối soát hợp lệ',
  VIEW_DENIED: 'Từ chối truy cập (Chặn PBAC)',
  LEGAL_HOLD_APPLIED: 'Đóng băng xóa (Tranh chấp)',
  LEGAL_HOLD_RELEASED: 'Gỡ đóng băng tranh chấp',
  PURGED_AUTO: 'Tự động xóa & hủy khóa DEK',
  PURGED_BY_USER: 'Chủ tài khoản xóa sớm',
};

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += BASE64_CHARS[(triple >> 18) & 0x3f];
    out += BASE64_CHARS[(triple >> 12) & 0x3f];
    out += i + 1 < bytes.length ? BASE64_CHARS[(triple >> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? BASE64_CHARS[triple & 0x3f] : '=';
  }
  return out;
}

export function identityEndpointPrefix(baseUrl: string = API_BASE_URL): string {
  const clean = baseUrl.replace(/\/+$/, '');
  return clean.endsWith('/api') ? '' : '/api';
}

export function formatRetentionCountdown(remainingSeconds?: number | null): string {
  if (remainingSeconds == null) return 'Lưu giữ tới khi hoàn tất';
  if (remainingSeconds <= 0) return 'Chuẩn bị tự động xóa';
  const hours = Math.floor(remainingSeconds / 3600);
  const minutes = Math.floor((remainingSeconds % 3600) / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `Tự động xóa sau ${days} ngày${remHours > 0 ? ` ${remHours} giờ` : ''}`;
  }
  if (hours > 0) return `Tự động xóa sau ${hours} giờ ${minutes} phút`;
  return `Tự động xóa sau ${Math.max(1, minutes)} phút`;
}

export function formatIdentityOcrStatus(status?: string | null): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral';
} {
  switch (status) {
    case 'OCR_PASSED':
      return { label: 'OCR đạt chất lượng', tone: 'success' };
    case 'NEEDS_MANUAL_REVIEW':
      return { label: 'Cần đối chiếu thủ công', tone: 'warning' };
    case 'OCR_FAILED':
      return { label: 'Ảnh mờ / thiếu thông tin', tone: 'danger' };
    default:
      return { label: 'Chưa kiểm tra OCR', tone: 'neutral' };
  }
}

export function formatIdentityAuditAction(action: string): string {
  return IDENTITY_AUDIT_ACTION_LABELS[action] || action;
}

export class IdentityVaultHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function refreshMobileAccessToken(): Promise<string | null> {
  const refreshToken = await tokenStorage.getRefreshToken();
  if (!refreshToken) return null;
  const cleanBase = API_BASE_URL.replace(/\/+$/, '');
  const res = await axios.post<{ accessToken: string; refreshToken: string }>(
    `${cleanBase}/auth/refresh-token`,
    { refreshToken },
  );
  await tokenStorage.replaceTokens(res.data.accessToken, res.data.refreshToken);
  return res.data.accessToken;
}

export const identityApi = {
  uploadDocument: async (formData: FormData): Promise<IdentityDocumentSummary> => {
    const prefix = identityEndpointPrefix();
    return httpClient.post<never, IdentityDocumentSummary>(
      `${prefix}/identity/documents`,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 60_000,
      },
    );
  },

  getByContext: async (
    purpose: IdentityPurpose,
    contextId: string,
  ): Promise<IdentityDocumentSummary | null> => {
    const prefix = identityEndpointPrefix();
    try {
      const unified = await httpClient.get<never, IdentityDocumentSummary | null>(
        `${prefix}/identity/documents/context/${purpose}/${encodeURIComponent(contextId)}`,
      );
      if (unified) return unified;
    } catch {
      // Fallback to legacy booking endpoint if applicable
    }

    if (purpose !== 'BOOKING_HANDOVER') return null;

    try {
      const legacy = await httpClient.get<never, Partial<IdentityDocumentSummary> | null>(
        `${prefix}/bookings/${encodeURIComponent(contextId)}/customer-identity`,
      );
      if (!legacy || !legacy.hasIdentityCard) return null;
      return {
        documentId: legacy.documentId ?? null,
        hasIdentityCard: Boolean(legacy.hasIdentityCard),
        purpose: 'BOOKING_HANDOVER',
        contextId,
        contextCode: legacy.contextCode ?? null,
        hasFrontImage: Boolean(legacy.hasFrontImage),
        hasBackImage: Boolean(legacy.hasBackImage),
        idNumberMasked: legacy.idNumberMasked ?? null,
        fullName: legacy.fullName ?? null,
        ocrStatus: legacy.ocrStatus ?? 'NEEDS_MANUAL_REVIEW',
        ocrConfidence: legacy.ocrConfidence ?? null,
        ocrWarnings: legacy.ocrWarnings ?? [],
        consentAccepted: Boolean(legacy.consentAccepted ?? true),
        consentVersion: legacy.consentVersion ?? null,
        consentedAt: legacy.consentedAt ?? null,
        encryptionAlgorithm: legacy.encryptionAlgorithm ?? 'AES-256-GCM',
        encryptionKeyId: legacy.encryptionKeyId ?? null,
        retention: legacy.retention ?? {
          status: 'ACTIVE',
          expiresAt: null,
          remainingSeconds: null,
          legalHoldReason: null,
          purgedAt: null,
          purgeReason: null,
        },
        canViewImages: legacy.canViewImages ?? true,
        canPurgeEarly: Boolean(legacy.canPurgeEarly),
        capturedAt: legacy.capturedAt ?? null,
        capturedBy: legacy.capturedBy ?? null,
        notes: legacy.notes ?? null,
        frontUrl: legacy.frontUrl ?? null,
        backUrl: legacy.backUrl ?? null,
      };
    } catch {
      return null;
    }
  },

  getAuditLogs: async (documentId: string): Promise<IdentityAuditLogEntry[]> => {
    const prefix = identityEndpointPrefix();
    return httpClient.get<never, IdentityAuditLogEntry[]>(
      `${prefix}/identity/documents/${encodeURIComponent(documentId)}/audit-logs`,
    );
  },

  purgeEarly: async (
    documentId: string,
  ): Promise<{ success: boolean; message?: string }> => {
    const prefix = identityEndpointPrefix();
    return httpClient.delete<never, { success: boolean; message?: string }>(
      `${prefix}/identity/documents/${encodeURIComponent(documentId)}`,
    );
  },

  fetchSecureImageDataUri: async (params: {
    documentId?: string | null;
    bookingIdFallback?: string;
    side: 'front' | 'back';
    reason?: string;
  }): Promise<string> => {
    const cleanBase = API_BASE_URL.replace(/\/+$/, '');
    const prefix = identityEndpointPrefix(cleanBase);
    const qs = params.reason ? `?reason=${encodeURIComponent(params.reason)}` : '';

    let url = '';
    if (params.documentId) {
      url = `${cleanBase}${prefix}/identity/documents/${encodeURIComponent(params.documentId)}/image/${params.side}${qs}`;
    } else if (params.bookingIdFallback) {
      url = `${cleanBase}${prefix}/bookings/${encodeURIComponent(params.bookingIdFallback)}/customer-identity/image/${params.side}`;
    } else {
      throw new IdentityVaultHttpError(404, 'Không tìm thấy định danh tài liệu CCCD.');
    }

    const doFetch = async (token: string | null) =>
      fetch(url, {
        method: 'GET',
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'Cache-Control': 'no-store',
        },
      });

    let token = await tokenStorage.getAccessToken();
    let res = await doFetch(token);

    if (res.status === 401) {
      try {
        const nextToken = await refreshMobileAccessToken();
        if (nextToken) {
          res = await doFetch(nextToken);
        }
      } catch {
        // Fall through to error handling below
      }
    }

    if (!res.ok) {
      let backendMessage = '';
      try {
        const errJson = (await res.json()) as { message?: string | string[] };
        backendMessage = Array.isArray(errJson?.message)
          ? errJson.message.join(', ')
          : errJson?.message || '';
      } catch {
        // Ignore parse failure
      }

      if (res.status === 410) {
        throw new IdentityVaultHttpError(
          410,
          backendMessage ||
            'Ảnh CCCD đã tự hủy theo chính sách lưu trữ ngắn hạn hoặc yêu cầu của chủ tài khoản.',
        );
      }
      if (res.status === 429) {
        throw new IdentityVaultHttpError(
          429,
          backendMessage || 'Bạn đã vượt quá giới hạn lượt xem CCCD trong giờ.',
        );
      }
      if (res.status === 403) {
        throw new IdentityVaultHttpError(
          403,
          backendMessage || 'Không được cấp quyền xem ảnh CCCD trong giai đoạn hiện tại.',
        );
      }
      throw new IdentityVaultHttpError(
        res.status,
        backendMessage || `Không thể tải ảnh CCCD bảo mật (HTTP ${res.status}).`,
      );
    }

    const arrayBuffer = await res.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    return `data:${contentType};base64,${uint8ArrayToBase64(bytes)}`;
  },
};
