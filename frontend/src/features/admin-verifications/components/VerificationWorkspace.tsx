import { useEffect, useMemo, useState } from 'react';
import { Search, ShieldCheck } from 'lucide-react';
import Swal from 'sweetalert2';
import { AdminReloadButton } from '../../../pages/admin/components/AdminReloadButton';
import { IdentityCardSecureViewer } from '../../../components/identity/IdentityCardSecureViewer';
import {
  identityService,
  type IdentityChainVerificationResult,
} from '../../../services/identityService';
import type { ProviderDocumentType } from '../../provider-verifications/types';
import {
  useAdminVerifications,
  type AdminVerificationActionResult,
} from '../hooks/useAdminVerifications';
import {
  currentDocumentVersion,
  documentLabels,
  ocrValue,
  type AdminReviewDecisionPayload,
  type AdminVerificationDetail,
} from '../types';
import { VerificationDocumentPreview } from './VerificationDocumentPreview';
import { getVerificationStatusMeta } from '../../../utils/bookingStatus';
import './verificationWorkspace.css';

import type { AdminVerificationStatus } from '../types';

const reviewPayload = (reason: string): AdminReviewDecisionPayload => ({ reason, note: reason });

const statusClass = (status: string) =>
  `admin-verification-status admin-verification-status--${status.toLowerCase()}`;

const verificationStatusLabel = (status: AdminVerificationStatus | string) =>
  getVerificationStatusMeta(status).label;

const ocrStatusLabels: Record<string, string> = {
  NOT_STARTED: 'Chưa chạy OCR',
  OCR_PROCESSING: 'Đang xử lý',
  OCR_PASSED: 'OCR đạt',
  OCR_FAILED: 'OCR thất bại',
  OCR_LOW_CONFIDENCE: 'Độ tin cậy thấp',
  MISMATCH_DETECTED: 'Cần đối chiếu',
  NEEDS_MANUAL_REVIEW: 'Cần kiểm tra thủ công',
};

const ocrStatusLabel = (status?: string) =>
  ocrStatusLabels[status ?? 'NOT_STARTED'] ?? status ?? 'Chưa chạy OCR';

const ocrSupportedTypes = new Set<ProviderDocumentType>([
  'IDENTITY_CARD_FRONT',
  'IDENTITY_CARD_BACK',
  'BUSINESS_LICENSE',
  'TAX_REGISTRATION',
  'PROFESSIONAL_CERTIFICATE',
]);

const adminWarningLabels: Record<string, string> = {
  IMAGE_TOO_DARK: 'Ảnh quá tối',
  IMAGE_TOO_BRIGHT: 'Ảnh quá sáng',
  IMAGE_LOW_CONTRAST: 'Độ tương phản thấp',
  IMAGE_BLURRY: 'Ảnh bị mờ',
  OCR_TEXT_EMPTY: 'Không đọc được chữ',
  OCR_ID_NUMBER_NOT_FOUND: 'Không thấy số định danh',
  OWNER_NAME_UNCERTAIN: 'Tên có sai lệch nhỏ',
  OWNER_NAME_MISMATCH: 'Tên không khớp',
  OCR_LOW_CONFIDENCE: 'Độ tin cậy thấp',
  ID_NUMBER_INCONSISTENT: 'Cấu trúc số định danh sai',
  OCR_HEARTBEAT_TIMEOUT: 'Hết thời gian chờ',
  PDF_OCR_REQUIRES_MANUAL_REVIEW: 'PDF cần duyệt thủ công',
};

const ocrNextActionLabel = (action?: string | null) => {
  const labels: Record<string, string> = {
    WAIT_FOR_OCR: 'Đang chờ kết quả OCR',
    UPLOAD_AGAIN: 'Cần tải lại tài liệu',
    READY_TO_SUBMIT: 'Sẵn sàng để duyệt',
    SUBMIT_WITH_MANUAL_REVIEW: 'Cần đối chiếu thủ công',
    RETRY_OCR: 'Hết thời gian chờ, cần chạy lại',
  };
  return action ? labels[action] ?? action : null;
};

const verificationFilters: Array<{ value: 'ALL' | AdminVerificationStatus; label: string }> = [
  { value: 'ALL', label: 'Tất cả trạng thái' },
  { value: 'SUBMITTED', label: verificationStatusLabel('SUBMITTED') },
  { value: 'UNDER_REVIEW', label: verificationStatusLabel('UNDER_REVIEW') },
  { value: 'NEEDS_CHANGES', label: verificationStatusLabel('NEEDS_CHANGES') },
  { value: 'APPROVED', label: verificationStatusLabel('APPROVED') },
  { value: 'REJECTED', label: verificationStatusLabel('REJECTED') },
];

type VerificationAction = (id: string) => Promise<AdminVerificationActionResult>;
type VerificationReviewAction = (
  id: string,
  payload: AdminReviewDecisionPayload,
) => Promise<AdminVerificationActionResult>;
type OcrAction = (
  id: string,
  type: ProviderDocumentType,
) => Promise<AdminVerificationActionResult>;

function VerificationDocuments({ detail, disabled, onRunOcr }: {
  detail: AdminVerificationDetail;
  disabled: boolean;
  onRunOcr: OcrAction;
}) {
  const [preview, setPreview] = useState<{
    type: ProviderDocumentType;
    versionNo: number;
    mimeType?: string;
  } | null>(null);

  return (
    <section className="admin-verification-documents">
      <h3>Tài liệu & kết quả OCR</h3>
      <div className="admin-verification-document-list">
        {(detail.documents ?? []).map((document) => {
          const version = currentDocumentVersion(document);
          const idNumber = ocrValue(version?.extractedFields?.idNumberMasked);
          const fullName = ocrValue(version?.extractedFields?.fullName);
          const canRunOcr = ocrSupportedTypes.has(document.documentType);
          const canRetryOcr = Boolean(version && version.ocrStatus !== 'OCR_PROCESSING');
          const confidence = typeof version?.ocrConfidence === 'number'
            ? `${Math.round(version.ocrConfidence * 100)}%`
            : null;
          const nextAction = ocrNextActionLabel(version?.ocr?.nextAction);

          return (
            <article className="admin-verification-document" key={document.documentType}>
              <button
                className="admin-verification-document__select"
                type="button"
                disabled={!version}
                onClick={() => {
                  if (!version) return;
                  setPreview({
                    type: document.documentType,
                    versionNo: version.versionNo,
                    mimeType: version.mimeType,
                  });
                }}
              >
                <strong>{documentLabels[document.documentType]}</strong>
                <span>
                  {idNumber
                    ? `Số CCCD: ${idNumber}`
                    : version?.originalFileName ?? 'Chưa có tệp tải lên'}
                </span>
                {fullName && (
                  <span style={{ fontSize: 11, color: '#047857', fontWeight: 600 }}>
                    Họ tên: {fullName}
                  </span>
                )}
              </button>
              <div className="admin-verification-document__meta">
                <span className={statusClass(version?.ocrStatus ?? 'NOT_STARTED')}>
                  {ocrStatusLabel(version?.ocrStatus)}
                </span>
                {confidence && <small className='admin-verification-document__confidence'>Tin cậy: {confidence}</small>}
                {version?.mismatchFlags && version.mismatchFlags.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                    {version.mismatchFlags.map((flag) => (
                      <span
                        key={flag}
                        style={{
                          fontSize: 10,
                          padding: '2px 6px',
                          borderRadius: 4,
                          backgroundColor: '#fffbeb',
                          color: '#b45309',
                          border: '1px solid #fef3c7',
                          fontWeight: 500,
                        }}
                      >
                        {adminWarningLabels[flag] || flag}
                      </span>
                    ))}
                  </div>
                )}
                {nextAction && <small className='admin-verification-document__next-action'>{nextAction}</small>}
                {canRunOcr && version && canRetryOcr && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void onRunOcr(detail.verificationId, document.documentType)}
                  >
                    Chạy OCR
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {preview && (
        <div className="admin-verification-preview">
          <VerificationDocumentPreview
            key={`${preview.type}-${preview.versionNo}`}
            verificationId={detail.verificationId}
            documentType={preview.type}
            versionNo={preview.versionNo}
            mimeType={preview.mimeType}
          />
        </div>
      )}
    </section>
  );
}

function VerificationDetail({
  detail,
  isSaving,
  onApprove,
  onClose,
  onReject,
  onRequestChanges,
  onRunOcr,
  onStartReview,
}: {
  detail: AdminVerificationDetail;
  isSaving: boolean;
  onApprove: VerificationReviewAction;
  onClose: () => void;
  onReject: VerificationReviewAction;
  onRequestChanges: VerificationReviewAction;
  onRunOcr: OcrAction;
  onStartReview: VerificationAction;
}) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [identityModalOpen, setIdentityModalOpen] = useState(false);
  const [chainResult, setChainResult] =
    useState<IdentityChainVerificationResult | null>(null);
  const [checkingChain, setCheckingChain] = useState(false);

  const handleVerifyChain = async () => {
    setCheckingChain(true);
    try {
      const res = await identityService.adminVerifyAuditChain();
      setChainResult(res);
    } catch {
      setChainResult({
        valid: false,
        checkedCount: 0,
        brokenAtId: 'NETWORK_ERROR',
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setCheckingChain(false);
    }
  };

  const execute = async (action: () => Promise<AdminVerificationActionResult>) => {
    setActionError(null);
    const result = await action();
    if (!result.ok) setActionError(result.message);
  };

  const askReason = async (title: string, fallback: string) => {
    const result = await Swal.fire({
      title,
      input: 'textarea',
      inputLabel: 'Lý do / nội dung phản hồi',
      inputValue: fallback,
      inputValidator: (value) => value.trim() ? undefined : 'Vui lòng nhập nội dung phản hồi.',
      showCancelButton: true,
      confirmButtonText: 'Xác nhận',
      cancelButtonText: 'Hủy',
    });

    return result.isConfirmed ? result.value.trim() : null;
  };

  const handleReviewAction = async (
    title: string,
    fallback: string,
    action: VerificationReviewAction,
  ) => {
    const reason = await askReason(title, fallback);
    if (reason) await execute(() => action(detail.verificationId, reviewPayload(reason)));
  };

  const handleApprove = async () => {
    const result = await Swal.fire({
      title: 'Phê duyệt hồ sơ đối tác?',
      text: 'Hệ thống sẽ cấp quyền đối tác và tự gửi thông báo phê duyệt.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonText: 'Phê duyệt hồ sơ',
      cancelButtonText: 'Quay lại',
    });

    if (result.isConfirmed) {
      await execute(() => onApprove(detail.verificationId, {}));
    }
  };
  const isReviewable = detail.status === 'SUBMITTED' || detail.status === 'UNDER_REVIEW';
  const attentionDocumentCount = (detail.documents ?? []).filter((document) => {
    const version = currentDocumentVersion(document);
    return version && ['OCR_FAILED', 'OCR_LOW_CONFIDENCE', 'MISMATCH_DETECTED', 'NEEDS_MANUAL_REVIEW'].includes(version.ocrStatus);
  }).length;
  const missingDocumentLabels = (detail.missingDocuments ?? [])
    .map((documentType) => documentLabels[documentType])
    .join(', ');

  return (
    <aside className="admin-verification-detail" aria-label="Chi tiết hồ sơ đối tác">
      <div className="admin-verification-detail__header">
        <div>
          <div className='admin-verification-detail__title'>
            <h2>{detail.businessProfile.businessName || 'Hồ sơ đối tác'}</h2>
            <span className={statusClass(detail.status)}>{verificationStatusLabel(detail.status)}</span>
          </div>
          <p>{detail.businessProfile.ownerName || 'Chưa có chủ sở hữu'}</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Đóng chi tiết hồ sơ">×</button>
      </div>

      <section className='admin-verification-review-summary' aria-label='Tóm tắt hồ sơ'>
        <div>
          <span>Tài liệu cần đối chiếu</span>
          <strong>{attentionDocumentCount}</strong>
        </div>
        <div>
          <span>Tài liệu còn thiếu</span>
          <strong>{detail.missingDocuments?.length ?? 0}</strong>
          {missingDocumentLabels && <small>{missingDocumentLabels}</small>}
        </div>
        <div>
          <span>Lần bổ sung</span>
          <strong>#{detail.verificationRevision ?? 1}</strong>
        </div>
      </section>

      <dl className="admin-verification-detail__info">
        <div><dt>Email</dt><dd>{detail.businessProfile.email || '—'}</dd></div>
        <div><dt>Điện thoại</dt><dd>{detail.businessProfile.phone || '—'}</dd></div>
        <div><dt>Địa chỉ</dt><dd>{[detail.businessProfile.address, detail.businessProfile.province].filter(Boolean).join(', ') || '—'}</dd></div>
      </dl>

      {actionError && <p className="admin-verification-error" role="alert">{actionError}</p>}

      <VerificationDocuments detail={detail} disabled={isSaving} onRunOcr={onRunOcr} />

      <section
        style={{
          marginTop: 12,
          padding: '12px 14px',
          borderRadius: 12,
          background: '#F8FAFC',
          border: '1px solid #E2E8F0',
          display: 'grid',
          gap: 8,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12.5,
              fontWeight: 700,
              color: '#0F172A',
            }}
          >
            <ShieldCheck size={15} color="#8E1B2E" />
            Bảo mật CCCD & Audit Hash Chain
          </span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setIdentityModalOpen(true)}
              style={{
                padding: '5px 10px',
                borderRadius: 8,
                border: '1px solid #FECDD3',
                background: '#FFF1F2',
                color: '#8E1B2E',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              Xem Vault & Audit Log
            </button>
            <button
              type="button"
              disabled={checkingChain}
              onClick={() => void handleVerifyChain()}
              style={{
                padding: '5px 10px',
                borderRadius: 8,
                border: '1px solid #CBD5E1',
                background: '#FFFFFF',
                color: '#334155',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {checkingChain ? 'Đang kiểm tra...' : 'Kiểm tra Hash Chain'}
            </button>
          </div>
        </div>
        {chainResult && (
          <div
            style={{
              fontSize: 11.5,
              padding: '6px 10px',
              borderRadius: 8,
              background: chainResult.valid ? '#ECFDF5' : '#FEF2F2',
              color: chainResult.valid ? '#065F46' : '#991B1B',
              border: `1px solid ${chainResult.valid ? '#A7F3D0' : '#FECACA'}`,
            }}
          >
            {chainResult.valid
              ? `✓ Chuỗi Audit Log toàn vẹn (${chainResult.checkedCount} bản ghi đã đối chiếu SHA-256).`
              : `⚠ Phát hiện sai lệch chuỗi tại ${chainResult.brokenAtId || 'N/A'}.`}
          </div>
        )}
      </section>

      <IdentityCardSecureViewer
        asModal
        isOpen={identityModalOpen}
        purpose="PROVIDER_KYC"
        contextId={detail.verificationId}
        viewerRole="ADMIN"
        adminReason="KYC_REVIEW"
        onClose={() => setIdentityModalOpen(false)}
      />

      <div className="admin-verification-actions">
        {detail.status === 'SUBMITTED' && (
          <button type="button" disabled={isSaving} onClick={() => void execute(() => onStartReview(detail.verificationId))}>
            Bắt đầu đánh giá
          </button>
        )}
        {isReviewable && (
          <button type="button" disabled={isSaving} onClick={() => void handleApprove()}>
            Phê duyệt
          </button>
        )}
        {isReviewable && (
          <button type="button" disabled={isSaving} onClick={() => void handleReviewAction('Yêu cầu chỉnh sửa', 'Vui lòng bổ sung thông tin.', onRequestChanges)}>
            Yêu cầu sửa
          </button>
        )}
        {isReviewable && (
          <button className="admin-verification-actions__danger" type="button" disabled={isSaving} onClick={() => void handleReviewAction('Từ chối hồ sơ', 'Hồ sơ không đạt yêu cầu.', onReject)}>
            Từ chối
          </button>
        )}
      </div>
    </aside>
  );
}

export function VerificationWorkspace() {
  const {
    approve,
    error,
    isLoading,
    isSaving,
    items,
    open,
    refresh,
    reject,
    requestChanges,
    runOcr,
    selected,
    setSelected,
    startReview,
  } = useAdminVerifications();
  const [query, setQuery] = useState('');

  const [statusFilter, setStatusFilter] = useState<'ALL' | AdminVerificationStatus>('ALL');

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('vi-VN');
    if (!normalizedQuery) return items;

    return items.filter((item) =>
      [item.businessProfile.businessName, item.businessProfile.ownerName, item.status]
        .some((value) => value?.toLocaleLowerCase('vi-VN').includes(normalizedQuery)),
    );
  }, [items, query]);

  const visibleItems = useMemo(
    () => statusFilter === 'ALL'
      ? filteredItems
      : filteredItems.filter((item) => item.status === statusFilter),
    [filteredItems, statusFilter],
  );

  return (
    <section className="admin-verification-workspace">
      <div className="admin-verification-workspace__controls">
        <label className="admin-verification-workspace__search">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">Tìm kiếm hồ sơ</span>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm theo tên thương hiệu, chủ sở hữu hoặc trạng thái…"
          />
        </label>
        <label className='admin-verification-workspace__filter'>
          <span className='sr-only'>Lọc theo trạng thái</span>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as 'ALL' | AdminVerificationStatus)}>
            {verificationFilters.map((filter) => <option key={filter.value} value={filter.value}>{filter.label}</option>)}
          </select>
        </label>
        <AdminReloadButton onClick={() => void refresh()} isLoading={isLoading} />
      </div>

      {error && <p className="admin-verification-error" role="alert">{error}</p>}

      <div className={`admin-verification-workspace__content ${selected ? 'has-detail' : ''}`}>
        <section className="admin-verification-list" aria-busy={isLoading}>
          <header className="admin-verification-list__header">
            <h2>Danh sách hồ sơ đăng ký chờ duyệt</h2>
          </header>
          <div className="admin-verification-list__labels" aria-hidden="true">
            <span>Tên đối tác</span><span>Dịch vụ đăng ký</span><span>Ngày gửi</span><span>Trạng thái</span>
          </div>
          {visibleItems.map((item) => {
            const isSelected = selected?.verificationId === item.verificationId;
            return (
              <button
                className={`admin-verification-list__item ${isSelected ? 'is-selected' : ''}`}
                key={item.verificationId}
                type="button"
                onClick={() => void open(item.verificationId)}
              >
                <span>
                  <strong>{item.businessProfile.businessName || 'Chưa đặt tên thương hiệu'}</strong>
                  <small>{item.businessProfile.phone || '—'} • {item.businessProfile.email || '—'}</small>
                </span>
                <span className="admin-verification-list__capabilities">
                  {(item.requestedCapabilities ?? []).map((capability) => <i key={capability}>{capability === 'PHOTOGRAPHY' ? 'CHỤP ẢNH' : capability === 'AODAI_RENTAL' ? 'CHO THUÊ' : capability}</i>)}
                </span>
                <span className="admin-verification-list__date">{item.createdAt ? new Date(item.createdAt).toLocaleDateString('vi-VN') : '—'}</span>
                <span className={statusClass(item.status)}>{verificationStatusLabel(item.status)}</span>
              </button>
            );
          })}
          {isLoading && visibleItems.length === 0 && <p className='admin-verification-list__empty'>Đang tải hồ sơ...</p>}
          {!isLoading && visibleItems.length === 0 && <p className="admin-verification-list__empty">Chưa có hồ sơ phù hợp.</p>}
        </section>

        {selected && (
          <VerificationDetail
            key={selected.verificationId}
            detail={selected}
            isSaving={isSaving}
            onApprove={approve}
            onClose={() => setSelected(null)}
            onReject={reject}
            onRequestChanges={requestChanges}
            onRunOcr={runOcr}
            onStartReview={startReview}
          />
        )}
      </div>
    </section>
  );
}
