import React, { useState } from 'react';
import Swal from 'sweetalert2';
import {
  AlertTriangle,
  CheckCircle,
  Clock,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  formatIdentityRemaining,
  identityService,
  type IdentityDocumentSummary,
  type IdentityReuploadReasonCode,
} from '../../services/identityService';
import {
  extractHandoverIdentityState,
  formatIdentityWarning,
  getHandoverIdentityBadge,
  IDENTITY_REUPLOAD_REASON_OPTIONS,
} from './identityStatusHelper';

interface ProviderIdentityHandoverCardProps {
  bookingId: string;
  bookingStatus: string;
  summary?: Partial<IdentityDocumentSummary> | any | null;
  booking?: any | null;
  onViewCccd: () => void;
  onUpdated?: () => Promise<void> | void;
  toast?: {
    success: (msg: string) => void;
    error: (msg: string) => void;
  };
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

export const ProviderIdentityHandoverCard: React.FC<ProviderIdentityHandoverCardProps> = ({
  bookingId,
  bookingStatus,
  summary,
  booking,
  onViewCccd,
  onUpdated,
  toast,
}) => {
  const [submitting, setSubmitting] = useState(false);

  const upperStatus = String(bookingStatus || '').toUpperCase();
  const isPrePickup = ['DEPOSIT_PAID', 'CONFIRMED', 'PICKUP_PENDING', 'READY_FOR_PICKUP'].includes(
    upperStatus,
  );
  const isInCounterVerifyWindow = upperStatus === 'PICKUP_PENDING';

  const st = extractHandoverIdentityState(summary, booking);
  const badge = getHandoverIdentityBadge(summary, booking);

  const proxyStatus = st.pickupAuthorization?.status || 'NONE';
  const isProxyPending = proxyStatus === 'REQUESTED_BY_PROVIDER';
  const isProxyRejected = proxyStatus === 'REJECTED';

  const canVerifyCounter =
    isInCounterVerifyWindow &&
    st.hasIdentityCard &&
    !st.isCounterVerified &&
    !st.isReuploadPending &&
    !isProxyPending &&
    !isProxyRejected;

  const handleVerifyCounter = async () => {
    if (submitting) return;
    const recipientLabel =
      st.isProxyApproved && st.expectedRecipientName
        ? `Người nhận hộ: ${st.expectedRecipientName}${st.pickupAuthorization?.proxyPhone ? ` (${st.pickupAuthorization.proxyPhone})` : ''}`
        : `Chính chủ: ${st.expectedRecipientName || st.fullName || 'Khách đặt đơn'}`;

    const warningHtml =
      st.ocrWarnings.length > 0
        ? `<div style="background:#FFF7ED;border:1px solid #FDBA74;border-radius:8px;padding:8px 10px;margin-bottom:12px;font-size:12px;color:#9A3412;">
             <strong>Lưu ý khi đối chiếu:</strong> ${st.ocrWarnings.map((w) => escapeHtml(formatIdentityWarning(w))).join(' • ')}
           </div>`
        : '';

    const proxyLast4Html = st.isProxyApproved
      ? `
        <label style="display:block;font-weight:600;font-size:12px;margin-bottom:4px;color:#475569;">
          4 số cuối CCCD người nhận hộ (tùy chọn, để lưu đối soát)
        </label>
        <input id="counter-verify-proxy-last4" type="text" inputmode="numeric" maxlength="4" placeholder="Ví dụ: 1234" style="width:100%;box-sizing:border-box;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;font-size:12.5px;margin-bottom:12px;" />
      `
      : '';
    const confirmLabel = st.isProxyApproved
      ? 'Tôi xác nhận đã kiểm tra trực tiếp giấy tờ gốc của người nhận hộ khớp với khuôn mặt và họ tên chính chủ đã ủy quyền.'
      : 'Tôi xác nhận đã kiểm tra trực tiếp giấy tờ gốc khớp với khuôn mặt người nhận và ảnh CCCD trên đơn.';

    const result = await Swal.fire({
      title: 'Xác nhận đối chiếu CCCD tại quầy',
      html: `
        <div style="text-align:left;font-size:13px;color:#334155;line-height:1.5;">
          <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:12.5px;">
            <div><strong>Người trực tiếp nhận áo:</strong> ${escapeHtml(recipientLabel)}</div>
            ${st.maskedId ? `<div><strong>CCCD chủ đơn trên hệ thống:</strong> ${escapeHtml(st.maskedId)}</div>` : ''}
          </div>
          ${warningHtml}
          <label style="display:block;font-weight:700;font-size:12.5px;margin-bottom:6px;color:#1E293B;">
            Giấy tờ gốc đã kiểm tra *
          </label>
          <div style="display:flex;gap:10px;margin-bottom:12px;">
            <label style="flex:1;display:flex;align-items:center;gap:6px;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;cursor:pointer;font-size:12.5px;">
              <input type="radio" name="counter-verify-method" value="PHYSICAL_CCCD" checked style="accent-color:#166534;" />
              <span>CCCD bản gốc</span>
            </label>
            <label style="flex:1;display:flex;align-items:center;gap:6px;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;cursor:pointer;font-size:12.5px;">
              <input type="radio" name="counter-verify-method" value="VNEID" style="accent-color:#166534;" />
              <span>VNeID mức 2</span>
            </label>
          </div>
          ${proxyLast4Html}
          <label style="display:block;font-weight:600;font-size:12px;margin-bottom:4px;color:#475569;">
            Ghi chú đối chiếu (tùy chọn)
          </label>
          <input id="counter-verify-note" type="text" maxlength="250" placeholder="Ví dụ: Đã kiểm tra khớp mặt thật và thẻ gốc" style="width:100%;box-sizing:border-box;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;font-size:12.5px;margin-bottom:12px;" />
          <label style="display:flex;align-items:flex-start;gap:8px;font-size:12px;color:#166534;background:#F0FDF4;border:1px solid #BBF7D0;border-radius:8px;padding:9px 10px;cursor:pointer;">
            <input id="counter-verify-confirm" type="checkbox" style="margin-top:2px;accent-color:#166534;" />
            <span>${escapeHtml(confirmLabel)}</span>
          </label>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Xác nhận đã đối chiếu',
      cancelButtonText: 'Hủy',
      confirmButtonColor: '#15803D',
      cancelButtonColor: '#9CA3AF',
      preConfirm: () => {
        const checked = (
          document.getElementById('counter-verify-confirm') as HTMLInputElement | null
        )?.checked;
        if (!checked) {
          Swal.showValidationMessage(
            'Vui lòng tích cam kết đã đối chiếu trực tiếp giấy tờ gốc tại quầy.',
          );
          return false;
        }
        const rawLast4 = (
          document.getElementById('counter-verify-proxy-last4') as HTMLInputElement | null
        )?.value?.trim();
        if (rawLast4 && !/^\d{4}$/.test(rawLast4)) {
          Swal.showValidationMessage('4 số cuối CCCD người nhận hộ phải gồm đúng 4 chữ số.');
          return false;
        }
        const methodEl = document.querySelector(
          'input[name="counter-verify-method"]:checked',
        ) as HTMLInputElement | null;
        const note = (
          document.getElementById('counter-verify-note') as HTMLInputElement | null
        )?.value?.trim();
        return {
          verificationMethod: (methodEl?.value === 'VNEID' ? 'VNEID' : 'PHYSICAL_CCCD') as
            | 'PHYSICAL_CCCD'
            | 'VNEID',
          proxyIdLast4: rawLast4 || undefined,
          note: note || undefined,
        };
      },
    });

    if (!result.isConfirmed || !result.value) return;

    try {
      setSubmitting(true);
      await identityService.verifyBookingCounterIdentity(bookingId, result.value);
      toast?.success('Đã xác nhận đối chiếu CCCD bản gốc tại quầy.');
      await onUpdated?.();
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Không thể xác nhận đối chiếu CCCD.';
      toast?.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenSupportRequest = async () => {
    if (submitting) return;
    const reasonOptionsHtml = IDENTITY_REUPLOAD_REASON_OPTIONS.map(
      (opt) => `<option value="${opt.code}">${escapeHtml(opt.label)}</option>`,
    ).join('');

    let activeTab: 'REUPLOAD' | 'PROXY' = st.hasIdentityCard ? 'REUPLOAD' : 'PROXY';

    const result = await Swal.fire({
      title: 'Yêu cầu CCCD / Xác nhận nhận hộ',
      width: 510,
      html: `
        <div style="text-align:left;font-size:13px;color:#334155;">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px;">
            <button type="button" id="id-req-tab-reupload" style="padding:8px 10px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;border:1.5px solid ${activeTab === 'REUPLOAD' ? '#8E1B2E' : '#CBD5E1'};background:${activeTab === 'REUPLOAD' ? '#FFF1F2' : '#FFFFFF'};color:${activeTab === 'REUPLOAD' ? '#8E1B2E' : '#475569'};">
              Yêu cầu tải lại CCCD
            </button>
            <button type="button" id="id-req-tab-proxy" style="padding:8px 10px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;border:1.5px solid ${activeTab === 'PROXY' ? '#8E1B2E' : '#CBD5E1'};background:${activeTab === 'PROXY' ? '#FFF1F2' : '#FFFFFF'};color:${activeTab === 'PROXY' ? '#8E1B2E' : '#475569'};">
              Có người đến nhận hộ
            </button>
          </div>

          <div id="id-req-panel-reupload" style="display:${activeTab === 'REUPLOAD' ? 'block' : 'none'};">
            <p style="margin:0 0 10px;font-size:12px;color:#64748B;line-height:1.45;">
              Hệ thống sẽ gửi thông báo yêu cầu <strong>khách hàng tự tải lại ảnh CCCD mới</strong> và tạm khóa nút nhận áo cho tới khi ảnh được cập nhật.
            </p>
            <label style="display:block;font-weight:700;font-size:12px;margin-bottom:4px;">Lý do yêu cầu *</label>
            <select id="id-reupload-code" style="width:100%;box-sizing:border-box;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;font-size:12.5px;margin-bottom:10px;background:#FFFFFF;">
              ${reasonOptionsHtml}
            </select>
            <label style="display:block;font-weight:600;font-size:12px;margin-bottom:4px;">Mô tả cụ thể gửi khách</label>
            <textarea id="id-reupload-reason" rows="2" maxlength="300" placeholder="Ví dụ: Ảnh mặt trước bị lóa số, vui lòng chụp lại rõ nét..." style="width:100%;box-sizing:border-box;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;font-size:12.5px;resize:vertical;"></textarea>
          </div>

          <div id="id-req-panel-proxy" style="display:${activeTab === 'PROXY' ? 'block' : 'none'};">
            <p style="margin:0 0 10px;font-size:12px;color:#64748B;line-height:1.45;">
              Gửi thông báo xác minh đến <strong>tài khoản chính chủ đặt đơn</strong> để xác nhận ủy quyền cho người đang đứng tại quầy nhận hộ trang phục.
            </p>
            <div style="display:flex;flex-direction:column;gap:9px;">
              <div>
                <label style="display:block;font-weight:700;font-size:12px;margin-bottom:3px;">Họ tên người đến nhận hộ *</label>
                <input id="id-proxy-name" type="text" maxlength="100" value="${escapeHtml(st.pickupAuthorization?.proxyFullName || '')}" placeholder="Ví dụ: Nguyễn Văn B" style="width:100%;box-sizing:border-box;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;font-size:12.5px;" />
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                <div>
                  <label style="display:block;font-weight:700;font-size:12px;margin-bottom:3px;">Số điện thoại *</label>
                  <input id="id-proxy-phone" type="tel" maxlength="15" value="${escapeHtml(st.pickupAuthorization?.proxyPhone || '')}" placeholder="09xxxxxxxx" style="width:100%;box-sizing:border-box;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;font-size:12.5px;" />
                </div>
                <div>
                  <label style="display:block;font-weight:600;font-size:12px;margin-bottom:3px;">Mối quan hệ</label>
                  <input id="id-proxy-rel" type="text" maxlength="50" value="${escapeHtml(st.pickupAuthorization?.proxyRelationship || '')}" placeholder="Chồng / Người thân..." style="width:100%;box-sizing:border-box;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;font-size:12.5px;" />
                </div>
              </div>
              <div>
                <label style="display:block;font-weight:600;font-size:12px;margin-bottom:3px;">Ghi chú thêm (tùy chọn)</label>
                <input id="id-proxy-note" type="text" maxlength="250" placeholder="Ví dụ: Đang có mặt tại quầy nhận áo lúc 09:00" style="width:100%;box-sizing:border-box;border:1px solid #CBD5E1;border-radius:8px;padding:8px 10px;font-size:12.5px;" />
              </div>
              <div style="font-size:11.5px;color:#475569;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:8px 10px;line-height:1.45;">
                Chính chủ chỉ cần bấm <strong>Xác nhận ủy quyền</strong> (giữ nguyên CCCD chủ đơn). Sau đó cửa hàng kiểm tra CCCD bản gốc / VNeID của người nhận hộ ngay tại quầy.
              </div>
            </div>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: 'Gửi yêu cầu cho khách',
      cancelButtonText: 'Đóng',
      confirmButtonColor: '#8E1B2E',
      cancelButtonColor: '#9CA3AF',
      didOpen: () => {
        const btnR = document.getElementById('id-req-tab-reupload');
        const btnP = document.getElementById('id-req-tab-proxy');
        const pnlR = document.getElementById('id-req-panel-reupload');
        const pnlP = document.getElementById('id-req-panel-proxy');
        const sync = () => {
          if (pnlR) pnlR.style.display = activeTab === 'REUPLOAD' ? 'block' : 'none';
          if (pnlP) pnlP.style.display = activeTab === 'PROXY' ? 'block' : 'none';
          if (btnR) {
            btnR.style.borderColor = activeTab === 'REUPLOAD' ? '#8E1B2E' : '#CBD5E1';
            btnR.style.background = activeTab === 'REUPLOAD' ? '#FFF1F2' : '#FFFFFF';
            btnR.style.color = activeTab === 'REUPLOAD' ? '#8E1B2E' : '#475569';
          }
          if (btnP) {
            btnP.style.borderColor = activeTab === 'PROXY' ? '#8E1B2E' : '#CBD5E1';
            btnP.style.background = activeTab === 'PROXY' ? '#FFF1F2' : '#FFFFFF';
            btnP.style.color = activeTab === 'PROXY' ? '#8E1B2E' : '#475569';
          }
          Swal.resetValidationMessage();
        };
        btnR?.addEventListener('click', () => {
          activeTab = 'REUPLOAD';
          sync();
        });
        btnP?.addEventListener('click', () => {
          activeTab = 'PROXY';
          sync();
        });
      },
      preConfirm: () => {
        if (activeTab === 'REUPLOAD') {
          const reasonCode = (
            (document.getElementById('id-reupload-code') as HTMLSelectElement | null)?.value ||
            'OTHER'
          ) as IdentityReuploadReasonCode;
          const reason = (
            document.getElementById('id-reupload-reason') as HTMLTextAreaElement | null
          )?.value?.trim();
          return { mode: 'REUPLOAD' as const, reasonCode, reason: reason || undefined };
        }
        const proxyFullName = (
          document.getElementById('id-proxy-name') as HTMLInputElement | null
        )?.value?.trim();
        const proxyPhone = (
          document.getElementById('id-proxy-phone') as HTMLInputElement | null
        )?.value?.trim();
        const proxyRelationship = (
          document.getElementById('id-proxy-rel') as HTMLInputElement | null
        )?.value?.trim();
        const providerNote = (
          document.getElementById('id-proxy-note') as HTMLInputElement | null
        )?.value?.trim();

        if (!proxyFullName || proxyFullName.length < 2) {
          Swal.showValidationMessage('Vui lòng nhập họ tên người đến nhận hộ.');
          return false;
        }
        const cleanedPhone = (proxyPhone || '').replace(/[\s.-]/g, '');
        if (!/^(\+84|84|0)\d{8,10}$/.test(cleanedPhone)) {
          Swal.showValidationMessage('Số điện thoại người nhận hộ không hợp lệ.');
          return false;
        }
        return {
          mode: 'PROXY' as const,
          proxyFullName,
          proxyPhone: cleanedPhone,
          proxyRelationship: proxyRelationship || undefined,
          providerNote: providerNote || undefined,
        };
      },
    });

    if (!result.isConfirmed || !result.value) return;

    try {
      setSubmitting(true);
      if (result.value.mode === 'REUPLOAD') {
        await identityService.requestBookingIdentityReupload(bookingId, {
          reasonCode: result.value.reasonCode,
          reason: result.value.reason,
        });
        toast?.success('Đã gửi thông báo yêu cầu khách tải lại CCCD.');
      } else {
        await identityService.requestBookingPickupAuthorization(bookingId, {
          proxyFullName: result.value.proxyFullName,
          proxyPhone: result.value.proxyPhone,
          proxyRelationship: result.value.proxyRelationship,
          providerNote: result.value.providerNote,
        });
        toast?.success('Đã gửi yêu cầu xác nhận người nhận hộ tới chính chủ.');
      }
      await onUpdated?.();
    } catch (err: any) {
      const msg =
        err?.response?.data?.message || err?.message || 'Không thể gửi yêu cầu.';
      toast?.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const renderBadgeIcon = () => {
    switch (badge.key) {
      case 'PURGED':
        return <Shield size={13} color={badge.color} />;
      case 'COUNTER_VERIFIED':
        return <CheckCircle size={13} color={badge.color} />;
      case 'REUPLOAD_REQUIRED':
      case 'NEEDS_REVIEW':
        return <AlertTriangle size={13} color={badge.color} />;
      case 'AWAITING_COUNTER':
        return <Clock size={13} color={badge.color} />;
      default:
        return <Shield size={13} color={badge.color} />;
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
      {/* Main honest status pill + compact actions */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <span
          style={{
            color: badge.color,
            fontWeight: 600,
            fontSize: '12px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            background: badge.bg,
            border: `1px solid ${badge.border}`,
            padding: '3px 9px',
            borderRadius: '6px',
          }}
        >
          {renderBadgeIcon()}
          <span>
            {badge.label}
            {!st.isPurged && st.fullName ? ` • ${st.fullName}` : ''}
            {st.maskedId ? ` (${st.maskedId})` : ''}
          </span>
        </span>

        {st.hasIdentityCard && (
          <button
            type="button"
            onClick={onViewCccd}
            style={{
              background: '#FFF1F2',
              border: '1px solid #FECDD3',
              color: '#9F1239',
              borderRadius: '6px',
              padding: '4px 10px',
              fontSize: '11.5px',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
            title="Mở xem ảnh CCCD để đối chiếu trực tiếp tại quầy"
          >
            <ShieldCheck size={13} />
            <span>Xem ảnh CCCD</span>
          </button>
        )}

        {canVerifyCounter && (
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleVerifyCounter()}
            style={{
              background: '#15803D',
              border: 'none',
              color: '#FFFFFF',
              borderRadius: '6px',
              padding: '4px 11px',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: submitting ? 'not-allowed' : 'pointer',
              opacity: submitting ? 0.65 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <CheckCircle size={13} />
            <span>Xác nhận đã đối chiếu bản gốc</span>
          </button>
        )}

        {isPrePickup && (
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleOpenSupportRequest()}
            style={{
              background: '#FFFFFF',
              border: '1px solid #CBD5E1',
              color: '#334155',
              borderRadius: '6px',
              padding: '4px 10px',
              fontSize: '11.5px',
              fontWeight: 600,
              cursor: submitting ? 'not-allowed' : 'pointer',
              opacity: submitting ? 0.65 : 1,
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <ShieldAlert size={13} />
            <span>Yêu cầu CCCD / Nhận hộ</span>
          </button>
        )}
      </div>

      {/* Inline OCR warnings right outside viewer */}
      {!st.isPurged && st.hasIdentityCard && st.ocrWarnings.length > 0 && !st.isCounterVerified && (
        <div
          style={{
            background: '#FFF7ED',
            border: '1px solid #FDBA74',
            borderRadius: '7px',
            padding: '7px 10px',
            fontSize: '11.5px',
            color: '#9A3412',
            lineHeight: 1.45,
          }}
        >
          <strong>Lưu ý khi đối chiếu bản gốc:</strong>{' '}
          {st.ocrWarnings.map((w) => formatIdentityWarning(w)).join(' • ')}
        </div>
      )}

      {/* Counter verification receipt */}
      {st.isCounterVerified && st.counterVerification && (
        <div
          style={{
            background: '#F0FDF4',
            border: '1px solid #BBF7D0',
            borderRadius: '7px',
            padding: '6px 10px',
            fontSize: '11.5px',
            color: '#166534',
          }}
        >
          ✓ Đã đối chiếu{' '}
          <strong>
            {st.counterVerification.verificationMethod === 'VNEID'
              ? 'VNeID mức 2'
              : 'CCCD bản gốc'}
          </strong>
          {st.counterVerification.recipientNameSnapshot
            ? ` • ${st.counterVerification.recipientMode === 'PROXY' ? 'Người nhận hộ' : 'Chính chủ'}: ${st.counterVerification.recipientNameSnapshot}`
            : ''}
          {st.counterVerification.proxyIdLast4
            ? ` (CCCD ***${st.counterVerification.proxyIdLast4})`
            : ''}
          {st.counterVerification.verifiedAt
            ? ` • ${formatDateTimeVn(st.counterVerification.verifiedAt)}`
            : ''}
        </div>
      )}

      {/* Pending re-upload request banner */}
      {st.isReuploadPending && (
        <div
          style={{
            background: '#FEF2F2',
            border: '1px solid #FCA5A5',
            borderRadius: '7px',
            padding: '7px 10px',
            fontSize: '11.5px',
            color: '#991B1B',
            lineHeight: 1.45,
          }}
        >
          <strong>Đang chờ khách tải lại CCCD mới:</strong>{' '}
          {st.reuploadRequest?.reason || 'Chưa cập nhật lý do.'}
        </div>
      )}

      {/* Proxy authorization status banners */}
      {isProxyPending && st.pickupAuthorization && (
        <div
          style={{
            background: '#FFFBEB',
            border: '1px solid #FCD34D',
            borderRadius: '7px',
            padding: '7px 10px',
            fontSize: '11.5px',
            color: '#92400E',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <Clock size={14} style={{ flexShrink: 0 }} />
          <span>
            <strong>Chờ chính chủ duyệt nhận hộ:</strong>{' '}
            {st.pickupAuthorization.proxyFullName} ({st.pickupAuthorization.proxyPhone})
            {st.pickupAuthorization.proxyRelationship
              ? ` • ${st.pickupAuthorization.proxyRelationship}`
              : ''}
            . Chưa được bàn giao trước khi chính chủ xác nhận.
          </span>
        </div>
      )}

      {st.isProxyApproved && st.pickupAuthorization && (
        <div
          style={{
            background: '#ECFDF5',
            border: '1px solid #6EE7B7',
            borderRadius: '7px',
            padding: '7px 10px',
            fontSize: '11.5px',
            color: '#065F46',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
          }}
        >
          <UserCheck size={14} style={{ flexShrink: 0 }} />
          <span>
            <strong>Chính chủ đã ủy quyền nhận hộ:</strong>{' '}
            {st.pickupAuthorization.proxyFullName} ({st.pickupAuthorization.proxyPhone})
            {st.pickupAuthorization.proxyRelationship
              ? ` • ${st.pickupAuthorization.proxyRelationship}`
              : ''}
            {st.pickupAuthorization.respondedAt
              ? ` • Duyệt lúc ${formatDateTimeVn(st.pickupAuthorization.respondedAt)}`
              : ''}
          </span>
        </div>
      )}

      {isProxyRejected && st.pickupAuthorization && (
        <div
          style={{
            background: '#FEF2F2',
            border: '1.5px solid #EF4444',
            borderRadius: '7px',
            padding: '8px 10px',
            fontSize: '12px',
            color: '#991B1B',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '7px',
          }}
        >
          <UserX size={15} style={{ flexShrink: 0, marginTop: '1px' }} />
          <span>
            <strong>CẢNH BÁO — Chính chủ TỪ CHỐI ủy quyền nhận hộ</strong> (
            {st.pickupAuthorization.proxyFullName || 'người tại quầy'}). Lý do:{' '}
            {st.pickupAuthorization.rejectionReason || 'Không nhờ người nhận hộ'}.{' '}
            <strong>KHÔNG bàn giao trang phục!</strong>
          </span>
        </div>
      )}

      {/* Zero-storage policy hint / retention metadata */}
      {st.hasIdentityCard || summary?.retention ? (
        <div
          style={{
            fontSize: '11.5px',
            color: '#64748B',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '8px',
            alignItems: 'center',
          }}
        >
          <span>Chỉ xem trực tiếp để đối chiếu tại quầy</span>
          {summary?.retention?.status === 'LEGAL_HOLD' ? (
            <span style={{ color: '#B45309', fontWeight: 600 }}>
              • Đang tạm lưu ({summary.retention.legalHoldReason || 'Đang xử lý tranh chấp'})
            </span>
          ) : st.isPurged ? (
            <span>• Đã xóa ảnh gốc theo chính sách bảo mật</span>
          ) : typeof summary?.retention?.remainingSeconds === 'number' ? (
            <span>• {formatIdentityRemaining(summary.retention.remainingSeconds)}</span>
          ) : summary?.retention?.status === 'ACTIVE' ? (
            <span>• Tự động xóa sau 24 giờ khi hoàn tất / hủy đơn</span>
          ) : null}
        </div>
      ) : (
        <div style={{ fontSize: '11.5px', color: '#64748B' }}>
          Khách hàng sẽ tự tải ảnh CCCD trên tài khoản của mình; cửa hàng chỉ cần đối chiếu bản gốc tại quầy.
        </div>
      )}
    </div>
  );
};
