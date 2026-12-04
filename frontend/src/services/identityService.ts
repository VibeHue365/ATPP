import { httpClient } from './httpClient';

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

export interface IdentityChainVerificationResult {
  valid: boolean;
  checkedCount: number;
  brokenAtId: string | null;
  checkedAt: string;
}

export interface AdminIdentityOverview {
  documents: {
    total: number;
    active: number;
    legalHold: number;
    purged: number;
    bookingHandover: number;
    providerKyc: number;
  };
  audit: {
    totalLogs: number;
    viewGrantedCount: number;
    viewDeniedCount: number;
    last24hDeniedCount: number;
    purgedAutoCount: number;
    purgedByUserCount: number;
  };
  policy: {
    bookingRetentionHours: number;
    kycRetentionHours: number;
    hourlyViewLimit: number;
    activeKeyId: string;
    encryptionAlgorithm: string;
  };
}

export interface AdminIdentityDocumentRow {
  documentId: string;
  purpose: IdentityPurpose;
  contextId: string;
  contextCode: string | null;
  fullName: string | null;
  idNumberMasked: string | null;
  ocrStatus: IdentityOcrSummaryStatus;
  encryptionAlgorithm: string;
  encryptionKeyId: string | null;
  hasFrontImage: boolean;
  hasBackImage: boolean;
  consentAccepted: boolean;
  consentVersion: string | null;
  consentedAt: string | null;
  retention: {
    status: IdentityRetentionStatus;
    expiresAt: string | null;
    remainingSeconds: number | null;
    legalHoldReason: string | null;
    purgedAt: string | null;
    purgeReason: string | null;
  };
  createdAt: string | null;
  updatedAt: string | null;
}

export interface AdminIdentityAuditLogRow {
  id: string;
  documentId: string | null;
  ownerUserId: string | null;
  actorUserId: string | null;
  actorRole: string;
  actorLabel: string | null;
  action: string;
  purpose: IdentityPurpose;
  contextId: string;
  side: 'front' | 'back' | null;
  reason: string | null;
  denialReason: string | null;
  watermarkApplied: boolean;
  ipAddress: string | null;
  prevHash: string;
  entryHash: string;
  createdAt: string;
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

export const IDENTITY_OCR_STATUS_LABELS: Record<
  IdentityOcrSummaryStatus | string,
  { label: string; bg: string; color: string; border: string }
> = {
  OCR_PASSED: {
    label: 'OCR đạt chất lượng',
    bg: '#ECFDF3',
    color: '#065F46',
    border: '#A7F3D0',
  },
  NEEDS_MANUAL_REVIEW: {
    label: 'Cần đối chiếu thủ công',
    bg: '#FFFBEB',
    color: '#92400E',
    border: '#FDE68A',
  },
  OCR_FAILED: {
    label: 'Ảnh mờ / thiếu thông tin',
    bg: '#FEF2F2',
    color: '#991B1B',
    border: '#FECACA',
  },
  NOT_STARTED: {
    label: 'Chưa kiểm tra OCR',
    bg: '#F8FAFC',
    color: '#475569',
    border: '#E2E8F0',
  },
};

export function formatIdentityRemaining(remainingSeconds?: number | null): string {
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

export const identityService = {
  uploadDocument: async (params: {
    purpose: IdentityPurpose;
    contextId: string;
    frontFile?: File | null;
    backFile?: File | null;
    consentAccepted: boolean;
    consentVersion?: string;
    fullName?: string;
    notes?: string;
  }): Promise<IdentityDocumentSummary> => {
    const formData = new FormData();
    formData.append('purpose', params.purpose);
    formData.append('contextId', params.contextId);
    formData.append('consentAccepted', String(params.consentAccepted));
    if (params.consentVersion) {
      formData.append('consentVersion', params.consentVersion);
    }
    if (params.fullName?.trim()) {
      formData.append('fullName', params.fullName.trim());
    }
    if (params.notes?.trim()) {
      formData.append('notes', params.notes.trim());
    }
    if (params.frontFile) {
      formData.append('front', params.frontFile);
    }
    if (params.backFile) {
      formData.append('back', params.backFile);
    }
    return httpClient.post<IdentityDocumentSummary>(
      '/api/identity/documents',
      formData,
    );
  },

  getByContext: async (
    purpose: IdentityPurpose,
    contextId: string,
  ): Promise<IdentityDocumentSummary | null> => {
    return httpClient.get<IdentityDocumentSummary | null>(
      `/api/identity/documents/context/${purpose}/${encodeURIComponent(contextId)}`,
    );
  },

  fetchSecureImageBlob: async (
    documentId: string,
    side: 'front' | 'back',
    reason?: string,
  ): Promise<Blob> => {
    const qs = reason ? `?reason=${encodeURIComponent(reason)}` : '';
    return httpClient.getBlob(
      `/api/identity/documents/${encodeURIComponent(documentId)}/image/${side}${qs}`,
    );
  },

  getAuditLogs: async (
    documentId: string,
  ): Promise<IdentityAuditLogEntry[]> => {
    return httpClient.get<IdentityAuditLogEntry[]>(
      `/api/identity/documents/${encodeURIComponent(documentId)}/audit-logs`,
    );
  },

  purgeEarly: async (
    documentId: string,
  ): Promise<{ success: boolean; message?: string }> => {
    return httpClient.delete<{ success: boolean; message?: string }>(
      `/api/identity/documents/${encodeURIComponent(documentId)}`,
    );
  },

  adminGetOverview: async (): Promise<AdminIdentityOverview> => {
    return httpClient.get<AdminIdentityOverview>('/api/admin/identity/overview');
  },

  adminListDocuments: async (params?: {
    purpose?: string;
    retentionStatus?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) => {
    const search = new URLSearchParams();
    if (params?.purpose) search.set('purpose', params.purpose);
    if (params?.retentionStatus) search.set('retentionStatus', params.retentionStatus);
    if (params?.search?.trim()) search.set('search', params.search.trim());
    if (params?.page) search.set('page', String(params.page));
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return httpClient.get<{
      items: AdminIdentityDocumentRow[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/admin/identity/documents${qs ? `?${qs}` : ''}`);
  },

  adminListAuditLogs: async (params?: {
    purpose?: string;
    contextId?: string;
    action?: string;
    actorRole?: string;
    page?: number;
    limit?: number;
  }) => {
    const search = new URLSearchParams();
    if (params?.purpose) search.set('purpose', params.purpose);
    if (params?.contextId) search.set('contextId', params.contextId);
    if (params?.action) search.set('action', params.action);
    if (params?.actorRole) search.set('actorRole', params.actorRole);
    if (params?.page) search.set('page', String(params.page));
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    return httpClient.get<{
      items: AdminIdentityAuditLogRow[];
      total: number;
      page: number;
      limit: number;
    }>(`/api/admin/identity/audit-logs${qs ? `?${qs}` : ''}`);
  },

  adminVerifyAuditChain: async (): Promise<IdentityChainVerificationResult> => {
    return httpClient.get<IdentityChainVerificationResult>(
      '/api/admin/identity/audit-logs/verify-chain',
    );
  },

  adminRunRetentionNow: async (): Promise<{
    checked: number;
    purgedCount: number;
    legalHoldCount: number;
  }> => {
    return httpClient.post('/api/admin/identity/retention/run-now', {});
  },
};
