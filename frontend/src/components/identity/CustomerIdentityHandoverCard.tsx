import React, { useState } from 'react';
import Swal from 'sweetalert2';
import {
  AlertTriangle,
  CheckCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  Shield,
  Upload,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import {
  formatIdentityRemaining,
  identityService,
  type IdentityDocumentSummary,
} from '../../services/identityService';
import {
  extractHandoverIdentityState,
  formatIdentityWarning,
  getHandoverIdentityBadge,
} from './identityStatusHelper';

interface CustomerIdentityHandoverCardProps {
  bookingId: string;
  bookingStatus: string;
  canUploadCccd: boolean;
  summary?: Partial<IdentityDocumentSummary> | any | null;
  booking?: any | null;
  compact?: boolean;
  onUploadCccd: () => void;
  onViewCccd: () => void;
  onUpdated?: () => Promise<void> | void;
}

function formatDateTimeVn(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export const CustomerIdentityHandoverCard: React.FC<CustomerIdentityHandoverCardProps> = ({
  bookingId,
  bookingStatus,
  canUploadCccd,
  summary,
  booking,
  compact = false,
  onUploadCccd,
  onViewCccd,
  onUpdated,
}) => {
  const st = extractHandoverIdentityState(summary, booking);
  const badge = getHandoverIdentityBadge(summary, booking);

  const upperStatus = String(bookingStatus || '').toUpperCase();
  const isPickupWindow = ['PICKUP_PENDING', 'READY_FOR_PICKUP'].includes(upperStatus);
  const canEditProxy = ['PENDING_PAYMENT', 'DEPOSIT_PAID', 'CONFIRMED', 'PICKUP_PENDING', 'READY_FOR_PICKUP'].includes(
    upperStatus,
  );

  const proxyStatus = st.pickupAuthorization?.status || 'NONE';
  const isProxyPending = proxyStatus === 'REQUESTED_BY_PROVIDER';
  const isProxyRejected = proxyStatus === 'REJECTED';

  const [showProxyForm, setShowProxyForm] = useState(false);
  const [proxyFullName, setProxyFullName] = useState(
    st.pickupAuthorization?.proxyFullName || '',
  );
  const [proxyPhone, setProxyPhone] = useState(
    st.pickupAuthorization?.proxyPhone || '',
  );
  const [proxyRelationship, setProxyRelationship] = useState(
    st.pickupAuthorization?.proxyRelationship || '',
  );
  const [responsibilityAccepted, setResponsibilityAccepted] = useState(false);
  const [approveResponsibility, setApproveResponsibility] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const openProxyEditor = () => {
    setProxyFullName(st.pickupAuthorization?.proxyFullName || '');
    setProxyPhone(st.pickupAuthorization?.proxyPhone || '');
    setProxyRelationship(st.pickupAuthorization?.proxyRelationship || '');
    setResponsibilityAccepted(Boolean(st.pickupAuthorization?.responsibilityAccepted));
    setFormError(null);
    setShowProxyForm((prev) => !prev);
  };

  const handleDeclareProxy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const cleanName = proxyFullName.trim();
    const cleanPhone = proxyPhone.trim().replace(/[\s.-]/g, '');
    if (cleanName.length < 2) {
      setFormError('Vui lòng nhập họ tên đầy đủ của người nhận hộ.');
      return;
    }
    if (!/^(\+84|84|0)\d{8,10}$/.test(cleanPhone)) {
      setFormError('Số điện thoại người nhận hộ không hợp lệ (9–11 chữ số).');
      return;
    }
    if (!responsibilityAccepted) {
      setFormError(
        'Vui lòng tích cam kết bạn đồng ý ủy quyền nhận hộ và vẫn chịu trách nhiệm hợp đồng thuê.',
      );
      return;
    }

    try {
      setSubmitting(true);
      setFormError(null);
      await identityService.respondBookingPickupAuthorization(bookingId, {
        action: 'DECLARE_PROXY',
        proxyFullName: cleanName,
        proxyPhone: cleanPhone,
        proxyRelationship: proxyRelationship.trim() || undefined,
        responsibilityAccepted: true,
      });
      setShowProxyForm(false);
      await onUpdated?.();
      await Swal.fire({
        icon: 'success',
        title: 'Đã lưu người nhận hộ',
        text: `Đã ủy quyền cho ${cleanName} (${cleanPhone}). Bạn giữ nguyên CCCD của mình trên đơn; người nhận hộ chỉ cần mang CCCD bản gốc hoặc VNeID khi đến quầy.`,
        confirmButtonColor: '#8E1B2E',
      });
    } catch (err: any) {
      setFormError(
        err?.response?.data?.message || err?.message || 'Không thể lưu người nhận hộ.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveProviderRequest = async () => {
    if (submitting) return;
    if (!approveResponsibility) {
      await Swal.fire({
        icon: 'warning',
        title: 'Cần xác nhận trách nhiệm',
        text: 'Vui lòng tích ô đồng ý ủy quyền nhận hộ và tiếp tục chịu trách nhiệm hợp đồng thuê.',
        confirmButtonColor: '#8E1B2E',
      });
      return;
    }
    try {
      setSubmitting(true);
      await identityService.respondBookingPickupAuthorization(bookingId, {
        action: 'APPROVE',
        responsibilityAccepted: true,
      });
      await onUpdated?.();
      await Swal.fire({
        icon: 'success',
        title: 'Đã xác nhận ủy quyền nhận hộ',
        text: 'Cửa hàng đã nhận được xác nhận. Người nhận hộ chỉ cần xuất trình CCCD bản gốc hoặc VNeID tại quầy để cửa hàng đối chiếu và giao áo (bạn không cần tải lại CCCD mới).',
        confirmButtonColor: '#15803D',
      });
    } catch (err: any) {
      await Swal.fire({
        icon: 'error',
        title: 'Không thể duyệt ủy quyền',
        text: err?.response?.data?.message || err?.message || 'Có lỗi xảy ra.',
        confirmButtonColor: '#8E1B2E',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleRejectProviderRequest = async () => {
    if (submitting) return;
    const res = await Swal.fire({
      icon: 'warning',
      title: 'Từ chối người nhận hộ?',
      text: 'Hệ thống sẽ gửi cảnh báo ĐỎ ngay cho cửa hàng để KHÔNG giao trang phục cho người này.',
      input: 'text',
      inputLabel: 'Lý do từ chối (tùy chọn)',
      inputPlaceholder: 'Tôi không nhờ người này đến nhận hộ...',
      showCancelButton: true,
      confirmButtonText: 'Xác nhận từ chối',
      cancelButtonText: 'Hủy',
      confirmButtonColor: '#DC2626',
    });
    if (!res.isConfirmed) return;

    try {
      setSubmitting(true);
      await identityService.respondBookingPickupAuthorization(bookingId, {
        action: 'REJECT',
        rejectionReason:
          typeof res.value === 'string' && res.value.trim()
            ? res.value.trim()
            : 'Tôi không nhờ người này đến nhận hộ.',
      });
      await onUpdated?.();
      await Swal.fire({
        icon: 'info',
        title: 'Đã gửi cảnh báo từ chối',
        text: 'Cửa hàng đã được cảnh báo không bàn giao trang phục. Khi bạn tự đến nhận, hãy bấm "Chuyển về chính chủ tự nhận".',
        confirmButtonColor: '#8E1B2E',
      });
    } catch (err: any) {
      await Swal.fire({
        icon: 'error',
        title: 'Lỗi',
        text: err?.response?.data?.message || err?.message || 'Không thể từ chối.',
        confirmButtonColor: '#8E1B2E',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetSelf = async () => {
    if (submitting) return;
    try {
      setSubmitting(true);
      await identityService.respondBookingPickupAuthorization(bookingId, {
        action: 'RESET_SELF',
      });
      setShowProxyForm(false);
      await onUpdated?.();
    } catch (err: any) {
      await Swal.fire({
        icon: 'error',
        title: 'Lỗi',
        text:
          err?.response?.data?.message ||
          err?.message ||
          'Không thể chuyển về chính chủ tự nhận.',
        confirmButtonColor: '#8E1B2E',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const renderMainIcon = () => {
    const size = compact ? 18 : 20;
    if (badge.key === 'COUNTER_VERIFIED') return <CheckCircle size={size} />;
    if (badge.key === 'REUPLOAD_REQUIRED' || badge.key === 'NEEDS_REVIEW') {
      return <AlertTriangle size={size} />;
    }
    if (badge.key === 'AWAITING_COUNTER') return <Clock size={size} />;
    return <Shield size={size} />;
  };

  const cardBg =
    badge.key === 'COUNTER_VERIFIED'
      ? '#F0FDF4'
      : badge.key === 'REUPLOAD_REQUIRED'
        ? '#FEF2F2'
        : badge.key === 'NEEDS_REVIEW'
          ? '#FFF7ED'
          : badge.key === 'AWAITING_COUNTER'
            ? '#EFF6FF'
            : badge.key === 'PURGED'
              ? '#F8FAFC'
              : '#FFF8F6';
  const cardBorder =
    badge.key === 'COUNTER_VERIFIED'
      ? '#86EFAC'
      : badge.key === 'REUPLOAD_REQUIRED'
        ? '#FCA5A5'
        : badge.key === 'NEEDS_REVIEW'
          ? '#FDBA74'
          : badge.key === 'AWAITING_COUNTER'
            ? '#BFDBFE'
            : badge.key === 'PURGED'
              ? '#CBD5E1'
              : '#FECDD3';
  const iconBg =
    badge.key === 'COUNTER_VERIFIED'
      ? '#DCFCE7'
      : badge.key === 'REUPLOAD_REQUIRED'
        ? '#FEE2E2'
        : badge.key === 'NEEDS_REVIEW'
          ? '#FFEDD5'
          : badge.key === 'AWAITING_COUNTER'
            ? '#DBEAFE'
            : badge.key === 'PURGED'
              ? '#E2E8F0'
              : '#FFE4E6';
  const accentColor =
    badge.key === 'MISSING' ? '#881337' : badge.color;

  return (
    <div
      style={{
        backgroundColor: cardBg,
        border: `1.5px solid ${cardBorder}`,
        borderRadius: compact ? '14px' : '16px',
        padding: compact ? '14px 16px' : '16px 20px',
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        marginTop: compact ? '4px' : 0,
        boxShadow: compact ? 'none' : '0 2px 8px rgba(0, 0, 0, 0.03)',
      }}
    >
      {/* Top Row: Honest status + upload/view actions */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: compact ? '10px' : '12px',
            flex: '1 1 280px',
          }}
        >
          <div
            style={{
              width: compact ? '36px' : '40px',
              height: compact ? '36px' : '40px',
              borderRadius: compact ? '10px' : '12px',
              backgroundColor: iconBg,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: accentColor,
              flexShrink: 0,
            }}
          >
            {renderMainIcon()}
          </div>
          <div>
            <div
              style={{
                fontSize: compact ? '13.5px' : '14.5px',
                fontWeight: 750,
                color: accentColor,
              }}
            >
              {badge.key === 'MISSING'
                ? 'Tải CCCD bảo mật (Chờ đối chiếu tại quầy)'
                : badge.label}
            </div>
            <div
              style={{
                fontSize: compact ? '12px' : '12.5px',
                color: '#334155',
                marginTop: '3px',
                lineHeight: 1.5,
              }}
            >
              {st.isPurged ? (
                <>
                  Ảnh CCCD gốc đã được tự động xóa theo chính sách bảo mật
                  {st.maskedId ? ` (${st.maskedId})` : ''}.
                </>
              ) : st.isReuploadPending ? (
                <>
                  Vui lòng tải lại ảnh CCCD mới để cửa hàng đối chiếu khi nhận áo
                  {st.maskedId ? ` (hồ sơ cũ: ${st.maskedId})` : ''}.
                </>
              ) : st.hasIdentityCard ? (
                <>
                  CCCD được bảo mật{st.maskedId ? ` (${st.maskedId})` : ''} và chỉ dùng để đối
                  chiếu khi nhận áo.{' '}
                  {st.isCounterVerified && st.counterVerification?.verifiedAt ? (
                    <strong style={{ color: '#166534' }}>
                      Cửa hàng đã đối chiếu{' '}
                      {st.counterVerification.verificationMethod === 'VNEID'
                        ? 'VNeID'
                        : 'CCCD bản gốc'}{' '}
                      lúc {formatDateTimeVn(st.counterVerification.verifiedAt)}.
                    </strong>
                  ) : isPickupWindow ? (
                    <strong style={{ color: '#1E40AF' }}>
                      Vui lòng mang theo CCCD bản gốc hoặc VNeID để cửa hàng xác nhận tại quầy.
                    </strong>
                  ) : (
                    <span>
                      {summary?.retention?.status === 'LEGAL_HOLD'
                        ? 'Đang tạm lưu để xử lý tranh chấp.'
                        : formatIdentityRemaining(summary?.retention?.remainingSeconds)}
                    </span>
                  )}
                </>
              ) : (
                <>
                  Vui lòng chụp hoặc tải lên ảnh 2 mặt CCCD để cửa hàng đối chiếu bản gốc tại quầy.
                  Ảnh được bảo mật và tự động xóa sau 24 giờ khi hoàn tất đơn.
                </>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {(st.hasIdentityCard || summary?.documentId) && (
            <button
              type="button"
              onClick={onViewCccd}
              style={{
                backgroundColor: '#FFFFFF',
                border: `1px solid ${cardBorder}`,
                color: '#1E293B',
                padding: compact ? '7px 12px' : '8px 14px',
                borderRadius: compact ? '8px' : '10px',
                fontSize: compact ? '12px' : '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
              }}
            >
              <Eye size={14} />
              <span>Xem ảnh CCCD</span>
            </button>
          )}
          {canUploadCccd && (
            <button
              type="button"
              onClick={onUploadCccd}
              style={{
                backgroundColor:
                  !st.hasIdentityCard || st.isReuploadPending ? '#8E1B2E' : '#FFFFFF',
                border:
                  !st.hasIdentityCard || st.isReuploadPending ? 'none' : '1px solid #CBD5E1',
                color:
                  !st.hasIdentityCard || st.isReuploadPending ? '#FFFFFF' : '#334155',
                padding: compact ? '8px 14px' : '9px 16px',
                borderRadius: compact ? '8px' : '10px',
                fontSize: compact ? '12.5px' : '13px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                boxShadow:
                  !st.hasIdentityCard || st.isReuploadPending
                    ? '0 4px 10px rgba(142, 27, 46, 0.2)'
                    : 'none',
              }}
            >
              <Upload size={14} />
              <span>
                {st.isReuploadPending
                  ? 'Tải lại CCCD ngay'
                  : st.hasIdentityCard
                    ? 'Cập nhật CCCD'
                    : 'Chụp / Tải CCCD (2 mặt)'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Prominent banner: Shop requested CCCD re-upload */}
      {st.isReuploadPending && (
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1.5px solid #EF4444',
            borderRadius: '10px',
            padding: '10px 13px',
            fontSize: '12.5px',
            color: '#991B1B',
            lineHeight: 1.5,
          }}
        >
          <strong>Cửa hàng yêu cầu bạn tải lại ảnh CCCD mới:</strong>{' '}
          {st.reuploadRequest?.reason ||
            'Ảnh chưa rõ nét hoặc chưa khớp với người trực tiếp nhận trang phục.'}{' '}
          Nút xác nhận nhận áo đang tạm khóa cho đến khi bạn tải ảnh mới và cửa hàng đối chiếu xong.
        </div>
      )}

      {/* OCR warnings for customer */}
      {!st.isPurged &&
        st.hasIdentityCard &&
        !st.isReuploadPending &&
        !st.isCounterVerified &&
        st.ocrWarnings.length > 0 && (
          <div
            style={{
              backgroundColor: '#FFFFFF',
              border: '1px solid #FDBA74',
              borderRadius: '10px',
              padding: '9px 12px',
              fontSize: '12px',
              color: '#9A3412',
              lineHeight: 1.45,
            }}
          >
            <strong>Lưu ý về ảnh CCCD:</strong>{' '}
            {st.ocrWarnings.map((w) => formatIdentityWarning(w)).join(' • ')}. Bạn có thể cập nhật
            lại ảnh rõ nét hơn hoặc xuất trình bản gốc khi đến quầy.
          </div>
        )}

      {/* Prominent banner: Shop sent Proxy Pickup Authorization request */}
      {isProxyPending && st.pickupAuthorization && (
        <div
          style={{
            backgroundColor: '#FFFBEB',
            border: '1.5px solid #F59E0B',
            borderRadius: '12px',
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            fontSize: '12.5px',
            color: '#78350F',
          }}
        >
          <div style={{ fontWeight: 750, fontSize: '13px', color: '#92400E' }}>
            ⚠️ Cửa hàng gửi yêu cầu xác nhận người nhận hộ
          </div>
          <div style={{ lineHeight: 1.5 }}>
            Cửa hàng thông báo đang có{' '}
            <strong>{st.pickupAuthorization.proxyFullName}</strong> (SĐT:{' '}
            <strong>{st.pickupAuthorization.proxyPhone}</strong>
            {st.pickupAuthorization.proxyRelationship
              ? ` • ${st.pickupAuthorization.proxyRelationship}`
              : ''}
            ) đến nhận hộ áo dài cho đơn này.
            {st.pickupAuthorization.providerNote ? (
              <div style={{ marginTop: '3px', fontStyle: 'italic' }}>
                Ghi chú cửa hàng: &ldquo;{st.pickupAuthorization.providerNote}&rdquo;
              </div>
            ) : null}
          </div>
          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '7px',
              fontSize: '12px',
              cursor: 'pointer',
              backgroundColor: '#FFFFFF',
              border: '1px solid #FDE68A',
              borderRadius: '8px',
              padding: '8px 10px',
            }}
          >
            <input
              type="checkbox"
              checked={approveResponsibility}
              onChange={(e) => setApproveResponsibility(e.target.checked)}
              style={{ marginTop: '2px', accentColor: '#15803D' }}
            />
            <span>
              Tôi xác nhận ủy quyền cho người trên đến nhận hộ và vẫn chịu toàn bộ trách nhiệm hợp
              đồng thuê, bảo quản &amp; hoàn trả trang phục.
            </span>
          </label>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleApproveProviderRequest()}
              style={{
                backgroundColor: '#15803D',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '7px 14px',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.65 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <UserCheck size={14} />
              <span>Xác nhận ủy quyền</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleRejectProviderRequest()}
              style={{
                backgroundColor: '#FFFFFF',
                color: '#DC2626',
                border: '1px solid #FCA5A5',
                borderRadius: '8px',
                padding: '7px 14px',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.65 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <UserX size={14} />
              <span>Từ chối (Tôi không nhờ ai)</span>
            </button>
          </div>
        </div>
      )}

      {/* Approved Proxy badge */}
      {st.isProxyApproved && st.pickupAuthorization && (
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #6EE7B7',
            borderRadius: '10px',
            padding: '9px 12px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            fontSize: '12px',
            color: '#065F46',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <UserCheck size={15} style={{ flexShrink: 0 }} />
            <span>
              <strong>Đã ủy quyền nhận hộ:</strong> {st.pickupAuthorization.proxyFullName} (
              {st.pickupAuthorization.proxyPhone}
              {st.pickupAuthorization.proxyRelationship
                ? ` • ${st.pickupAuthorization.proxyRelationship}`
                : ''}
              ). Vui lòng mang theo CCCD bản gốc của người nhận hộ khi đến lấy áo.
            </span>
          </div>
          {canEditProxy && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <button
                type="button"
                disabled={submitting}
                onClick={openProxyEditor}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#047857',
                  fontSize: '12px',
                  fontWeight: 700,
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                Sửa
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleResetSelf()}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#64748B',
                  fontSize: '12px',
                  fontWeight: 600,
                  textDecoration: 'underline',
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                Chuyển về tự nhận
              </button>
            </div>
          )}
        </div>
      )}

      {/* Rejected Proxy banner */}
      {isProxyRejected && st.pickupAuthorization && (
        <div
          style={{
            backgroundColor: '#FFFFFF',
            border: '1.5px solid #EF4444',
            borderRadius: '10px',
            padding: '9px 12px',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            fontSize: '12px',
            color: '#991B1B',
          }}
        >
          <span>
            <strong>Đã từ chối người nhận hộ ({st.pickupAuthorization.proxyFullName}):</strong>{' '}
            {st.pickupAuthorization.rejectionReason || 'Không nhờ người nhận hộ'}. Cửa hàng đã được
            cảnh báo không giao áo.
          </span>
          {canEditProxy && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleResetSelf()}
                style={{
                  backgroundColor: '#1E293B',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: '7px',
                  padding: '5px 10px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Tôi sẽ tự đến nhận
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={openProxyEditor}
                style={{
                  backgroundColor: '#FFFFFF',
                  color: '#8E1B2E',
                  border: '1px solid #FECDD3',
                  borderRadius: '7px',
                  padding: '5px 10px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Chọn người nhận hộ khác
              </button>
            </div>
          )}
        </div>
      )}

      {/* Collapsed 1-line toggle for proactive proxy declaration */}
      {canEditProxy && !isProxyPending && !st.isProxyApproved && !isProxyRejected && (
        <div style={{ borderTop: '1px dashed rgba(100,116,139,0.25)', paddingTop: '8px' }}>
          <button
            type="button"
            onClick={openProxyEditor}
            style={{
              background: 'none',
              border: 'none',
              color: '#475569',
              fontSize: '12px',
              fontWeight: 650,
              cursor: 'pointer',
              padding: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <UserPlus size={14} />
            <span>Nhờ người khác đến nhận hộ áo dài?</span>
            {showProxyForm ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
        </div>
      )}

      {/* Compact inline proxy form */}
      {canEditProxy && showProxyForm && !isProxyPending && (
        <form
          onSubmit={(e) => void handleDeclareProxy(e)}
          style={{
            backgroundColor: '#FFFFFF',
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            padding: '12px 14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '9px',
            fontSize: '12.5px',
          }}
        >
          <div style={{ fontWeight: 700, color: '#1E293B' }}>
            Khai báo ủy quyền người nhận hộ
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: '8px',
            }}
          >
            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, marginBottom: '3px', color: '#475569' }}>
                Họ tên người nhận hộ *
              </label>
              <input
                type="text"
                maxLength={100}
                value={proxyFullName}
                onChange={(e) => setProxyFullName(e.target.value)}
                placeholder="Nguyễn Văn B"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  border: '1px solid #CBD5E1',
                  borderRadius: '7px',
                  padding: '7px 9px',
                  fontSize: '12.5px',
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, marginBottom: '3px', color: '#475569' }}>
                Số điện thoại *
              </label>
              <input
                type="tel"
                maxLength={15}
                value={proxyPhone}
                onChange={(e) => setProxyPhone(e.target.value)}
                placeholder="09xxxxxxxx"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  border: '1px solid #CBD5E1',
                  borderRadius: '7px',
                  padding: '7px 9px',
                  fontSize: '12.5px',
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, marginBottom: '3px', color: '#475569' }}>
                Mối quan hệ
              </label>
              <input
                type="text"
                maxLength={50}
                value={proxyRelationship}
                onChange={(e) => setProxyRelationship(e.target.value)}
                placeholder="Chồng / Người thân..."
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  border: '1px solid #CBD5E1',
                  borderRadius: '7px',
                  padding: '7px 9px',
                  fontSize: '12.5px',
                }}
              />
            </div>
          </div>

          <label
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '7px',
              fontSize: '11.5px',
              color: '#334155',
              cursor: 'pointer',
            }}
          >
            <input
              type="checkbox"
              checked={responsibilityAccepted}
              onChange={(e) => setResponsibilityAccepted(e.target.checked)}
              style={{ marginTop: '2px', accentColor: '#8E1B2E' }}
            />
            <span>
              Tôi đồng ý ủy quyền cho người trên đến nhận áo dài thay tôi và vẫn chịu toàn bộ trách
              nhiệm theo hợp đồng thuê. Người nhận hộ cần xuất trình CCCD bản gốc / VNeID khớp thông
              tin khi nhận đồ.
            </span>
          </label>

          {formError && (
            <div style={{ color: '#DC2626', fontSize: '12px', fontWeight: 600 }}>{formError}</div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="submit"
              disabled={submitting}
              style={{
                backgroundColor: '#8E1B2E',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '7px 14px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: submitting ? 'not-allowed' : 'pointer',
                opacity: submitting ? 0.65 : 1,
              }}
            >
              {submitting ? 'Đang lưu...' : 'Xác nhận ủy quyền'}
            </button>
            <button
              type="button"
              onClick={() => setShowProxyForm(false)}
              style={{
                backgroundColor: '#F1F5F9',
                color: '#475569',
                border: 'none',
                borderRadius: '8px',
                padding: '7px 12px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Hủy
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
