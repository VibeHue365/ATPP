import React, { useState } from 'react';
import Swal from 'sweetalert2';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  MapPin,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { httpClient } from '../../../../services/httpClient';
import { API_BASE_URL } from '../../../../config/env';
import {
  staffApi,
  type ScheduleAvailableStaffItem,
  type StaffChatSupervisionResponse,
} from '../../staff/staffApi';
import {
  formatCheckInDistance,
  resolveScheduleExecutionMode,
} from '../utils/photoshootHelpers';

interface OrderStaffAssignmentCardProps {
  orderId: string;
  bookingStatus: string;
  schedule: any;
  sessionLabel?: string;
  toast: any;
  onOrderRefreshed?: (freshOrder: any) => void;
  fetchOrders?: (silent?: boolean, force?: boolean) => Promise<void>;
}

const formatTime = (value?: string | null) => {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
};

export const OrderStaffAssignmentCard: React.FC<
  OrderStaffAssignmentCardProps
> = ({
  orderId,
  bookingStatus,
  schedule,
  sessionLabel,
  toast,
  onOrderRefreshed,
  fetchOrders,
}) => {
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [availableStaff, setAvailableStaff] = useState<
    ScheduleAvailableStaffItem[]
  >([]);
  const [ownerSelfAvailable, setOwnerSelfAvailable] = useState(true);
  const [ownerSelfConflictReason, setOwnerSelfConflictReason] = useState<string | null>(null);
  const [selectedStaffId, setSelectedStaffId] = useState<string>('');
  const [reassignReason, setReassignReason] = useState('');
  const [savingAssign, setSavingAssign] = useState(false);
  const [rejectingCheckIn, setRejectingCheckIn] = useState(false);

  const [isChatOpen, setIsChatOpen] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [chatData, setChatData] =
    useState<StaffChatSupervisionResponse | null>(null);

  if (!schedule?._id) return null;

  const isTerminal = [
    'IN_PROGRESS',
    'AWAITING_REVIEW',
    'COMBO_PHOTOS_APPROVED',
    'RETURNED',
    'CANCELLED',
    'COMPLETED',
    'REFUNDED',
    'PARTIALLY_REFUNDED',
  ].includes((bookingStatus || '').toUpperCase());
  const assignedSnap = schedule.assignedStaffSnapshot;
  const execMode = resolveScheduleExecutionMode(schedule);
  const distInfo = formatCheckInDistance(schedule.checkInDistanceMeters);
  const resolvedCheckInPhoto = schedule.checkInPhotoUrl
    ? schedule.checkInPhotoUrl.startsWith('http')
      ? schedule.checkInPhotoUrl
      : `${API_BASE_URL}${schedule.checkInPhotoUrl}`
    : null;

  const openPicker = async () => {
    setIsPickerOpen(true);
    setSelectedStaffId(
      schedule.assignedStaffId?.toString?.() ||
        (schedule.executionMode === 'OWNER_SELF' ? '__OWNER_SELF__' : ''),
    );
    setReassignReason('');
    try {
      setLoadingStaff(true);
      const res = await staffApi.getAvailableStaffForSchedule(
        orderId,
        schedule._id,
      );
      setAvailableStaff(res.staff || []);
      setOwnerSelfAvailable(res.ownerSelfAvailable !== false);
      setOwnerSelfConflictReason(res.ownerSelfConflictReason ?? null);
    } catch (err: any) {
      toast?.error?.(
        err?.message || 'Không thể tải danh sách thợ chụp cho lịch này.',
      );
      setIsPickerOpen(false);
    } finally {
      setLoadingStaff(false);
    }
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedStaffId) {
      toast?.error?.('Vui lòng chọn thợ chụp hoặc chế độ Chủ Studio tự chụp.');
      return;
    }
    try {
      setSavingAssign(true);
      if (selectedStaffId === '__OWNER_SELF__') {
        await staffApi.assignOwnerSelfToSchedule(orderId, schedule._id, {
          ...(reassignReason.trim() ? { reason: reassignReason.trim() } : {}),
        });
        toast?.success?.('Đã cập nhật: Chủ Studio trực tiếp phụ trách ca chụp.');
      } else {
        await staffApi.assignStaffToSchedule(orderId, schedule._id, {
          staffId: selectedStaffId,
          ...(reassignReason.trim() ? { reason: reassignReason.trim() } : {}),
        });
        toast?.success?.('Đã cập nhật phân công thợ chụp.');
      }
      setIsPickerOpen(false);
      const fresh = await httpClient.get<any>(`/api/bookings/${orderId}`);
      if (fresh) {
        onOrderRefreshed?.(fresh);
      }
      await fetchOrders?.(true, true);
    } catch (err: any) {
      toast?.error?.(err?.message || 'Không thể phân công thợ chụp.');
    } finally {
      setSavingAssign(false);
    }
  };

  const handleRejectCheckIn = async () => {
    const result = await Swal.fire({
      title: 'Yêu cầu thợ check-in lại',
      html: `<p style="font-size:13px;color:#475569;margin:0;text-align:left;line-height:1.5;">Ảnh check-in hiện tại sẽ được thu hồi và mở khóa lại nút Check-in để thợ chụp lại đúng tại điểm hẹn.</p>`,
      input: 'textarea',
      inputLabel: 'Lý do yêu cầu check-in lại (bắt buộc)',
      inputPlaceholder: 'VD: Ảnh không rõ bối cảnh điểm hẹn / sai vị trí...',
      showCancelButton: true,
      confirmButtonColor: '#D97706',
      cancelButtonColor: '#9CA3AF',
      confirmButtonText: 'Gửi yêu cầu check-in lại',
      cancelButtonText: 'Hủy',
      inputValidator: (value) => {
        if (!value || !value.trim()) {
          return 'Vui lòng nhập lý do để thợ biết cần chụp lại gì.';
        }
        return null;
      },
    });
    if (!result.isConfirmed || !result.value) return;
    try {
      setRejectingCheckIn(true);
      await staffApi.rejectScheduleCheckIn(orderId, schedule._id, {
        reason: String(result.value).trim(),
      });
      toast?.success?.('Đã yêu cầu thợ chụp check-in lại tại điểm hẹn.');
      const fresh = await httpClient.get<any>(`/api/bookings/${orderId}`);
      if (fresh) {
        onOrderRefreshed?.(fresh);
      }
      await fetchOrders?.(true, true);
    } catch (err: any) {
      toast?.error?.(err?.message || 'Không thể gửi yêu cầu check-in lại.');
    } finally {
      setRejectingCheckIn(false);
    }
  };

  const openSupervisionChat = async () => {
    setIsChatOpen(true);
    try {
      setLoadingChat(true);
      const data = await staffApi.getStaffChatSupervision(
        orderId,
        schedule.assignedStaffId || undefined,
      );
      setChatData(data);
    } catch (err: any) {
      toast?.error?.(
        err?.message || 'Không thể tải lịch sử chat Khách ↔ Thợ.',
      );
      setIsChatOpen(false);
    } finally {
      setLoadingChat(false);
    }
  };

  return (
    <div
      style={{
        background: '#FCF9F2',
        border: '1px solid #E7DAC9',
        borderRadius: '12px',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontSize: '13px',
            fontWeight: 800,
            color: '#8E1B2E',
          }}
        >
          <Camera size={16} />
          <span>
            Điều phối Thợ chụp phụ trách{sessionLabel ? ` · ${sessionLabel}` : ''}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {!isTerminal && (
            <button
              type="button"
              onClick={openPicker}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                background: '#8E1B2E',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: '8px',
                padding: '6px 11px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <RefreshCw size={12} />
              <span>
                {assignedSnap
                  ? 'Đổi thợ / Chế độ'
                  : execMode === 'OWNER_SELF'
                    ? 'Đổi / Giao cho thợ'
                    : 'Chọn thợ chụp'}
              </span>
            </button>
          )}

          {schedule.checkedInAt && !isTerminal && execMode === 'ASSIGNED_STAFF' && (
            <button
              type="button"
              disabled={rejectingCheckIn}
              onClick={() => void handleRejectCheckIn()}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                background: '#FFFBEB',
                color: '#B45309',
                border: '1px solid #FDE68A',
                borderRadius: '8px',
                padding: '6px 11px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: rejectingCheckIn ? 'not-allowed' : 'pointer',
              }}
            >
              <RotateCcw size={12} />
              <span>{rejectingCheckIn ? 'Đang gửi...' : 'Yêu cầu check-in lại'}</span>
            </button>
          )}

          {assignedSnap && (
            <button
              type="button"
              onClick={openSupervisionChat}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                background: '#FFFFFF',
                color: '#3F362F',
                border: '1px solid #D8CAB9',
                borderRadius: '8px',
                padding: '6px 11px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Eye size={12} />
              <span>Xem chat Khách ↔ Thợ (Chỉ đọc)</span>
            </button>
          )}
        </div>
      </div>

      {/* Current staff summary */}
      {assignedSnap ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            background: '#FFFFFF',
            borderRadius: '10px',
            padding: '10px 12px',
            border: '1px solid #ECE5DB',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '999px',
                background: '#F5E6E8',
                color: '#8E1B2E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '13px',
              }}
            >
              {assignedSnap.name?.charAt(0)?.toUpperCase() || 'T'}
            </div>
            <div>
              <div style={{ fontSize: '13.5px', fontWeight: 750, color: '#231F20' }}>
                {assignedSnap.name}
                {assignedSnap.specialty ? ` · ${assignedSnap.specialty}` : ''}
              </div>
              {assignedSnap.phone && (
                <div style={{ fontSize: '12px', color: '#6B5E54' }}>
                  SĐT: {assignedSnap.phone}
                </div>
              )}
              {execMode === 'OWNER_SELF' && (
                <div style={{ fontSize: '11px', color: '#B45309', fontWeight: 650, marginTop: '2px' }}>
                  Chưa có TK Cổng Thợ · Studio xác nhận thay khi chụp
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
            {!schedule.checkedInAt && execMode === 'ASSIGNED_STAFF' && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#EFF6FF',
                  color: '#1D4ED8',
                  padding: '3px 9px',
                  borderRadius: '999px',
                }}
              >
                Chờ thợ check-in ảnh
              </span>
            )}
            {schedule.checkedInAt && !schedule.shootStartedAt && bookingStatus === 'CONFIRMED' && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#ECFDF5',
                  color: '#047857',
                  border: '1px solid #A7F3D0',
                  padding: '3px 9px',
                  borderRadius: '999px',
                }}
              >
                ✓ Đã check-in · Chờ Studio bắt đầu
              </span>
            )}
            {schedule.checkedInAt && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#FFFBEB',
                  color: '#B45309',
                  padding: '3px 8px',
                  borderRadius: '999px',
                }}
              >
                Check-in: {formatTime(schedule.checkedInAt)}
              </span>
            )}
            {distInfo && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: distInfo.isFar ? '#FEF2F2' : '#ECFDF5',
                  color: distInfo.isFar ? '#B91C1C' : '#047857',
                  padding: '3px 8px',
                  borderRadius: '999px',
                }}
              >
                <MapPin size={11} />
                <span>{distInfo.text}</span>
              </span>
            )}
            {resolvedCheckInPhoto && (
              <a
                href={resolvedCheckInPhoto}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#FFFFFF',
                  color: '#8E1B2E',
                  border: '1px solid #F0DADC',
                  padding: '2px 8px 2px 3px',
                  borderRadius: '999px',
                  textDecoration: 'none',
                }}
              >
                <img
                  src={resolvedCheckInPhoto}
                  alt="Ảnh check-in"
                  style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '999px',
                    objectFit: 'cover',
                  }}
                />
                <span>Ảnh check-in</span>
              </a>
            )}
            {schedule.checkInOverride && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#FEF3C7',
                  color: '#92400E',
                  padding: '3px 8px',
                  borderRadius: '999px',
                }}
              >
                Studio check-in thay
              </span>
            )}
            {schedule.shootFinishedAt && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#ECFDF5',
                  color: '#047857',
                  padding: '3px 8px',
                  borderRadius: '999px',
                }}
              >
                Check-out: {formatTime(schedule.shootFinishedAt)}
              </span>
            )}
          </div>
        </div>
      ) : execMode === 'OWNER_SELF' && (bookingStatus || '').toUpperCase() !== 'DEPOSIT_PAID' ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '8px',
            background: '#FFFFFF',
            borderRadius: '10px',
            padding: '10px 12px',
            border: '1px solid #DBEAFE',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '34px',
                height: '34px',
                borderRadius: '999px',
                background: '#EFF6FF',
                color: '#1D4ED8',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 800,
                fontSize: '13px',
              }}
            >
              C
            </div>
            <div>
              <div style={{ fontSize: '13.5px', fontWeight: 750, color: '#1E3A8A' }}>
                Chủ Studio trực tiếp chụp ca này
              </div>
              <div style={{ fontSize: '12px', color: '#475569' }}>
                Chế độ tự thực hiện — Chủ Studio check-in ảnh &amp; bắt đầu buổi chụp
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
            {schedule.checkedInAt && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#FFFBEB',
                  color: '#B45309',
                  padding: '3px 8px',
                  borderRadius: '999px',
                }}
              >
                Check-in: {formatTime(schedule.checkedInAt)}
              </span>
            )}
            {distInfo && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: distInfo.isFar ? '#FEF2F2' : '#ECFDF5',
                  color: distInfo.isFar ? '#B91C1C' : '#047857',
                  padding: '3px 8px',
                  borderRadius: '999px',
                }}
              >
                <MapPin size={11} />
                <span>{distInfo.text}</span>
              </span>
            )}
            {resolvedCheckInPhoto && (
              <a
                href={resolvedCheckInPhoto}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#FFFFFF',
                  color: '#8E1B2E',
                  border: '1px solid #F0DADC',
                  padding: '2px 8px 2px 3px',
                  borderRadius: '999px',
                  textDecoration: 'none',
                }}
              >
                <img
                  src={resolvedCheckInPhoto}
                  alt="Ảnh check-in"
                  style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '999px',
                    objectFit: 'cover',
                  }}
                />
                <span>Ảnh check-in</span>
              </a>
            )}
            {schedule.shootFinishedAt && (
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  background: '#ECFDF5',
                  color: '#047857',
                  padding: '3px 8px',
                  borderRadius: '999px',
                }}
              >
                Kết thúc: {formatTime(schedule.shootFinishedAt)}
              </span>
            )}
          </div>
        </div>
      ) : (
        <div
          style={{
            fontSize: '12.5px',
            color: '#92400E',
            background: '#FFFBEB',
            padding: '8px 12px',
            borderRadius: '8px',
            border: '1px solid #FDE68A',
          }}
        >
          Chưa phân công thợ cụ thể cho lịch chụp này. Bấm{' '}
          <strong>Chọn thợ chụp</strong> để chỉ định thợ (hoặc chọn Chủ Studio tự chụp).
        </div>
      )}

      {schedule.checkInRejectedReason && !schedule.checkedInAt && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '12px',
            color: '#9A3412',
            background: '#FFF7ED',
            border: '1px solid #FED7AA',
            padding: '7px 10px',
            borderRadius: '8px',
          }}
        >
          <AlertTriangle size={14} />
          <span>
            <strong>Đã yêu cầu thợ check-in lại:</strong> {schedule.checkInRejectedReason}
          </span>
        </div>
      )}

      {(schedule.checkInOverrideReason || schedule.finishOverrideReason) && (
        <div style={{ fontSize: '12px', color: '#92400E' }}>
          <strong>Ghi chú xác nhận thay:</strong>{' '}
          {[schedule.checkInOverrideReason, schedule.finishOverrideReason]
            .filter(Boolean)
            .join(' · ')}
        </div>
      )}

      {schedule.staffFieldNote && (
        <div style={{ fontSize: '12px', color: '#4A3F35' }}>
          <strong>Ghi chú tác nghiệp từ thợ:</strong> {schedule.staffFieldNote}
        </div>
      )}

      {/* Inline Staff Reassignment Picker */}
      {isPickerOpen && (
        <form
          onSubmit={handleAssignSubmit}
          style={{
            background: '#FFFFFF',
            border: '1px solid #D8CAB9',
            borderRadius: '10px',
            padding: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <strong style={{ fontSize: '13px' }}>
              Chọn thợ chụp phù hợp cho ca này
            </strong>
            <button
              type="button"
              onClick={() => setIsPickerOpen(false)}
              style={{ background: 'none', border: 'none', cursor: 'pointer' }}
            >
              <X size={15} />
            </button>
          </div>

          {loadingStaff ? (
            <div style={{ fontSize: '12.5px', color: '#7D736B' }}>
              Đang kiểm tra lịch rảnh/bận từng thợ...
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {availableStaff.map((st) => {
                const disabled = !st.available && !st.isCurrentAssigned;
                return (
                  <label
                    key={st.staffId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      padding: '8px 10px',
                      borderRadius: '8px',
                      border:
                        selectedStaffId === st.staffId
                          ? '1.5px solid #8E1B2E'
                          : '1px solid #ECE5DB',
                      background: disabled ? '#F9FAFB' : '#FFFFFF',
                      opacity: disabled ? 0.65 : 1,
                      cursor: disabled ? 'not-allowed' : 'pointer',
                      fontSize: '12.5px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <input
                        type="radio"
                        name={`assign-staff-${schedule._id}`}
                        checked={selectedStaffId === st.staffId}
                        disabled={disabled}
                        onChange={() => setSelectedStaffId(st.staffId)}
                      />
                      <div>
                        <strong>{st.name}</strong>
                        {st.specialty ? ` · ${st.specialty}` : ''}
                        <div style={{ fontSize: '11.5px', color: '#6B5E54' }}>
                          {st.phone}
                        </div>
                        {st.hasLinkedAccount === false && (
                          <div style={{ fontSize: '11px', color: '#B45309', fontWeight: 600 }}>
                            Chưa có TK Cổng Thợ · Studio xác nhận thay
                          </div>
                        )}
                      </div>
                    </div>

                    {st.available ? (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          color: '#047857',
                          background: '#ECFDF5',
                          padding: '2px 8px',
                          borderRadius: '999px',
                        }}
                      >
                        {st.isCurrentAssigned ? 'Đang phụ trách' : 'Đang rảnh'}
                      </span>
                    ) : (
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          color: '#B91C1C',
                          background: '#FEF2F2',
                          padding: '2px 8px',
                          borderRadius: '999px',
                        }}
                      >
                        {st.conflictReason || 'Đang bận'}
                      </span>
                    )}
                  </label>
                );
              })}

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border:
                    selectedStaffId === '__OWNER_SELF__'
                      ? '1.5px solid #8E1B2E'
                      : '1px solid #DBEAFE',
                  background: !ownerSelfAvailable ? '#F9FAFB' : '#F8FAFF',
                  opacity: !ownerSelfAvailable ? 0.65 : 1,
                  cursor: !ownerSelfAvailable ? 'not-allowed' : 'pointer',
                  fontSize: '12.5px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <input
                    type="radio"
                    name={`assign-staff-${schedule._id}`}
                    checked={selectedStaffId === '__OWNER_SELF__'}
                    disabled={!ownerSelfAvailable}
                    onChange={() => setSelectedStaffId('__OWNER_SELF__')}
                  />
                  <div>
                    <strong>Chủ Studio trực tiếp chụp ca này</strong>
                    <div style={{ fontSize: '11.5px', color: '#475569' }}>
                      Tự check-in ảnh &amp; thực hiện buổi chụp
                    </div>
                  </div>
                </div>
                {ownerSelfAvailable ? (
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#1D4ED8',
                      background: '#EFF6FF',
                      padding: '2px 8px',
                      borderRadius: '999px',
                    }}
                  >
                    Chủ chụp
                  </span>
                ) : (
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 700,
                      color: '#B91C1C',
                      background: '#FEF2F2',
                      padding: '2px 8px',
                      borderRadius: '999px',
                    }}
                  >
                    {ownerSelfConflictReason || 'Trùng lịch'}
                  </span>
                )}
              </label>
            </div>
          )}

          <input
            type="text"
            placeholder="Lý do điều phối / đổi thợ (tuỳ chọn)"
            value={reassignReason}
            onChange={(e) => setReassignReason(e.target.value)}
            style={{
              border: '1px solid #D8CAB9',
              borderRadius: '8px',
              padding: '7px 10px',
              fontSize: '12.5px',
            }}
          />

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setIsPickerOpen(false)}
              style={{
                border: '1px solid #D8CAB9',
                background: '#FFFFFF',
                borderRadius: '8px',
                padding: '6px 12px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Đóng
            </button>
            <button
              type="submit"
              disabled={savingAssign || !selectedStaffId}
              style={{
                border: 'none',
                background: '#8E1B2E',
                color: '#FFFFFF',
                borderRadius: '8px',
                padding: '6px 14px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: savingAssign ? 'not-allowed' : 'pointer',
              }}
            >
              {savingAssign ? 'Đang lưu...' : 'Xác nhận phân công'}
            </button>
          </div>
        </form>
      )}

      {/* Read-Only Supervision Chat Modal */}
      {isChatOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(20, 16, 14, 0.52)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1300,
            padding: '16px',
          }}
          role="dialog"
          aria-modal="true"
        >
          <div
            style={{
              background: '#FFFFFF',
              borderRadius: '16px',
              width: '100%',
              maxWidth: '580px',
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 20px 50px rgba(0,0,0,0.28)',
            }}
          >
            <div
              style={{
                padding: '16px 20px',
                borderBottom: '1px solid #ECE5DB',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <MessageSquare size={18} color="#8E1B2E" />
                <strong style={{ fontSize: '15px' }}>
                  Giám sát trao đổi Khách ↔ Thợ ({chatData?.bookingCode || 'Đơn hàng'})
                </strong>
              </div>
              <button
                type="button"
                onClick={() => setIsChatOpen(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <div
              style={{
                background: '#FFFBEB',
                borderBottom: '1px solid #FDE68A',
                padding: '10px 20px',
                fontSize: '12px',
                color: '#92400E',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                fontWeight: 600,
              }}
            >
              <ShieldCheck size={14} />
              <span>
                Chế độ giám sát chỉ đọc — Chủ Studio xem nội dung trao đổi và
                không gửi tin nhắn trực tiếp vào luồng này.
              </span>
            </div>

            <div
              style={{
                padding: '16px 20px',
                overflowY: 'auto',
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                background: '#FAF8F5',
              }}
            >
              {loadingChat ? (
                <div style={{ textAlign: 'center', padding: '24px', color: '#7D736B', fontSize: '13px' }}>
                  Đang tải lịch sử hội thoại...
                </div>
              ) : !chatData || chatData.messages.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '24px', color: '#7D736B', fontSize: '13px' }}>
                  {chatData?.note || 'Chưa có tin nhắn nào giữa khách và thợ.'}
                </div>
              ) : (
                chatData.messages.map((msg) => {
                  const isStaffSender =
                    chatData.staff?.linkedUserId &&
                    msg.senderId === chatData.staff.linkedUserId;
                  return (
                    <div
                      key={msg._id}
                      style={{
                        alignSelf: isStaffSender ? 'flex-end' : 'flex-start',
                        maxWidth: '80%',
                        background: isStaffSender ? '#8E1B2E' : '#FFFFFF',
                        color: isStaffSender ? '#FFFFFF' : '#231F20',
                        border: isStaffSender ? 'none' : '1px solid #ECE5DB',
                        borderRadius: '12px',
                        padding: '9px 13px',
                        fontSize: '13px',
                      }}
                    >
                      <div
                        style={{
                          fontSize: '10.5px',
                          fontWeight: 700,
                          opacity: 0.8,
                          marginBottom: '3px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        {isStaffSender ? (
                          <CheckCircle2 size={10} />
                        ) : (
                          <UserCheck size={10} />
                        )}
                        <span>
                          {isStaffSender
                            ? chatData.staff?.name || 'Thợ chụp'
                            : chatData.customer?.fullName || 'Khách hàng'}
                        </span>
                      </div>
                      <div>{msg.messageText}</div>
                      <div
                        style={{
                          fontSize: '10px',
                          opacity: 0.72,
                          marginTop: '4px',
                          textAlign: 'right',
                        }}
                      >
                        {formatTime(msg.createdAt)}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
