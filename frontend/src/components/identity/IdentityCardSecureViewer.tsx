import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Eye,
  EyeOff,
  History,
  Lock,
  Maximize2,
  Minimize2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import Swal from 'sweetalert2';
import {
  formatIdentityRemaining,
  IDENTITY_AUDIT_ACTION_LABELS,
  IDENTITY_OCR_STATUS_LABELS,
  identityService,
  type IdentityAuditLogEntry,
  type IdentityDocumentSummary,
  type IdentityPurpose,
} from '../../services/identityService';
import { httpClient } from '../../services/httpClient';
import { SecureIdentityCanvas } from './SecureIdentityCanvas';

interface IdentityCardSecureViewerProps {
  isOpen?: boolean;
  asModal?: boolean;
  purpose: IdentityPurpose;
  contextId: string;
  viewerRole: 'CUSTOMER' | 'PROVIDER' | 'ADMIN';
  adminReason?: string;
  onClose?: () => void;
  onPurged?: () => void;
}

const ADMIN_REASONS = [
  { value: 'KYC_REVIEW', label: 'Thẩm định hồ sơ Đối tác' },
  { value: 'DISPUTE_INVESTIGATION', label: 'Xử lý tranh chấp đơn thuê' },
  { value: 'LOST_ITEM_HANDLING', label: 'Xử lý mất trang phục (Lost Item)' },
  { value: 'AUDIT_CHECK', label: 'Kiểm tra nhật ký an toàn' },
];

const OCR_WARNING_LABELS: Record<string, string> = {
  OCR_SERVICE_UNAVAILABLE: 'Dịch vụ OCR tự động tạm ngoại tuyến — đối chiếu trực tiếp bằng mắt',
  OCR_SERVICE_UNCONFIGURED: 'Chưa bật máy chủ OCR — đối chiếu trực tiếp bằng mắt',
  OCR_ID_NUMBER_NOT_FOUND: 'Chưa nhận diện rõ 12 số CCCD từ ảnh',
  OCR_TEXT_EMPTY: 'Không đọc được chữ từ ảnh',
  OWNER_NAME_MISMATCH: 'Họ tên trên CCCD chưa khớp tên tài khoản/đơn hàng',
  OWNER_NAME_UNCERTAIN: 'Cần xác nhận lại họ tên trên thẻ CCCD',
  OCR_LOW_CONFIDENCE: 'Độ tin cậy OCR thấp — cần kiểm tra kỹ',
  IMAGE_BLURRY: 'Ảnh hơi mờ hoặc rung tay',
  IMAGE_TOO_DARK: 'Ảnh thiếu sáng',
  IMAGE_TOO_BRIGHT: 'Ảnh bị chói/lóa sáng',
  IMAGE_LOW_CONTRAST: 'Độ tương phản ảnh thấp',
  ID_NUMBER_INCONSISTENT: 'Cấu trúc số CCCD chưa chuẩn',
};

export const IdentityCardSecureViewer: React.FC<IdentityCardSecureViewerProps> = ({
  isOpen = true,
  asModal = false,
  purpose,
  contextId,
  viewerRole,
  adminReason: defaultAdminReason = 'KYC_REVIEW',
  onClose,
  onPurged,
}) => {
  const [summary, setSummary] = useState<IdentityDocumentSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [revealed, setRevealed] = useState(false);
  const [loadingImages, setLoadingImages] = useState(false);
  const [frontBlob, setFrontBlob] = useState<Blob | null>(null);
  const [backBlob, setBackBlob] = useState<Blob | null>(null);
  const [zoomedSide, setZoomedSide] = useState<'front' | 'back' | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [selectedReason, setSelectedReason] = useState(defaultAdminReason);

  const [showLogs, setShowLogs] = useState(false);
  const [auditLogs, setAuditLogs] = useState<IdentityAuditLogEntry[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [purging, setPurging] = useState(false);

  const clearBlobs = () => {
    setFrontBlob(null);
    setBackBlob(null);
    setZoomedSide(null);
  };

  useEffect(() => {
    return () => {
      clearBlobs();
    };
  }, []);

  useEffect(() => {
    if (!revealed) return;
    const handleVisibilityChange = () => {
      if (document.hidden) {
        setRevealed(false);
        setSecondsLeft(0);
        clearBlobs();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [revealed]);

  useEffect(() => {
    if (asModal && !isOpen) {
      clearBlobs();
      setRevealed(false);
      setSecondsLeft(0);
      return;
    }
    let active = true;
    setLoadingSummary(true);
    setError(null);

    const load = async () => {
      try {
        const res = await identityService.getByContext(purpose, contextId);
        if (!active) return;
        if (res) {
          setSummary(res);
          return;
        }
        // Fallback for historical pre-migration bookings
        if (purpose === 'BOOKING_HANDOVER') {
          const legacy: any = await httpClient
            .get(`/api/bookings/${encodeURIComponent(contextId)}/customer-identity`)
            .catch(() => null);
          if (active && legacy) {
            setSummary({
              documentId: legacy.identityDocumentId ?? null,
              hasIdentityCard: Boolean(legacy.hasIdentityCard),
              purpose: 'BOOKING_HANDOVER',
              contextId,
              contextCode: null,
              hasFrontImage: Boolean(legacy.hasFrontImage),
              hasBackImage: Boolean(legacy.hasBackImage),
              idNumberMasked: legacy.idNumberMasked ?? null,
              fullName: legacy.fullName ?? null,
              ocrStatus: 'NEEDS_MANUAL_REVIEW',
              ocrConfidence: null,
              ocrWarnings: [],
              consentAccepted: true,
              consentVersion: 'legacy',
              consentedAt: legacy.capturedAt ?? null,
              encryptionAlgorithm: 'AES-256-GCM',
              encryptionKeyId: null,
              retention: {
                status: legacy.purgedAt ? 'PURGED' : 'ACTIVE',
                expiresAt: null,
                remainingSeconds: null,
                legalHoldReason: null,
                purgedAt: legacy.purgedAt ?? null,
                purgeReason: legacy.purgeReason ?? null,
              },
              canViewImages: Boolean(legacy.hasIdentityCard && !legacy.purgedAt),
              canPurgeEarly: false,
              capturedAt: legacy.capturedAt ?? null,
              capturedBy: legacy.capturedBy ?? null,
              notes: legacy.notes ?? null,
              frontUrl: legacy.frontUrl ?? null,
              backUrl: legacy.backUrl ?? null,
            });
          } else if (active) {
            setSummary(null);
          }
        } else {
          setSummary(null);
        }
      } catch (err: any) {
        if (active) {
          setError(
            err?.response?.data?.message ||
              err?.message ||
              'Không thể tải thông tin CCCD.',
          );
        }
      } finally {
        if (active) setLoadingSummary(false);
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [purpose, contextId, asModal, isOpen]);

  useEffect(() => {
    if (!revealed || secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRevealed(false);
          clearBlobs();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [revealed, secondsLeft]);

  if (asModal && !isOpen) return null;

  const handleReveal = async () => {
    if (!summary) return;
    if (revealed) {
      setRevealed(false);
      setSecondsLeft(0);
      clearBlobs();
      return;
    }

    setLoadingImages(true);
    setError(null);
    try {
      const reasonParam = viewerRole === 'ADMIN' ? selectedReason : undefined;
      let nextFront: Blob | null = null;
      let nextBack: Blob | null = null;

      if (summary.hasFrontImage) {
        nextFront = summary.documentId
          ? await identityService.fetchSecureImageBlob(
              summary.documentId,
              'front',
              reasonParam,
            )
          : await httpClient.getBlob(
              `/api/bookings/${encodeURIComponent(contextId)}/customer-identity/image/front`,
            );
      }
      if (summary.hasBackImage) {
        nextBack = summary.documentId
          ? await identityService.fetchSecureImageBlob(
              summary.documentId,
              'back',
              reasonParam,
            )
          : await httpClient.getBlob(
              `/api/bookings/${encodeURIComponent(contextId)}/customer-identity/image/back`,
            );
      }

      clearBlobs();
      setFrontBlob(nextFront);
      setBackBlob(nextBack);
      setRevealed(true);
      setSecondsLeft(30);
    } catch (err: any) {
      if (err?.status === 410) {
        setError(
          'Ảnh CCCD gốc đã được tự động xóa theo chính sách lưu trữ ngắn hạn. Chỉ giữ dữ liệu đối soát đã che & dấu vết HMAC.',
        );
      } else {
        setError(
          err?.response?.data?.message ||
            err?.message ||
            'Bạn không có quyền hoặc đã hết thời hạn xem ảnh CCCD.',
        );
      }
    } finally {
      setLoadingImages(false);
    }
  };

  const handleToggleAuditLogs = async () => {
    if (!summary?.documentId) return;
    const next = !showLogs;
    setShowLogs(next);
    if (!next) return;

    setLoadingLogs(true);
    try {
      const logs = await identityService.getAuditLogs(summary.documentId);
      setAuditLogs(Array.isArray(logs) ? logs : []);
    } catch (err: any) {
      setError(err?.message || 'Không thể tải nhật ký truy cập CCCD.');
    } finally {
      setLoadingLogs(false);
    }
  };

  const handlePurgeEarly = async () => {
    if (!summary?.documentId) return;
    const confirm = await Swal.fire({
      icon: 'warning',
      title: 'Xóa vĩnh viễn ảnh CCCD?',
      text: 'Ảnh CCCD gốc sẽ bị xóa vĩnh viễn khỏi hệ thống và không thể khôi phục.',
      showCancelButton: true,
      confirmButtonText: 'Xóa vĩnh viễn',
      cancelButtonText: 'Hủy',
      confirmButtonColor: '#B91C1C',
    });
    if (!confirm.isConfirmed) return;

    setPurging(true);
    try {
      await identityService.purgeEarly(summary.documentId);
      clearBlobs();
      setRevealed(false);
      const refreshed = await identityService.getByContext(purpose, contextId);
      setSummary(refreshed);
      onPurged?.();
    } catch (err: any) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          'Chưa thể xóa ảnh CCCD lúc này.',
      );
    } finally {
      setPurging(false);
    }
  };

  const ocrMeta = summary
    ? IDENTITY_OCR_STATUS_LABELS[summary.ocrStatus] ||
      IDENTITY_OCR_STATUS_LABELS.NEEDS_MANUAL_REVIEW
    : null;
  const isPurged = summary?.retention?.status === 'PURGED';
  const isLegalHold = summary?.retention?.status === 'LEGAL_HOLD';

  const card = (
    <div
      style={{
        background: '#FFFFFF',
        borderRadius: 18,
        border: '1px solid #E2E8F0',
        padding: 22,
        width: '100%',
        maxWidth: 700,
        boxShadow: asModal ? '0 24px 60px rgba(15, 23, 42, 0.25)' : 'none',
        color: '#0F172A',
        maxHeight: asModal ? '90vh' : undefined,
        overflowY: asModal ? 'auto' : undefined,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              background: '#FFF1F2',
              color: '#8E1B2E',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ShieldCheck size={21} />
          </div>
          <div>
            <h3 style={{ margin: 0, fontSize: 16.5, fontWeight: 800 }}>
              {viewerRole === 'ADMIN'
                ? 'Hồ sơ đối soát CCCD (Mã hóa AES-256-GCM)'
                : 'Thông tin CCCD đối chiếu'}
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: '#64748B' }}>
              {viewerRole === 'ADMIN'
                ? 'Ảnh đóng watermark định danh người xem & vẽ qua Canvas bảo mật (không tạo link tải)'
                : 'Chỉ hiển thị trực tiếp để đối chiếu và không hỗ trợ tải xuống'}
            </p>
          </div>
        </div>
        {asModal && onClose && (
          <button
            type="button"
            onClick={() => {
              clearBlobs();
              onClose();
            }}
            aria-label="Đóng"
            style={{
              width: 32,
              height: 32,
              borderRadius: 999,
              border: '1px solid #E2E8F0',
              background: '#F8FAFC',
              color: '#475569',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={16} />
          </button>
        )}
      </div>

      {loadingSummary ? (
        <div style={{ padding: 24, textAlign: 'center', color: '#64748B', fontSize: 13 }}>
          Đang tải trạng thái hồ sơ CCCD bảo mật...
        </div>
      ) : !summary ? (
        <div style={{ padding: 20, textAlign: 'center', color: '#64748B', fontSize: 13 }}>
          Chưa có hồ sơ CCCD cho mục này.
        </div>
      ) : (
        <>
          {/* Metadata & Retention Banner */}
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 12,
              background: '#F8FAFC',
              border: '1px solid #E2E8F0',
              display: 'grid',
              gap: 6,
              fontSize: 12.5,
              marginBottom: 14,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <span>
                <strong>Họ tên:</strong> {summary.fullName || 'Chưa trích xuất'}
              </span>
              {summary.idNumberMasked && (
                <span>
                  • <strong>Số CCCD:</strong> {summary.idNumberMasked}
                </span>
              )}
              {ocrMeta && (
                <span
                  style={{
                    background: ocrMeta.bg,
                    color: ocrMeta.color,
                    border: `1px solid ${ocrMeta.border}`,
                    padding: '2px 8px',
                    borderRadius: 999,
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {ocrMeta.label}
                </span>
              )}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                color: isPurged ? '#6B7280' : isLegalHold ? '#B45309' : '#059669',
                fontWeight: 600,
                fontSize: 12,
              }}
            >
              <Clock size={14} />
              <span>
                {isPurged
                  ? `Đã tự động xóa & hủy khóa giải mã (${
                      summary.retention.purgedAt
                        ? new Date(summary.retention.purgedAt).toLocaleString('vi-VN')
                        : ''
                    })`
                  : isLegalHold
                    ? `Đang bảo lưu phục vụ tranh chấp: ${summary.retention.legalHoldReason || 'LEGAL HOLD'}`
                    : formatIdentityRemaining(summary.retention.remainingSeconds)}
              </span>
            </div>

            {summary.ocrWarnings && summary.ocrWarnings.length > 0 && !isPurged && (
              <div
                style={{
                  marginTop: 2,
                  padding: '6px 9px',
                  borderRadius: 8,
                  background: '#FFFBEB',
                  border: '1px solid #FDE68A',
                  color: '#92400E',
                  fontSize: 11.5,
                  lineHeight: 1.45,
                }}
              >
                {summary.ocrWarnings
                  .map((code) => OCR_WARNING_LABELS[code] || code)
                  .join(' • ')}
              </div>
            )}
          </div>

          {viewerRole === 'ADMIN' && !isPurged && summary.canViewImages && (
            <div style={{ marginBottom: 12 }}>
              <label
                style={{
                  display: 'block',
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: '#475569',
                  marginBottom: 4,
                }}
              >
                Lý do mở xem (bắt buộc ghi vào Audit Log):
              </label>
              <select
                value={selectedReason}
                onChange={(e) => setSelectedReason(e.target.value)}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  borderRadius: 8,
                  border: '1px solid #CBD5E1',
                  fontSize: 12.5,
                }}
              >
                {ADMIN_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {error && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 12px',
                borderRadius: 10,
                background: '#FEF2F2',
                border: '1px solid #FECACA',
                color: '#991B1B',
                fontSize: 12.5,
                marginBottom: 12,
              }}
            >
              <AlertTriangle size={16} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </div>
          )}

          {/* Secure Image Stage */}
          {isPurged ? (
            <div
              style={{
                padding: 18,
                borderRadius: 12,
                background: '#F9FAFB',
                border: '1px dashed #CBD5E1',
                textAlign: 'center',
                fontSize: 12.5,
                color: '#475569',
                marginBottom: 14,
              }}
            >
              <Lock size={22} style={{ margin: '0 auto 6px', color: '#64748B' }} />
              {viewerRole === 'ADMIN'
                ? 'Ảnh CCCD gốc đã được tự động xóa vật lý và hủy khóa giải mã (Crypto-shredding). Chỉ thông tin đã che và lịch sử Audit Log được lưu lại để đối chiếu.'
                : 'Ảnh CCCD gốc đã được xóa khỏi hệ thống theo chính sách bảo mật. Chỉ giữ lại số đã che và lịch sử đối chiếu.'}
            </div>
          ) : (
            <div style={{ marginBottom: 14 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: 10,
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 12, color: '#64748B' }}>
                  {revealed
                    ? `Đang hiển thị • Tự động che lại sau ${secondsLeft}s`
                    : 'Ảnh đang được khóa & làm mờ mặc định'}
                </span>
                {summary.canViewImages && (
                  <button
                    type="button"
                    disabled={loadingImages}
                    onClick={() => void handleReveal()}
                    style={{
                      padding: '7px 12px',
                      borderRadius: 8,
                      border: '1px solid #FECDD3',
                      background: revealed ? '#F1F5F9' : '#FFF1F2',
                      color: revealed ? '#334155' : '#8E1B2E',
                      fontSize: 12,
                      fontWeight: 700,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    {revealed ? <EyeOff size={14} /> : <Eye size={14} />}
                    <span>
                      {loadingImages
                        ? 'Đang tải ảnh...'
                        : revealed
                          ? 'Che ảnh ngay'
                          : 'Xác nhận mở xem đối soát'}
                    </span>
                  </button>
                )}
              </div>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: zoomedSide ? '1fr' : 'repeat(auto-fit, minmax(260px, 1fr))',
                  gap: 12,
                }}
              >
                {[
                  { key: 'front' as const, label: 'Mặt trước CCCD', has: summary.hasFrontImage, blob: frontBlob },
                  { key: 'back' as const, label: 'Mặt sau CCCD', has: summary.hasBackImage, blob: backBlob },
                ]
                  .filter((side) => !zoomedSide || zoomedSide === side.key)
                  .map((side) => {
                    const isZoomed = zoomedSide === side.key;
                    return (
                      <div
                        key={side.label}
                        onContextMenu={(e) => e.preventDefault()}
                        onDragStart={(e) => e.preventDefault()}
                        style={{
                          borderRadius: 12,
                          overflow: 'hidden',
                          border: '1.5px solid #CBD5E1',
                          background: '#0F172A',
                          display: 'flex',
                          flexDirection: 'column',
                          userSelect: 'none',
                        }}
                      >
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            padding: '6px 10px',
                            background: '#1E293B',
                            color: '#F8FAFC',
                            fontSize: 11.5,
                            fontWeight: 700,
                          }}
                        >
                          <span>{side.label}</span>
                          {revealed && side.blob && (
                            <button
                              type="button"
                              onClick={() =>
                                setZoomedSide(isZoomed ? null : side.key)
                              }
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 4,
                                padding: '2px 7px',
                                borderRadius: 6,
                                border: '1px solid rgba(255,255,255,0.22)',
                                background: 'rgba(255,255,255,0.1)',
                                color: '#FFFFFF',
                                fontSize: 11,
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              {isZoomed ? (
                                <>
                                  <Minimize2 size={12} />
                                  <span>Thu gọn</span>
                                </>
                              ) : (
                                <>
                                  <Maximize2 size={12} />
                                  <span>Phóng to</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                        <div
                          style={{
                            position: 'relative',
                            height: isZoomed ? 360 : 215,
                            background: '#0F172A',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 6,
                          }}
                        >
                          {!side.has ? (
                            <span style={{ fontSize: 12, color: '#94A3B8' }}>
                              Không có {side.label.toLowerCase()}
                            </span>
                          ) : revealed && side.blob ? (
                            <SecureIdentityCanvas
                              blob={side.blob}
                              alt={side.label}
                            />
                          ) : (
                            <div
                              style={{
                                textAlign: 'center',
                                color: '#E2E8F0',
                                fontSize: 12,
                                padding: 12,
                              }}
                            >
                              <Lock size={22} style={{ margin: '0 auto 6px', color: '#F43F5E' }} />
                              <div style={{ fontWeight: 700 }}>Đã khóa bảo mật</div>
                              <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 2 }}>
                                Bấm &quot;Xác nhận mở xem đối soát&quot; để giải mã
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Action Footer: Audit Logs + Early Purge */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            {(viewerRole === 'CUSTOMER' || viewerRole === 'ADMIN') &&
            summary.documentId ? (
              <button
                type="button"
                onClick={() => void handleToggleAuditLogs()}
                style={{
                  padding: '7px 12px',
                  borderRadius: 8,
                  border: '1px solid #CBD5E1',
                  background: '#F8FAFC',
                  color: '#334155',
                  fontSize: 12,
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <History size={14} />
                <span>
                  {showLogs ? 'Ẩn nhật ký truy cập' : 'Xem nhật ký truy cập (Audit Log)'}
                </span>
              </button>
            ) : (
              <div />
            )}

            {summary.canPurgeEarly && summary.documentId && (
              <button
                type="button"
                disabled={purging}
                onClick={() => void handlePurgeEarly()}
                style={{
                  padding: '7px 12px',
                  borderRadius: 8,
                  border: '1px solid #FECACA',
                  background: '#FEF2F2',
                  color: '#B91C1C',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Trash2 size={14} />
                <span>{purging ? 'Đang xóa...' : 'Xóa sớm ảnh CCCD'}</span>
              </button>
            )}
          </div>

          {showLogs && (
            <div
              style={{
                marginTop: 12,
                padding: 12,
                borderRadius: 12,
                background: '#F8FAFC',
                border: '1px solid #E2E8F0',
                display: 'grid',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: '#0F172A' }}>
                Nhật ký truy cập & vòng đời (Hash-chained Audit Log)
              </div>
              {loadingLogs ? (
                <div style={{ fontSize: 12, color: '#64748B' }}>Đang tải nhật ký...</div>
              ) : auditLogs.length === 0 ? (
                <div style={{ fontSize: 12, color: '#64748B' }}>
                  Chưa ghi nhận lượt truy cập nào.
                </div>
              ) : (
                auditLogs.map((log) => (
                  <div
                    key={log.id}
                    style={{
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: '#FFFFFF',
                      border: '1px solid #E2E8F0',
                      fontSize: 11.5,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        fontWeight: 700,
                        color:
                          log.action === 'VIEW_DENIED' ? '#B91C1C' : '#0F172A',
                      }}
                    >
                      <span>
                        {IDENTITY_AUDIT_ACTION_LABELS[log.action] || log.action}
                        {log.side ? ` (${log.side === 'front' ? 'Mặt trước' : 'Mặt sau'})` : ''}
                      </span>
                      <span style={{ color: '#64748B', fontWeight: 500 }}>
                        {new Date(log.createdAt).toLocaleString('vi-VN')}
                      </span>
                    </div>
                    <div style={{ color: '#475569', marginTop: 2 }}>
                      Tác nhân: <strong>{log.actorRole}</strong>
                      {log.actorLabel ? ` (${log.actorLabel})` : ''}
                      {log.watermarkApplied ? ' • Đóng Watermark' : ''}
                      {log.ipAddress ? ` • IP ${log.ipAddress}` : ''}
                      {log.entryHashShort ? ` • #${log.entryHashShort}` : ''}
                    </div>
                    {log.denialReason && (
                      <div style={{ color: '#B91C1C', marginTop: 2 }}>
                        Lý do chặn: {log.denialReason}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}
    </div>
  );

  if (!asModal) return card;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1300,
        background: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) {
          clearBlobs();
          onClose();
        }
      }}
    >
      {card}
    </div>
  );
};
