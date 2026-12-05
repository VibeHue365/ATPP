import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  FileCheck,
  FileUp,
  Layers,
  Loader2,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { API_BASE_URL } from '../../../config/env';
import { tokenStorage } from '../../../services/tokenStorage';
import { IdentityCardSecureViewer } from '../../../components/identity/IdentityCardSecureViewer';
import { providerVerificationService } from '../../provider-verifications/services/providerVerificationService';
import type {
  AodaiInfo,
  PhotographyInfo,
  ProviderCapability,
  ProviderDocumentType,
  ProviderVerificationDetail,
  ProviderVerificationDocumentSummary,
} from '../../provider-verifications/types';

export interface UpgradeProviderSnapshot {
  _id?: string;
  businessName?: string;
  status?: string;
  capabilities?: string[];
  contact?: {
    phone?: string;
    email?: string;
  };
  address?: {
    addressLine?: string;
    city?: string;
  };
  policies?: {
    rentalPolicy?: string | null;
  };
}

const AVAILABLE_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', 'Free size'];

const PHOTOGRAPHY_STYLE_PRESETS = [
  'Cổ phục Huế',
  'Áo dài truyền thống',
  'Ngoại cảnh di sản',
  'Chân dung nghệ thuật',
  'Cặp đôi / Pre-wedding',
  'Gia đình',
  'Studio',
];

const DOCUMENT_LABELS: Record<ProviderDocumentType, string> = {
  IDENTITY_CARD_FRONT: 'CCCD mặt trước',
  IDENTITY_CARD_BACK: 'CCCD mặt sau',
  PASSPORT: 'Hộ chiếu',
  BUSINESS_LICENSE: 'Giấy phép kinh doanh',
  TAX_REGISTRATION: 'Đăng ký thuế',
  SHOP_PHOTO_PROOF: 'Ảnh thực tế cửa hàng / kho áo dài',
  STUDIO_PORTFOLIO_PROOF: 'Portfolio tác phẩm / ảnh studio',
  PROFESSIONAL_CERTIFICATE: 'Chứng chỉ chuyên môn',
};

interface StructuredRentalPolicy {
  limitDays: number;
  delayFeePerDay: number;
  description: string;
}

interface StructuredDepositPolicy {
  depositType: 'CASH' | 'COLLATERAL' | 'BOTH' | 'NONE';
  depositValue: number;
  description: string;
}

const DEFAULT_RENTAL_POLICY: StructuredRentalPolicy = {
  limitDays: 3,
  delayFeePerDay: 50000,
  description: '',
};

const DEFAULT_DEPOSIT_POLICY: StructuredDepositPolicy = {
  depositType: 'CASH',
  depositValue: 500000,
  description: '',
};

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

function parseRentalPolicy(raw?: string | null): StructuredRentalPolicy {
  if (!raw) return DEFAULT_RENTAL_POLICY;
  try {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed) as Partial<StructuredRentalPolicy>;
      return {
        limitDays: typeof parsed.limitDays === 'number' ? parsed.limitDays : 3,
        delayFeePerDay:
          typeof parsed.delayFeePerDay === 'number' ? parsed.delayFeePerDay : 50000,
        description: parsed.description || '',
      };
    }
  } catch {
    // Fallback to plain description
  }
  return { ...DEFAULT_RENTAL_POLICY, description: raw };
}

function parseDepositPolicy(raw?: string | null): StructuredDepositPolicy {
  if (!raw) return DEFAULT_DEPOSIT_POLICY;
  try {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed) as Partial<StructuredDepositPolicy>;
      return {
        depositType:
          parsed.depositType &&
          ['CASH', 'COLLATERAL', 'BOTH', 'NONE'].includes(parsed.depositType)
            ? parsed.depositType
            : 'CASH',
        depositValue:
          typeof parsed.depositValue === 'number' ? parsed.depositValue : 500000,
        description: parsed.description || '',
      };
    }
  } catch {
    // Fallback to plain description
  }
  return { ...DEFAULT_DEPOSIT_POLICY, description: raw };
}

function normalizePortfolioUrls(raw: string): { urls: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  const urls: string[] = [];
  const invalid: string[] = [];

  for (const token of tokens) {
    const candidate = /^https?:\/\//i.test(token) ? token : `https://${token}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname.includes('.')) {
        urls.push(candidate);
      } else {
        invalid.push(token);
      }
    } catch {
      invalid.push(token);
    }
  }
  return { urls, invalid };
}

function formatDateTime(dateStr?: string | null): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusVietnamese(status: string): string {
  const map: Record<string, string> = {
    DRAFT: 'Bản nháp',
    SUBMITTED: 'Đang chờ Admin duyệt',
    UNDER_REVIEW: 'Đang thẩm định',
    NEEDS_CHANGES: 'Cần bổ sung',
    APPROVED: 'Đã phê duyệt',
    REJECTED: 'Đã từ chối',
  };
  return map[status] ?? status;
}

export interface CapabilityUpgradeModalProps {
  targetCapability: ProviderCapability;
  mode: 'edit' | 'view';
  provider?: UpgradeProviderSnapshot | null;
  userFullName?: string;
  initialVerification: ProviderVerificationDetail | null;
  onClose: () => void;
  onCompleted: () => Promise<void> | void;
  toast?: {
    success: (msg: string) => void;
    error: (msg: string) => void;
    info?: (msg: string) => void;
  };
}

export const CapabilityUpgradeModal: React.FC<CapabilityUpgradeModalProps> = ({
  targetCapability,
  mode,
  provider,
  userFullName,
  initialVerification,
  onClose,
  onCompleted,
  toast,
}) => {
  const isPhotography = targetCapability === 'PHOTOGRAPHY';
  const roleLabel = isPhotography ? 'Thợ chụp ảnh' : 'Cho thuê Áo dài';
  const requiredDocType: ProviderDocumentType = isPhotography
    ? 'STUDIO_PORTFOLIO_PROOF'
    : 'SHOP_PHOTO_PROOF';
  const optionalDocType: ProviderDocumentType = isPhotography
    ? 'PROFESSIONAL_CERTIFICATE'
    : 'BUSINESS_LICENSE';

  const isExistingEditable = Boolean(
    initialVerification &&
      ['DRAFT', 'NEEDS_CHANGES'].includes(initialVerification.status) &&
      initialVerification.requestedCapabilities.includes(targetCapability),
  );

  const [step, setStep] = useState<1 | 2>(() => {
    if (!isExistingEditable || !initialVerification || mode !== 'edit') return 1;
    const needsDocReupload = initialVerification.review?.changeRequests?.some(
      (cr) => cr.action === 'REUPLOAD',
    );
    if (
      needsDocReupload ||
      (initialVerification.consent?.accepted && initialVerification.missingDocuments.length > 0)
    ) {
      return 2;
    }
    return 1;
  });

  const [verification, setVerification] = useState<ProviderVerificationDetail | null>(
    initialVerification,
  );
  const [identityVaultOpen, setIdentityVaultOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Photography fields
  const [workingArea, setWorkingArea] = useState<string>(() =>
    isExistingEditable && initialVerification?.photographyInfo?.workingArea
      ? initialVerification.photographyInfo.workingArea
      : provider?.address?.city || provider?.address?.addressLine || '',
  );
  const [photographyStyles, setPhotographyStyles] = useState<string[]>(() =>
    isExistingEditable && Array.isArray(initialVerification?.photographyInfo?.photographyStyles)
      ? initialVerification.photographyInfo.photographyStyles
      : ['Cổ phục Huế', 'Áo dài truyền thống'],
  );
  const [customStyle, setCustomStyle] = useState('');
  const [portfolioUrlsInput, setPortfolioUrlsInput] = useState<string>(() =>
    isExistingEditable && Array.isArray(initialVerification?.photographyInfo?.portfolioUrls)
      ? initialVerification.photographyInfo.portfolioUrls.join(', ')
      : '',
  );

  // Ao Dai fields
  const [useBusinessAddressForPickup, setUseBusinessAddressForPickup] = useState<boolean>(() => {
    if (!isExistingEditable) return true;
    const savedPickup = initialVerification?.aodaiInfo?.pickupAddress || '';
    const baseAddr = provider?.address?.addressLine || '';
    return !savedPickup || savedPickup === baseAddr;
  });
  const [pickupAddress, setPickupAddress] = useState<string>(() =>
    isExistingEditable && initialVerification?.aodaiInfo?.pickupAddress
      ? initialVerification.aodaiInfo.pickupAddress
      : provider?.address?.addressLine || '',
  );
  const [selectedSizes, setSelectedSizes] = useState<string[]>(() => {
    if (isExistingEditable && initialVerification?.aodaiInfo?.sizeSupport) {
      const parsed = initialVerification.aodaiInfo.sizeSupport
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parsed.length > 0) return parsed;
    }
    return ['S', 'M', 'L', 'XL'];
  });
  const [customSize, setCustomSize] = useState('');
  const [rentalPolicy, setRentalPolicy] = useState<StructuredRentalPolicy>(() =>
    parseRentalPolicy(
      (isExistingEditable ? initialVerification?.aodaiInfo?.rentalPolicy : null) ||
        provider?.policies?.rentalPolicy,
    ),
  );
  const [depositPolicy, setDepositPolicy] = useState<StructuredDepositPolicy>(() =>
    parseDepositPolicy(isExistingEditable ? initialVerification?.aodaiInfo?.depositPolicy : null),
  );

  // Consent
  const [consentChecked, setConsentChecked] = useState<boolean>(() =>
    Boolean(isExistingEditable && initialVerification?.consent?.accepted),
  );

  // Document preview URLs (authenticated blobs)
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});

  const inheritedBusinessProfile = useMemo(
    () => ({
      businessName:
        initialVerification?.businessProfile?.businessName ||
        provider?.businessName ||
        'Đối tác TàGo',
      ownerName:
        initialVerification?.businessProfile?.ownerName ||
        userFullName ||
        provider?.businessName ||
        'Chủ cơ sở',
      phone:
        initialVerification?.businessProfile?.phone ||
        provider?.contact?.phone ||
        '',
      email:
        initialVerification?.businessProfile?.email ||
        provider?.contact?.email ||
        '',
      address:
        initialVerification?.businessProfile?.address ||
        provider?.address?.addressLine ||
        '',
      province:
        initialVerification?.businessProfile?.province ||
        provider?.address?.city ||
        'Thừa Thiên Huế',
    }),
    [initialVerification, provider, userFullName],
  );

  // Load previews for uploaded image documents
  useEffect(() => {
    const activeId = verification?.verificationId;
    const docs = verification?.documents;
    if (!activeId || !docs?.length) return;

    let cancelled = false;
    const createdUrls: string[] = [];

    const loadPreviews = async () => {
      const next: Record<string, string> = {};
      const token = tokenStorage.getAccessToken();
      for (const doc of docs) {
        if (
          doc.documentType === 'IDENTITY_CARD_FRONT' ||
          doc.documentType === 'IDENTITY_CARD_BACK'
        ) {
          continue;
        }
        const cur = doc.current;
        if (!cur || cur.uploadStatus !== 'UPLOADED') continue;
        const isImg =
          cur.mimeType?.startsWith('image/') ||
          /\.(jpg|jpeg|png)$/i.test(cur.originalFileName || '');
        if (!isImg) continue;
        try {
          const res = await fetch(
            `${API_BASE_URL}/provider-verifications/${activeId}/documents/${doc.documentType}/view`,
            { headers: token ? { Authorization: `Bearer ${token}` } : {} },
          );
          if (!res.ok) continue;
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          next[doc.documentType] = url;
        } catch {
          // Ignore preview load error
        }
      }
      if (!cancelled) {
        setPreviewUrls(next);
      }
    };

    void loadPreviews();

    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [verification?.verificationId, verification?.documents]);

  const findDoc = (
    docType: ProviderDocumentType,
  ): ProviderVerificationDocumentSummary | undefined =>
    verification?.documents?.find((d) => d.documentType === docType);

  const requiredDoc = findDoc(requiredDocType);
  const optionalDoc = findDoc(optionalDocType);
  const isRequiredDocUploaded = requiredDoc?.current?.uploadStatus === 'UPLOADED';

  const handleToggleStyle = (style: string) => {
    setPhotographyStyles((prev) =>
      prev.includes(style) ? prev.filter((s) => s !== style) : [...prev, style],
    );
  };

  const handleAddCustomStyle = () => {
    const trimmed = customStyle.trim();
    if (!trimmed) return;
    if (!photographyStyles.includes(trimmed)) {
      setPhotographyStyles((prev) => [...prev, trimmed]);
    }
    setCustomStyle('');
  };

  const handleToggleSize = (size: string) => {
    setSelectedSizes((prev) =>
      prev.includes(size) ? prev.filter((s) => s !== size) : [...prev, size],
    );
  };

  const handleAddCustomSize = () => {
    const trimmed = customSize.trim();
    if (!trimmed) return;
    if (!selectedSizes.includes(trimmed)) {
      setSelectedSizes((prev) => [...prev, trimmed]);
    }
    setCustomSize('');
  };

  const handleSaveStep1 = async () => {
    setError(null);

    if (isPhotography) {
      if (!workingArea.trim()) {
        setError('Vui lòng nhập khu vực hoạt động chụp ảnh.');
        return;
      }
      if (portfolioUrlsInput.trim()) {
        const { invalid } = normalizePortfolioUrls(portfolioUrlsInput);
        if (invalid.length > 0) {
          setError(`Đường dẫn portfolio chưa hợp lệ: ${invalid.join(', ')}`);
          return;
        }
      }
    } else {
      const effectivePickup = useBusinessAddressForPickup
        ? inheritedBusinessProfile.address
        : pickupAddress.trim();
      if (!effectivePickup) {
        setError('Vui lòng nhập địa chỉ nhận trả áo dài.');
        return;
      }
      if (selectedSizes.length === 0) {
        setError('Vui lòng chọn ít nhất một kích cỡ áo dài hỗ trợ.');
        return;
      }
    }

    if (!consentChecked) {
      setError('Vui lòng đánh dấu đồng ý điều khoản xác minh và vận hành dịch vụ.');
      return;
    }

    setBusyAction('save-step1');
    try {
      let currentId =
        verification &&
        ['DRAFT', 'NEEDS_CHANGES'].includes(verification.status) &&
        verification.requestedCapabilities.includes(targetCapability)
          ? verification.verificationId
          : null;

      if (!currentId) {
        const created = await providerVerificationService.create([targetCapability]);
        currentId = created.verificationId;
      }

      const payload: {
        businessProfile: typeof inheritedBusinessProfile;
        aodaiInfo?: AodaiInfo;
        photographyInfo?: PhotographyInfo;
      } = {
        businessProfile: inheritedBusinessProfile,
      };

      if (isPhotography) {
        const { urls } = normalizePortfolioUrls(portfolioUrlsInput);
        payload.photographyInfo = {
          studioName: inheritedBusinessProfile.businessName,
          workingArea: workingArea.trim(),
          photographyStyles,
          portfolioUrls: urls,
        };
      } else {
        const effectivePickup = useBusinessAddressForPickup
          ? inheritedBusinessProfile.address
          : pickupAddress.trim();
        payload.aodaiInfo = {
          shopName: inheritedBusinessProfile.businessName,
          pickupAddress: effectivePickup,
          sizeSupport: selectedSizes.join(', '),
          rentalPolicy: JSON.stringify(rentalPolicy),
          depositPolicy: JSON.stringify(depositPolicy),
        };
      }

      let updated = await providerVerificationService.update(currentId, payload);

      if (!updated.consent?.accepted) {
        await providerVerificationService.acceptConsent(
          currentId,
          'provider-capability-upgrade-consent-v1',
        );
        updated = await providerVerificationService.getById(currentId);
      }

      setVerification(updated);
      setStep(2);
      await onCompleted();
    } catch (err: unknown) {
      setError(
        getErrorMessage(err, 'Không thể lưu thông tin mở rộng vai trò. Vui lòng thử lại.'),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleUploadDocument = async (
    documentType: ProviderDocumentType,
    file: File | undefined,
  ) => {
    if (!verification?.verificationId || !file) return;
    setError(null);
    setBusyAction(`upload-${documentType}`);
    try {
      await providerVerificationService.uploadDocument(
        verification.verificationId,
        documentType,
        file,
      );
      const refreshed = await providerVerificationService.getById(
        verification.verificationId,
      );
      setVerification(refreshed);
      toast?.success(`Đã tải lên ${DOCUMENT_LABELS[documentType]}.`);
      await onCompleted();
    } catch (err: unknown) {
      setError(
        getErrorMessage(
          err,
          'Tải tài liệu thất bại. Vui lòng kiểm tra định dạng (JPG/PNG/PDF <= 5MB).',
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleViewDocument = async (documentType: ProviderDocumentType) => {
    if (!verification?.verificationId) return;
    if (
      documentType === 'IDENTITY_CARD_FRONT' ||
      documentType === 'IDENTITY_CARD_BACK'
    ) {
      setIdentityVaultOpen(true);
      return;
    }
    setBusyAction(`view-${documentType}`);
    try {
      const token = tokenStorage.getAccessToken();
      const res = await fetch(
        `${API_BASE_URL}/provider-verifications/${verification.verificationId}/documents/${documentType}/view`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      );
      if (!res.ok) throw new Error('Không thể mở tài liệu.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Không thể xem tệp tài liệu.'));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitUpgrade = async () => {
    if (!verification?.verificationId) return;
    if (!isRequiredDocUploaded) {
      setError(`Vui lòng tải lên tài liệu bắt buộc: ${DOCUMENT_LABELS[requiredDocType]}.`);
      return;
    }

    setError(null);
    setBusyAction('submit');
    try {
      await providerVerificationService.submit(verification.verificationId);
      toast?.success(`Đã gửi yêu cầu mở rộng vai trò ${roleLabel} cho Admin duyệt!`);
      await onCompleted();
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Không thể gửi yêu cầu phê duyệt. Vui lòng kiểm tra lại.'));
    } finally {
      setBusyAction(null);
    }
  };

  const renderUploadCard = (
    docType: ProviderDocumentType,
    doc: ProviderVerificationDocumentSummary | undefined,
    required: boolean,
    hint: string,
  ) => {
    const uploaded = doc?.current?.uploadStatus === 'UPLOADED';
    const isUploading = busyAction === `upload-${docType}`;
    const preview = verification?.verificationId ? previewUrls[docType] : undefined;

    return (
      <div className={`cu-upload-card ${uploaded ? 'uploaded' : ''}`}>
        <div className="cu-upload-head">
          <div>
            <div className="cu-label">
              {DOCUMENT_LABELS[docType]}{' '}
              {required ? (
                <span className="cu-req">*</span>
              ) : (
                <span className="cu-hint">(Không bắt buộc)</span>
              )}
            </div>
            <div className="cu-hint" style={{ marginTop: 3 }}>
              {hint}
            </div>
          </div>
          <span className={`rp-status-badge ${uploaded ? 'active' : 'inactive'}`}>
            {uploaded ? (
              <>
                <CheckCircle2 size={12} /> Đã tải lên (v{doc?.current?.versionNo})
              </>
            ) : (
              'Chưa tải lên'
            )}
          </span>
        </div>

        {preview && (
          <img
            src={preview}
            alt={DOCUMENT_LABELS[docType]}
            className="cu-upload-preview"
          />
        )}

        {uploaded && !preview && doc?.current?.originalFileName && (
          <div style={{ fontSize: 12.5, color: '#065f46', fontWeight: 600 }}>
            Tệp hiện tại: {doc.current.originalFileName}
          </div>
        )}

        <div className="cu-upload-actions">
          <label className={`cu-file-label ${isUploading ? 'disabled' : ''}`}>
            <input
              type="file"
              accept={
                docType === 'IDENTITY_CARD_FRONT' || docType === 'IDENTITY_CARD_BACK'
                  ? '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'
                  : '.jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf'
              }
              disabled={isUploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.currentTarget.value = '';
                if (file) void handleUploadDocument(docType, file);
              }}
            />
            {isUploading ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Đang tải lên...
              </>
            ) : (
              <>
                <FileUp size={14} /> {uploaded ? 'Tải file mới thay thế' : 'Chọn ảnh / PDF'}
              </>
            )}
          </label>

          {uploaded && (
            <button
              type="button"
              className="rp-btn-secondary"
              style={{ flex: 'none', padding: '7px 14px', fontSize: 12.5 }}
              disabled={busyAction === `view-${docType}`}
              onClick={() => void handleViewDocument(docType)}
            >
              <Eye size={14} /> Xem file
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      className="cu-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Mở rộng vai trò ${roleLabel}`}
      onClick={onClose}
    >
      <div className="cu-modal" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="cu-modal-header">
          <div className="cu-modal-title-group">
            <div
              className="cu-modal-icon"
              style={{
                background: isPhotography ? '#DBEAFE' : '#FCE7F3',
                color: isPhotography ? '#1D4ED8' : '#BE185D',
              }}
            >
              {isPhotography ? <Camera size={22} /> : <Layers size={22} />}
            </div>
            <div>
              <h3 className="cu-modal-title">
                {mode === 'view'
                  ? `Chi tiết yêu cầu mở rộng: ${roleLabel}`
                  : `Đăng ký mở rộng vai trò: ${roleLabel}`}
              </h3>
              <span className="cu-kyc-badge">
                <ShieldCheck size={13} /> Đã xác minh danh tính (KYC) — Không cần nộp lại CCCD
              </span>
            </div>
          </div>
          <button
            type="button"
            className="cu-close-btn"
            onClick={onClose}
            aria-label="Đóng cửa sổ"
          >
            <X size={18} />
          </button>
        </div>

        {/* Stepper (only in edit mode) */}
        {mode === 'edit' && (
          <div className="cu-stepper">
            <div className={`cu-step-item ${step === 1 ? 'active' : 'done'}`}>
              <span className="cu-step-num">
                {step > 1 ? <Check size={13} /> : '1'}
              </span>
              <span>Thông tin dịch vụ & Cam kết</span>
            </div>
            <div className="cu-step-divider" />
            <div className={`cu-step-item ${step === 2 ? 'active' : ''}`}>
              <span className="cu-step-num">2</span>
              <span>Tải minh chứng & Gửi duyệt</span>
            </div>
          </div>
        )}

        {/* Body */}
        <div className="cu-modal-body">
          {error && (
            <div className="cu-alert error">
              <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
              <span>{error}</span>
            </div>
          )}

          {/* Read-only view mode for SUBMITTED / UNDER_REVIEW */}
          {mode === 'view' && verification ? (
            <>
              <div className="cu-alert info">
                <Clock size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  <strong>Trạng thái hiện tại: {statusVietnamese(verification.status)}</strong>
                  <div style={{ marginTop: 4 }}>
                    Yêu cầu mở rộng vai trò <b>{roleLabel}</b> đã được gửi lúc{' '}
                    <b>{formatDateTime(verification.submittedAt || verification.createdAt)}</b>.
                    Admin sẽ thẩm định và kích hoạt vai trò mới ngay khi hoàn tất.
                  </div>
                </div>
              </div>

              <div className="cu-inherited-card">
                <div className="cu-inherited-head">
                  <span>Thông tin dịch vụ đăng ký mở rộng</span>
                </div>
                {isPhotography ? (
                  <div className="cu-inherited-grid">
                    <div>
                      <span>Tên Studio / Thương hiệu</span>
                      <strong>
                        {verification.photographyInfo?.studioName ||
                          inheritedBusinessProfile.businessName}
                      </strong>
                    </div>
                    <div>
                      <span>Khu vực hoạt động</span>
                      <strong>{verification.photographyInfo?.workingArea || '—'}</strong>
                    </div>
                    <div>
                      <span>Phong cách chụp</span>
                      <strong>
                        {verification.photographyInfo?.photographyStyles?.length
                          ? verification.photographyInfo.photographyStyles.join(', ')
                          : '—'}
                      </strong>
                    </div>
                    {verification.photographyInfo?.portfolioUrls?.length ? (
                      <div style={{ gridColumn: '1 / -1' }}>
                        <span>Đường dẫn Portfolio</span>
                        <strong>{verification.photographyInfo.portfolioUrls.join(', ')}</strong>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <div className="cu-inherited-grid">
                    <div>
                      <span>Địa chỉ nhận trả đồ</span>
                      <strong>{verification.aodaiInfo?.pickupAddress || '—'}</strong>
                    </div>
                    <div>
                      <span>Kích cỡ hỗ trợ</span>
                      <strong>{verification.aodaiInfo?.sizeSupport || '—'}</strong>
                    </div>
                    <div>
                      <span>Chính sách thuê</span>
                      <strong>
                        {(() => {
                          const p = parseRentalPolicy(verification.aodaiInfo?.rentalPolicy);
                          return `${p.limitDays} ngày tiêu chuẩn • Phí trễ ${p.delayFeePerDay.toLocaleString('vi-VN')}đ/ngày`;
                        })()}
                      </strong>
                    </div>
                    <div>
                      <span>Chính sách đặt cọc</span>
                      <strong>
                        {(() => {
                          const d = parseDepositPolicy(verification.aodaiInfo?.depositPolicy);
                          if (d.depositType === 'NONE') return 'Không yêu cầu đặt cọc';
                          if (d.depositType === 'COLLATERAL') return 'Giữ giấy tờ tùy thân';
                          return `${d.depositValue.toLocaleString('vi-VN')}đ (${d.depositType === 'BOTH' ? 'hoặc giấy tờ' : 'tiền mặt/CK'})`;
                        })()}
                      </strong>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="cu-label" style={{ marginBottom: 10 }}>
                  Tài liệu minh chứng đã nộp
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {(verification.documents || []).map((doc) => {
                    const uploaded = doc.current?.uploadStatus === 'UPLOADED';
                    return (
                      <div
                        key={doc.documentType}
                        className="cu-timeline-item"
                        style={{ justifyContent: 'space-between', alignItems: 'center' }}
                      >
                        <div>
                          <strong>{DOCUMENT_LABELS[doc.documentType] || doc.documentType}</strong>
                          <div className="cu-hint">
                            {uploaded
                              ? `${doc.current?.originalFileName || 'Tệp đã tải lên'} (v${doc.current?.versionNo})`
                              : 'Chưa tải lên'}
                          </div>
                        </div>
                        {uploaded && (
                          <button
                            type="button"
                            className="rp-btn-secondary"
                            style={{ flex: 'none', padding: '6px 12px', fontSize: 12 }}
                            onClick={() => void handleViewDocument(doc.documentType)}
                          >
                            <Eye size={14} /> Xem file
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Admin needs-changes feedback banner */}
              {verification?.status === 'NEEDS_CHANGES' && verification.review?.reason && (
                <div className="cu-alert warning">
                  <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <strong>Yêu cầu bổ sung từ Admin:</strong>
                    <div style={{ marginTop: 3 }}>{verification.review.reason}</div>
                    {verification.review.note &&
                      verification.review.note !== verification.review.reason && (
                        <div style={{ marginTop: 3, fontSize: 12 }}>
                          Ghi chú: {verification.review.note}
                        </div>
                      )}
                  </div>
                </div>
              )}

              {/* Inherited business identity snapshot */}
              <div className="cu-inherited-card">
                <div className="cu-inherited-head">
                  <span>Hồ sơ doanh nghiệp kế thừa tự động</span>
                  <span style={{ color: verification?.status === 'APPROVED' ? '#047857' : '#64748B', textTransform: 'none', fontWeight: 600 }}>
                    {verification?.status === 'APPROVED' ? 'Đã xác thực' : 'Kế thừa từ hồ sơ gốc'}
                  </span>
                </div>
                <div className="cu-inherited-grid">
                  <div>
                    <span>Tên thương hiệu</span>
                    <strong>{inheritedBusinessProfile.businessName}</strong>
                  </div>
                  <div>
                    <span>Điện thoại</span>
                    <strong>{inheritedBusinessProfile.phone || '—'}</strong>
                  </div>
                  <div>
                    <span>Email</span>
                    <strong>{inheritedBusinessProfile.email || '—'}</strong>
                  </div>
                  <div>
                    <span>Địa chỉ cơ sở</span>
                    <strong>{inheritedBusinessProfile.address || '—'}</strong>
                  </div>
                </div>
              </div>

              {/* STEP 1: New Capability Info & Consent */}
              {step === 1 && (
                <>
                  {isPhotography ? (
                    <>
                      <div className="cu-field">
                        <label className="cu-label" htmlFor="cu-working-area">
                          Khu vực hoạt động chính <span className="cu-req">*</span>
                        </label>
                        <input
                          id="cu-working-area"
                          className="cu-input"
                          placeholder="Ví dụ: TP. Huế, Đại Nội, Đà Nẵng..."
                          value={workingArea}
                          onChange={(e) => setWorkingArea(e.target.value)}
                        />
                      </div>

                      <div className="cu-field">
                        <span className="cu-label">Phong cách chụp ảnh</span>
                        <div className="cu-chips">
                          {PHOTOGRAPHY_STYLE_PRESETS.map((style) => {
                            const selected = photographyStyles.includes(style);
                            return (
                              <button
                                key={style}
                                type="button"
                                className={`cu-chip ${selected ? 'selected' : ''}`}
                                onClick={() => handleToggleStyle(style)}
                              >
                                {selected && <Check size={13} />}
                                {style}
                              </button>
                            );
                          })}
                          {photographyStyles
                            .filter((s) => !PHOTOGRAPHY_STYLE_PRESETS.includes(s))
                            .map((style) => (
                              <button
                                key={style}
                                type="button"
                                className="cu-chip selected"
                                onClick={() => handleToggleStyle(style)}
                              >
                                <Check size={13} />
                                {style} ×
                              </button>
                            ))}
                        </div>
                        <div className="cu-custom-row">
                          <input
                            className="cu-input"
                            placeholder="Thêm phong cách khác (VD: Film 35mm, Flycam)..."
                            value={customStyle}
                            onChange={(e) => setCustomStyle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddCustomStyle();
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="rp-btn-secondary"
                            style={{ flex: 'none' }}
                            onClick={handleAddCustomStyle}
                          >
                            Thêm
                          </button>
                        </div>
                      </div>

                      <div className="cu-field">
                        <label className="cu-label" htmlFor="cu-portfolio-urls">
                          Link Portfolio / Mạng xã hội tham khảo{' '}
                          <span className="cu-hint">(Không bắt buộc, phân cách bằng dấu phẩy)</span>
                        </label>
                        <input
                          id="cu-portfolio-urls"
                          className="cu-input"
                          placeholder="Ví dụ: https://behance.net/ten-studio, https://instagram.com/ten-studio"
                          value={portfolioUrlsInput}
                          onChange={(e) => setPortfolioUrlsInput(e.target.value)}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="cu-field">
                        <label className="cu-checkbox-row">
                          <input
                            type="checkbox"
                            checked={useBusinessAddressForPickup}
                            onChange={(e) => setUseBusinessAddressForPickup(e.target.checked)}
                          />
                          <span>
                            Sử dụng địa chỉ cơ sở hiện tại làm địa chỉ nhận & trả áo dài
                            {inheritedBusinessProfile.address ? (
                              <>
                                : <strong>{inheritedBusinessProfile.address}</strong>
                              </>
                            ) : null}
                          </span>
                        </label>
                        {!useBusinessAddressForPickup && (
                          <div style={{ marginTop: 8 }}>
                            <label className="cu-label" htmlFor="cu-pickup-addr">
                              Địa chỉ nhận trả áo dài <span className="cu-req">*</span>
                            </label>
                            <input
                              id="cu-pickup-addr"
                              className="cu-input"
                              style={{ marginTop: 6 }}
                              placeholder="Nhập địa chỉ cửa hàng / điểm giao nhận áo dài"
                              value={pickupAddress}
                              onChange={(e) => setPickupAddress(e.target.value)}
                            />
                          </div>
                        )}
                      </div>

                      <div className="cu-field">
                        <span className="cu-label">
                          Kích cỡ áo dài hỗ trợ <span className="cu-req">*</span>
                        </span>
                        <div className="cu-chips">
                          {AVAILABLE_SIZES.map((size) => {
                            const selected = selectedSizes.includes(size);
                            return (
                              <button
                                key={size}
                                type="button"
                                className={`cu-chip ${selected ? 'selected' : ''}`}
                                onClick={() => handleToggleSize(size)}
                              >
                                {selected && <Check size={13} />}
                                {size}
                              </button>
                            );
                          })}
                          {selectedSizes
                            .filter((s) => !AVAILABLE_SIZES.includes(s))
                            .map((size) => (
                              <button
                                key={size}
                                type="button"
                                className="cu-chip selected"
                                onClick={() => handleToggleSize(size)}
                              >
                                <Check size={13} />
                                {size} ×
                              </button>
                            ))}
                        </div>
                        <div className="cu-custom-row">
                          <input
                            className="cu-input"
                            placeholder="Thêm size khác (VD: 4XL, Trẻ em)..."
                            value={customSize}
                            onChange={(e) => setCustomSize(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                handleAddCustomSize();
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="rp-btn-secondary"
                            style={{ flex: 'none' }}
                            onClick={handleAddCustomSize}
                          >
                            Thêm
                          </button>
                        </div>
                      </div>

                      <div className="cu-policy-box">
                        <div className="cu-label">
                          Chính sách cho thuê áo dài <span className="cu-req">*</span>
                        </div>
                        <div className="cu-grid-2">
                          <div className="cu-field">
                            <span className="cu-hint">Thời gian thuê tiêu chuẩn (ngày)</span>
                            <input
                              type="number"
                              min={1}
                              className="cu-input"
                              value={rentalPolicy.limitDays}
                              onChange={(e) =>
                                setRentalPolicy((prev) => ({
                                  ...prev,
                                  limitDays: Math.max(1, Number(e.target.value) || 1),
                                }))
                              }
                            />
                          </div>
                          <div className="cu-field">
                            <span className="cu-hint">Phí trễ hạn mỗi ngày (VND)</span>
                            <input
                              type="number"
                              min={0}
                              step={10000}
                              className="cu-input"
                              value={rentalPolicy.delayFeePerDay}
                              onChange={(e) =>
                                setRentalPolicy((prev) => ({
                                  ...prev,
                                  delayFeePerDay: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                            />
                          </div>
                        </div>
                        <textarea
                          className="cu-textarea"
                          rows={2}
                          placeholder="Mô tả thêm điều khoản cho thuê (giặt ủi, bảo quản trang phục...)"
                          value={rentalPolicy.description}
                          onChange={(e) =>
                            setRentalPolicy((prev) => ({
                              ...prev,
                              description: e.target.value,
                            }))
                          }
                        />
                      </div>

                      <div className="cu-policy-box">
                        <div className="cu-label">
                          Chính sách đặt cọc & bồi thường <span className="cu-req">*</span>
                        </div>
                        <div className="cu-grid-2">
                          <div className="cu-field">
                            <span className="cu-hint">Hình thức đặt cọc</span>
                            <select
                              className="cu-select"
                              value={depositPolicy.depositType}
                              onChange={(e) =>
                                setDepositPolicy((prev) => ({
                                  ...prev,
                                  depositType: e.target
                                    .value as StructuredDepositPolicy['depositType'],
                                }))
                              }
                            >
                              <option value="CASH">Tiền mặt / Chuyển khoản</option>
                              <option value="COLLATERAL">Giữ giấy tờ tùy thân (CCCD)</option>
                              <option value="BOTH">Tiền mặt hoặc Giấy tờ tùy thân</option>
                              <option value="NONE">Không yêu cầu đặt cọc</option>
                            </select>
                          </div>
                          {depositPolicy.depositType !== 'NONE' &&
                            depositPolicy.depositType !== 'COLLATERAL' && (
                              <div className="cu-field">
                                <span className="cu-hint">Số tiền cọc yêu cầu (VND)</span>
                                <input
                                  type="number"
                                  min={0}
                                  step={50000}
                                  className="cu-input"
                                  value={depositPolicy.depositValue}
                                  onChange={(e) =>
                                    setDepositPolicy((prev) => ({
                                      ...prev,
                                      depositValue: Math.max(0, Number(e.target.value) || 0),
                                    }))
                                  }
                                />
                              </div>
                            )}
                        </div>
                        <textarea
                          className="cu-textarea"
                          rows={2}
                          placeholder="Điều khoản đền bù khi hư hỏng hoặc mất phụ kiện..."
                          value={depositPolicy.description}
                          onChange={(e) =>
                            setDepositPolicy((prev) => ({
                              ...prev,
                              description: e.target.value,
                            }))
                          }
                        />
                      </div>
                    </>
                  )}

                  <label className="cu-checkbox-row">
                    <input
                      type="checkbox"
                      checked={consentChecked}
                      disabled={Boolean(verification?.consent?.accepted)}
                      onChange={(e) => setConsentChecked(e.target.checked)}
                    />
                    <span>
                      Tôi xác nhận các thông tin mở rộng dịch vụ <strong>{roleLabel}</strong> là
                      chính xác, đồng ý cho TàGo lưu trữ & thẩm định tài liệu minh chứng và cam kết
                      tuân thủ quy chuẩn vận hành đối tác.
                    </span>
                  </label>
                </>
              )}

              {/* STEP 2: Proof Upload & Submit */}
              {step === 2 && (
                <>
                  <div className="cu-alert success">
                    <FileCheck size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                    <div>
                      <strong>Miễn nộp lại CCCD:</strong> Thông tin định danh cá nhân đã được xác
                      thực ở hồ sơ đối tác ban đầu. Bạn chỉ cần tải lên minh chứng năng lực cho vai
                      trò <strong>{roleLabel}</strong>.
                    </div>
                  </div>

                  {renderUploadCard(
                    requiredDocType,
                    requiredDoc,
                    true,
                    isPhotography
                      ? 'Ảnh bộ tác phẩm chụp thực tế hoặc file PDF Portfolio (JPG, PNG, PDF tối đa 5MB).'
                      : 'Ảnh thực tế cửa hàng, showroom hoặc khu vực trưng bày áo dài (JPG, PNG, PDF tối đa 5MB).',
                  )}

                  {renderUploadCard(
                    optionalDocType,
                    optionalDoc,
                    false,
                    isPhotography
                      ? 'Chứng chỉ đào tạo nhiếp ảnh hoặc giải thưởng nếu có.'
                      : 'Giấy phép đăng ký kinh doanh bổ sung nếu có.',
                  )}

                  <div className="cu-alert info">
                    <ShieldCheck size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>
                      Sau khi Admin phê duyệt, vai trò <strong>{roleLabel}</strong> cùng tính năng{' '}
                      <strong>Combo Áo dài + Chụp ảnh</strong> sẽ được kích hoạt ngay trong Kênh
                      Đối tác mà không cần đăng xuất.
                    </span>
                  </div>
                </>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="cu-modal-footer">
          {mode === 'view' ? (
            <div className="cu-footer-right">
              <button type="button" className="rp-btn-secondary" onClick={onClose}>
                Đóng
              </button>
            </div>
          ) : step === 1 ? (
            <>
              <button
                type="button"
                className="rp-btn-secondary"
                style={{ flex: 'none' }}
                onClick={onClose}
              >
                Hủy
              </button>
              <div className="cu-footer-right">
                <button
                  type="button"
                  className="rp-btn-primary"
                  style={{ flex: 'none', padding: '11px 22px' }}
                  disabled={busyAction === 'save-step1'}
                  onClick={() => void handleSaveStep1()}
                >
                  {busyAction === 'save-step1' ? (
                    <>
                      <Loader2 size={15} className="animate-spin" /> Đang lưu...
                    </>
                  ) : (
                    <>
                      Lưu & Tải minh chứng <ArrowRight size={15} />
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                className="rp-btn-secondary"
                style={{ flex: 'none' }}
                disabled={busyAction === 'submit'}
                onClick={() => {
                  setError(null);
                  setStep(1);
                }}
              >
                <ArrowLeft size={15} /> Quay lại bước 1
              </button>
              <div className="cu-footer-right">
                <button
                  type="button"
                  className="rp-btn-primary"
                  style={{ flex: 'none', padding: '11px 22px' }}
                  disabled={!isRequiredDocUploaded || busyAction === 'submit'}
                  onClick={() => void handleSubmitUpgrade()}
                >
                  {busyAction === 'submit' ? (
                    <>
                      <Loader2 size={15} className="animate-spin" /> Đang gửi duyệt...
                    </>
                  ) : (
                    <>
                      <Send size={15} /> Gửi yêu cầu phê duyệt
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {identityVaultOpen && verification?.verificationId && (
        <IdentityCardSecureViewer
          asModal
          isOpen
          purpose="PROVIDER_KYC"
          contextId={verification.verificationId}
          viewerRole="CUSTOMER"
          onClose={() => setIdentityVaultOpen(false)}
        />
      )}
    </div>
  );
};
