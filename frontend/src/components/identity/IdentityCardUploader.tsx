import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Lock,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  IDENTITY_OCR_STATUS_LABELS,
  identityService,
  type IdentityDocumentSummary,
  type IdentityPurpose,
} from '../../services/identityService';

interface IdentityCardUploaderProps {
  isOpen?: boolean;
  asModal?: boolean;
  purpose: IdentityPurpose;
  contextId: string;
  retentionLabel: string;
  existingSummary?: IdentityDocumentSummary | null;
  onUploaded: (summary: IdentityDocumentSummary) => void;
  onClose?: () => void;
}

export const IdentityCardUploader: React.FC<IdentityCardUploaderProps> = ({
  isOpen = true,
  asModal = false,
  purpose,
  contextId,
  retentionLabel,
  existingSummary,
  onUploaded,
  onClose,
}) => {
  const [frontFile, setFrontFile] = useState<File | null>(null);
  const [backFile, setBackFile] = useState<File | null>(null);
  const [frontPreview, setFrontPreview] = useState<string | null>(null);
  const [backPreview, setBackPreview] = useState<string | null>(null);
  const [consentAccepted, setConsentAccepted] = useState<boolean>(
    Boolean(existingSummary?.consentAccepted),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<IdentityDocumentSummary | null>(
    null,
  );

  useEffect(() => {
    if (!frontFile) {
      setFrontPreview(null);
      return;
    }
    const url = URL.createObjectURL(frontFile);
    setFrontPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [frontFile]);

  useEffect(() => {
    if (!backFile) {
      setBackPreview(null);
      return;
    }
    const url = URL.createObjectURL(backFile);
    setBackPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [backFile]);

  if (asModal && !isOpen) return null;

  const canSubmit =
    Boolean(frontFile) && consentAccepted && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!frontFile) {
      setError('Vui lòng chọn hoặc chụp ảnh mặt trước CCCD.');
      return;
    }
    if (!consentAccepted) {
      setError(
        'Vui lòng đồng ý với chính sách mã hóa & lưu trữ ngắn hạn theo Nghị định 13/2023/NĐ-CP.',
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const summary = await identityService.uploadDocument({
        purpose,
        contextId,
        frontFile,
        backFile,
        consentAccepted: true,
        consentVersion: 'nd13-2023-identity-v1',
      });
      setOcrResult(summary);
      onUploaded(summary);
      if (asModal && onClose) {
        onClose();
      }
    } catch (err: any) {
      const raw = String(err?.response?.data?.message || err?.message || '');
      setError(
        raw ||
          'Không thể lưu CCCD lúc này. Vui lòng chọn ảnh JPG/PNG/WEBP rõ nét và thử lại.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const ocrMeta = ocrResult
    ? IDENTITY_OCR_STATUS_LABELS[ocrResult.ocrStatus] ||
      IDENTITY_OCR_STATUS_LABELS.NEEDS_MANUAL_REVIEW
    : null;

  const body = (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      style={{
        background: '#FFFFFF',
        borderRadius: 18,
        border: '1px solid #EFE9E1',
        padding: 22,
        width: '100%',
        maxWidth: 560,
        boxShadow: asModal ? '0 24px 60px rgba(15, 23, 42, 0.25)' : 'none',
        color: '#1F2937',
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
            <h3 style={{ margin: 0, fontSize: 17, fontWeight: 800, color: '#111827' }}>
              Xác thực CCCD bảo mật TàGo Vault
            </h3>
            <p style={{ margin: '2px 0 0', fontSize: 12.5, color: '#6B7280' }}>
              Chụp/tải ảnh 2 mặt CCCD để đối soát đơn thuê hợp lệ
            </p>
          </div>
        </div>
        {asModal && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            style={{
              width: 32,
              height: 32,
              borderRadius: 999,
              border: '1px solid #E5E7EB',
              background: '#F9FAFB',
              color: '#4B5563',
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

      {/* Security Badges Strip */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 6,
          padding: '10px 12px',
          borderRadius: 12,
          background: '#F8FAFC',
          border: '1px solid #E2E8F0',
          marginBottom: 14,
          fontSize: 11.5,
          color: '#334155',
        }}
      >
        <span
          style={{
            background: '#ECFDF5',
            color: '#065F46',
            padding: '3px 8px',
            borderRadius: 999,
            fontWeight: 600,
          }}
        >
          🔒 AES-256-GCM (KEK/DEK)
        </span>
        <span
          style={{
            background: '#EFF6FF',
            color: '#1E40AF',
            padding: '3px 8px',
            borderRadius: 999,
            fontWeight: 600,
          }}
        >
          🧹 Tự xóa EXIF GPS
        </span>
        <span
          style={{
            background: '#FFF7ED',
            color: '#9A3412',
            padding: '3px 8px',
            borderRadius: 999,
            fontWeight: 600,
          }}
        >
          ⏱ Tự xóa sau {retentionLabel}
        </span>
      </div>

      {/* Dropzones */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 12,
          marginBottom: 14,
        }}
      >
        <label
          style={{
            position: 'relative',
            height: 152,
            borderRadius: 12,
            border: frontPreview ? '1.5px solid #8E1B2E' : '1.5px dashed #CBD5E1',
            background: '#FCFAF8',
            cursor: 'pointer',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              if (f) {
                setFrontFile(f);
                setError(null);
              }
            }}
          />
          {frontPreview ? (
            <>
              <img
                src={frontPreview}
                alt="CCCD mặt trước"
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <span
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  background: 'rgba(17,24,39,0.75)',
                  color: '#FFFFFF',
                  fontSize: 11,
                  fontWeight: 600,
                  textAlign: 'center',
                  padding: '4px 6px',
                }}
              >
                ✓ Mặt trước • Bấm để đổi
              </span>
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: 12 }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background: '#FFF1F2',
                  color: '#8E1B2E',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 8px',
                }}
              >
                <Camera size={18} />
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#1F2937' }}>
                Mặt trước CCCD <span style={{ color: '#E11D48' }}>*</span>
              </div>
              <div style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                Chạm để chụp / chọn ảnh
              </div>
            </div>
          )}
        </label>

        <label
          style={{
            position: 'relative',
            height: 152,
            borderRadius: 12,
            border: backPreview ? '1.5px solid #8E1B2E' : '1.5px dashed #CBD5E1',
            background: '#FCFAF8',
            cursor: 'pointer',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              if (f) {
                setBackFile(f);
                setError(null);
              }
            }}
          />
          {backPreview ? (
            <>
              <img
                src={backPreview}
                alt="CCCD mặt sau"
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <span
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: 0,
                  right: 0,
                  background: 'rgba(17,24,39,0.75)',
                  color: '#FFFFFF',
                  fontSize: 11,
                  fontWeight: 600,
                  textAlign: 'center',
                  padding: '4px 6px',
                }}
              >
                ✓ Mặt sau • Bấm để đổi
              </span>
            </>
          ) : (
            <div style={{ textAlign: 'center', padding: 12 }}>
              <div
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: '50%',
                  background: '#F3EFEA',
                  color: '#6B7280',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 8px',
                }}
              >
                <Camera size={18} />
              </div>
              <div style={{ fontSize: 12.5, fontWeight: 700, color: '#1F2937' }}>
                Mặt sau CCCD
              </div>
              <div style={{ fontSize: 11, color: '#6B7280', marginTop: 2 }}>
                Khuyến nghị bổ sung đủ 2 mặt
              </div>
            </div>
          )}
        </label>
      </div>

      {/* Explicit Consent Checkbox (NĐ 13/2023) */}
      <label
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 10,
          padding: '10px 12px',
          borderRadius: 10,
          background: '#F0FDF4',
          border: '1px solid #BBF7D0',
          fontSize: 12,
          lineHeight: 1.5,
          color: '#166534',
          cursor: 'pointer',
          marginBottom: 14,
        }}
      >
        <input
          type="checkbox"
          checked={consentAccepted}
          onChange={(e) => setConsentAccepted(e.target.checked)}
          style={{ marginTop: 3, accentColor: '#8E1B2E' }}
        />
        <span>
          Tôi đồng ý cho TàGo mã hóa AES-256-GCM, xóa dữ liệu EXIF, đóng watermark
          chống rò rỉ và <strong>tự động xóa ảnh CCCD gốc sau {retentionLabel}</strong>{' '}
          theo Nghị định 13/2023/NĐ-CP. Mọi lượt mở xem đều được ghi Audit Log.
        </span>
      </label>

      {ocrResult && ocrMeta && (
        <div
          style={{
            padding: '10px 12px',
            borderRadius: 10,
            background: ocrMeta.bg,
            border: `1px solid ${ocrMeta.border}`,
            color: ocrMeta.color,
            fontSize: 12,
            marginBottom: 12,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
          }}
        >
          <CheckCircle2 size={16} />
          <span>
            <strong>{ocrMeta.label}</strong>
            {ocrResult.idNumberMasked ? ` • Số đã che: ${ocrResult.idNumberMasked}` : ''}
          </span>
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

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
        {asModal && onClose && (
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '9px 16px',
              borderRadius: 10,
              border: '1px solid #D1D5DB',
              background: '#FFFFFF',
              color: '#374151',
              fontSize: 13,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Hủy
          </button>
        )}
        <button
          type="submit"
          disabled={!canSubmit}
          style={{
            padding: '9px 18px',
            borderRadius: 10,
            border: 'none',
            background: canSubmit ? '#8E1B2E' : '#CBD5E1',
            color: '#FFFFFF',
            fontSize: 13,
            fontWeight: 700,
            cursor: canSubmit ? 'pointer' : 'not-allowed',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          {submitting ? (
            <>
              <Lock size={15} />
              <span>Đang mã hóa & tải lên...</span>
            </>
          ) : (
            <>
              <Upload size={15} />
              <span>Lưu CCCD an toàn</span>
            </>
          )}
        </button>
      </div>
    </form>
  );

  if (!asModal) return body;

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
        if (e.target === e.currentTarget && !submitting && onClose) onClose();
      }}
    >
      {body}
    </div>
  );
};
