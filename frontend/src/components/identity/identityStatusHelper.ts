import type {
  IdentityCounterVerificationInfo,
  IdentityDocumentSummary,
  IdentityReuploadReasonCode,
  IdentityReuploadRequestInfo,
  PickupAuthorizationInfo,
} from '../../services/identityService';

export const IDENTITY_OCR_WARNING_LABELS: Record<string, string> = {
  OWNER_NAME_MISMATCH: 'Họ tên trên CCCD chưa khớp tên người nhận dự kiến',
  OWNER_NAME_UNCERTAIN: 'Họ tên trên CCCD gần khớp, cần đối chiếu thủ công',
  IMAGE_TOO_DARK: 'Ảnh quá tối',
  IMAGE_TOO_BRIGHT: 'Ảnh bị chói sáng / lóa',
  IMAGE_LOW_CONTRAST: 'Độ tương phản ảnh thấp',
  IMAGE_BLURRY: 'Ảnh bị mờ / mất nét',
  ID_NUMBER_INCONSISTENT: 'Số CCCD không đúng định dạng mã tỉnh hợp lệ',
  OCR_ID_NUMBER_NOT_FOUND: 'Không đọc được số CCCD trên ảnh',
  OCR_TEXT_EMPTY: 'Không nhận diện được chữ trên ảnh',
  OCR_LOW_CONFIDENCE: 'Chất lượng nhận diện chữ thấp, cần kiểm tra trực tiếp',
  OCR_SERVICE_UNAVAILABLE: 'Chưa thể kiểm tra tự động — cần kiểm tra trực tiếp bản gốc',
};

export const IDENTITY_REUPLOAD_REASON_OPTIONS: Array<{
  code: IdentityReuploadReasonCode;
  label: string;
  defaultDescription: string;
}> = [
  {
    code: 'NOT_MATCH_PERSON',
    label: 'Ảnh không khớp giấy tờ bản gốc / người đặt',
    defaultDescription:
      'Ảnh CCCD trên hệ thống chưa khớp với giấy tờ bản gốc của người đặt đơn.',
  },
  {
    code: 'NAME_MISMATCH',
    label: 'Họ tên không khớp thông tin chủ đơn',
    defaultDescription:
      'Họ tên trên CCCD chưa khớp với thông tin người đặt đơn.',
  },
  {
    code: 'IMAGE_BLURRY',
    label: 'Ảnh mờ / chói sáng / thiếu thông tin',
    defaultDescription:
      'Ảnh CCCD bị mờ, lóa sáng hoặc không đọc rõ chữ/số. Vui lòng chụp lại rõ nét.',
  },
  {
    code: 'OTHER',
    label: 'Lý do khác',
    defaultDescription: 'Vui lòng tải lại ảnh CCCD hợp lệ để cửa hàng đối chiếu tại quầy.',
  },
];

export function formatIdentityWarning(code: string): string {
  return IDENTITY_OCR_WARNING_LABELS[code] || code;
}

export function extractHandoverIdentityState(
  summary?: Partial<IdentityDocumentSummary> | any | null,
  booking?: any | null,
) {
  const isPurged =
    summary?.retention?.status === 'PURGED' ||
    Boolean(booking?.customerIdentityCard?.purgedAt);

  const hasIdentityCard = Boolean(
    !isPurged &&
      (summary?.hasIdentityCard ||
        booking?.customerIdentityCard?.hasIdentityCard ||
        booking?.customerIdentityCard?.hasFrontImage ||
        booking?.customerIdentityCard?.frontImage),
  );

  const ocrStatus = String(
    summary?.ocrStatus || booking?.customerIdentityCard?.ocrStatus || 'NOT_STARTED',
  ).toUpperCase();

  const rawWarnings = Array.isArray(summary?.ocrWarnings)
    ? summary.ocrWarnings
    : Array.isArray(booking?.customerIdentityCard?.ocrWarnings)
      ? booking.customerIdentityCard.ocrWarnings
      : [];
  const ocrWarnings: string[] = rawWarnings.filter(
    (w: unknown): w is string => typeof w === 'string' && w.trim().length > 0,
  );

  const pickupAuthorization: PickupAuthorizationInfo | null =
    summary?.pickupAuthorization !== undefined
      ? summary.pickupAuthorization
      : (booking?.pickupAuthorization ?? null);

  const counterVerification: IdentityCounterVerificationInfo | null =
    summary?.identityCounterVerification !== undefined
      ? summary.identityCounterVerification
      : (booking?.identityCounterVerification ?? null);

  const reuploadRequest: IdentityReuploadRequestInfo | null =
    summary?.identityReuploadRequest !== undefined
      ? summary.identityReuploadRequest
      : (booking?.identityReuploadRequest ?? null);

  const isProxyApproved =
    pickupAuthorization?.mode === 'PROXY' &&
    pickupAuthorization?.status === 'APPROVED' &&
    Boolean(pickupAuthorization?.proxyFullName?.trim());

  const expectedRecipientMode: 'SELF' | 'PROXY' = isProxyApproved ? 'PROXY' : 'SELF';
  const expectedRecipientName: string | null = isProxyApproved
    ? pickupAuthorization!.proxyFullName!.trim()
    : summary?.expectedRecipientName ||
      booking?.contactInfo?.fullName ||
      booking?.customerName ||
      null;

  const isCounterVerified = Boolean(hasIdentityCard && counterVerification?.verified);
  const isLegacyProxyReupload =
    reuploadRequest?.status === 'PENDING' &&
    reuploadRequest?.reasonCode === 'PROXY_CCCD_REQUIRED' &&
    isProxyApproved;
  const isReuploadPending =
    reuploadRequest?.status === 'PENDING' && !isLegacyProxyReupload;
  const hasSeriousOcrWarning =
    ocrStatus === 'OCR_FAILED' ||
    ocrStatus === 'NEEDS_MANUAL_REVIEW' ||
    ocrWarnings.some((w) => w !== 'OCR_SERVICE_UNAVAILABLE');

  return {
    isPurged,
    hasIdentityCard,
    ocrStatus,
    ocrWarnings,
    hasSeriousOcrWarning,
    pickupAuthorization,
    counterVerification,
    reuploadRequest,
    isProxyApproved,
    isCounterVerified,
    isReuploadPending,
    expectedRecipientMode,
    expectedRecipientName,
    maskedId:
      summary?.idNumberMasked ||
      booking?.customerIdentityCard?.idNumberMasked ||
      null,
    fullName:
      summary?.fullName || booking?.customerIdentityCard?.fullName || null,
  };
}

export interface HandoverIdentityBadge {
  tone: 'neutral' | 'amber' | 'blue' | 'orange' | 'red' | 'green';
  key:
    | 'PURGED'
    | 'MISSING'
    | 'REUPLOAD_REQUIRED'
    | 'COUNTER_VERIFIED'
    | 'NEEDS_REVIEW'
    | 'AWAITING_COUNTER';
  label: string;
  bg: string;
  border: string;
  color: string;
}

export function getHandoverIdentityBadge(
  summary?: Partial<IdentityDocumentSummary> | any | null,
  booking?: any | null,
): HandoverIdentityBadge {
  const st = extractHandoverIdentityState(summary, booking);

  if (st.isPurged) {
    return {
      tone: 'neutral',
      key: 'PURGED',
      label: 'Ảnh CCCD đã được xóa',
      bg: '#F1F5F9',
      border: '#CBD5E1',
      color: '#475569',
    };
  }
  if (st.isReuploadPending) {
    return {
      tone: 'red',
      key: 'REUPLOAD_REQUIRED',
      label: 'Cần tải lại CCCD mới',
      bg: '#FEF2F2',
      border: '#FCA5A5',
      color: '#991B1B',
    };
  }
  if (!st.hasIdentityCard) {
    return {
      tone: 'amber',
      key: 'MISSING',
      label: 'Chưa tải CCCD',
      bg: '#FFFBEB',
      border: '#FDE68A',
      color: '#92400E',
    };
  }
  if (st.isCounterVerified) {
    return {
      tone: 'green',
      key: 'COUNTER_VERIFIED',
      label: 'Đã đối chiếu bản gốc tại quầy',
      bg: '#F0FDF4',
      border: '#86EFAC',
      color: '#166534',
    };
  }
  if (st.hasSeriousOcrWarning) {
    return {
      tone: st.ocrStatus === 'OCR_FAILED' || st.ocrWarnings.includes('OWNER_NAME_MISMATCH')
        ? 'red'
        : 'orange',
      key: 'NEEDS_REVIEW',
      label: 'Cần kiểm tra kỹ tại quầy',
      bg:
        st.ocrStatus === 'OCR_FAILED' || st.ocrWarnings.includes('OWNER_NAME_MISMATCH')
          ? '#FEF2F2'
          : '#FFF7ED',
      border:
        st.ocrStatus === 'OCR_FAILED' || st.ocrWarnings.includes('OWNER_NAME_MISMATCH')
          ? '#FCA5A5'
          : '#FDBA74',
      color:
        st.ocrStatus === 'OCR_FAILED' || st.ocrWarnings.includes('OWNER_NAME_MISMATCH')
          ? '#991B1B'
          : '#9A3412',
    };
  }
  return {
    tone: 'blue',
    key: 'AWAITING_COUNTER',
    label: 'Đã tải CCCD — Chờ đối chiếu bản gốc',
    bg: '#EFF6FF',
    border: '#BFDBFE',
    color: '#1E40AF',
  };
}

export interface CustomerPickupBlockState {
  blocked: boolean;
  code:
    | 'MISSING_CCCD'
    | 'REUPLOAD_REQUIRED'
    | 'PROXY_PENDING'
    | 'PROXY_REJECTED'
    | 'AWAITING_COUNTER_VERIFY'
    | null;
  title: string;
  message: string;
  canUploadAction: boolean;
  tone: 'red' | 'amber' | 'blue' | 'none';
}

export function getCustomerPickupBlockState(
  summary?: Partial<IdentityDocumentSummary> | any | null,
  booking?: any | null,
): CustomerPickupBlockState {
  const st = extractHandoverIdentityState(summary, booking);

  if (st.pickupAuthorization?.status === 'REQUESTED_BY_PROVIDER') {
    const who = st.pickupAuthorization.proxyFullName || 'người đang tại quầy';
    return {
      blocked: true,
      code: 'PROXY_PENDING',
      title: 'Chờ xác nhận người nhận hộ',
      message: `Cửa hàng đang chờ bạn xác nhận hoặc từ chối yêu cầu nhận hộ cho "${who}" trước khi hoàn tất bàn giao áo.`,
      canUploadAction: false,
      tone: 'amber',
    };
  }

  if (st.pickupAuthorization?.status === 'REJECTED') {
    return {
      blocked: true,
      code: 'PROXY_REJECTED',
      title: 'Đã từ chối người nhận hộ',
      message:
        'Bạn đã từ chối yêu cầu nhận hộ cho đơn này. Vui lòng chuyển về chế độ chính chủ tự nhận hoặc khai báo người nhận hộ hợp lệ trước khi nhận áo.',
      canUploadAction: false,
      tone: 'red',
    };
  }

  if (st.isReuploadPending) {
    return {
      blocked: true,
      code: 'REUPLOAD_REQUIRED',
      title: 'Cửa hàng yêu cầu tải lại CCCD',
      message:
        st.reuploadRequest?.reason ||
        'Cửa hàng đề nghị bạn tải lại ảnh CCCD rõ nét/hợp lệ trước khi xác nhận nhận áo dài.',
      canUploadAction: true,
      tone: 'red',
    };
  }

  if (!st.hasIdentityCard) {
    return {
      blocked: true,
      code: 'MISSING_CCCD',
      title: 'Yêu cầu tải CCCD bảo mật',
      message:
        'Bạn cần tự tải ảnh Căn cước công dân (mặt trước/sau) trên tài khoản của mình trước khi cửa hàng đối chiếu và giao áo dài.',
      canUploadAction: true,
      tone: 'red',
    };
  }

  if (!st.isCounterVerified) {
    const recipientText = st.isProxyApproved && st.expectedRecipientName
      ? `người nhận hộ (${st.expectedRecipientName})`
      : 'bạn';
    return {
      blocked: true,
      code: 'AWAITING_COUNTER_VERIFY',
      title: 'Chờ cửa hàng đối chiếu CCCD bản gốc tại quầy',
      message: `Vui lòng xuất trình CCCD bản gốc hoặc VNeID của ${recipientText} tại quầy để cửa hàng bấm xác nhận đối chiếu. Sau đó nút nhận áo sẽ tự mở khóa.`,
      canUploadAction: false,
      tone: 'blue',
    };
  }

  return {
    blocked: false,
    code: null,
    title: '',
    message: '',
    canUploadAction: false,
    tone: 'none',
  };
}
