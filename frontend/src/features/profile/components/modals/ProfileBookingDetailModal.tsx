import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Camera,
  Download,
  XCircle,
  AlertTriangle,
  Calendar,
  MapPin,
  CheckSquare,
  MessageSquare,
  Phone,
  UserCheck
} from 'lucide-react';
import { Modal } from '../../../../components/common/Modal';
import { ImageWithFallback } from '../../../../shared/media/ImageWithFallback';
import { downloadPhotosAsZip, downloadSinglePhoto } from '../../../../utils/downloadUtils';
import { API_BASE_URL } from '../../../../config/env';
import { useToast } from '../../../../components/feedback/Toast';
import Swal from 'sweetalert2';
import { httpClient } from '../../../../services/httpClient';
import { chatService } from '../../../../services/chatService';
import { ROUTES } from '../../../../config/routes';
import { BookingContractsSection } from '../../../../components/contracts/BookingContractsSection';
import { getBookingStatusMeta, getPaymentTxStatusMeta } from '../../../../utils/bookingStatus';

interface ProfileBookingDetailModalProps {
  booking: any;
  user: any;
  onClose: () => void;
  onOpenReschedule: (item: any) => void;
  onOpenCancel: (booking: any) => void;
  onContinuePayment: (bookingId: string) => void | Promise<void>;
  onOpenReview: (item: any) => void;
  bookingIncident?: any;
  onIncidentResponse?: (agree: boolean) => void;
  onOpenLocationChange?: (schedule: any) => void;
  onRefreshBooking?: () => void;
}

export const ProfileBookingDetailModal: React.FC<ProfileBookingDetailModalProps> = ({
  booking,
  user,
  onClose,
  onOpenReschedule,
  onOpenCancel,
  onContinuePayment,
  onOpenReview,
  bookingIncident,
  onIncidentResponse,
  onOpenLocationChange,
  onRefreshBooking,
}) => {
  const toast = useToast();
  const navigate = useNavigate();
  const [openingChatKey, setOpeningChatKey] = useState<'staff' | 'studio' | null>(null);
  const [isContinuingPayment, setIsContinuingPayment] = useState(false);
  if (!booking) return null;

  const formatDate = (dateString?: string | null) => {
    if (!dateString) return 'Chưa cập nhật';
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return dateString;
    return date.toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  };

  const paymentStatusLabels: Record<string, { label: string; color: string; bg: string }> = {
    UNPAID: { label: 'Chưa thanh toán', color: '#C0392B', bg: '#FDEDEC' },
    PARTIALLY_PAID: { label: 'Thanh toán một phần', color: '#D35400', bg: '#FDEBD0' },
    PAID: getPaymentTxStatusMeta('PAID'),
    REFUNDED: getBookingStatusMeta('REFUNDED'),
  };

  const matchStatus = getBookingStatusMeta(booking.status);
  const payStatus = booking.paymentSummary?.paymentStatus || booking.paymentStatus || 'UNPAID';
  const matchPayStatus = paymentStatusLabels[payStatus] || getPaymentTxStatusMeta(payStatus);

  // Financial values
  const grandTotal = booking.pricingSummary?.grandTotal || booking.totalAmount || 0;
  const depositTotal = booking.pricingSummary?.depositTotal || 0;
  const serviceSubTotal = booking.pricingSummary?.subTotal || Math.max(0, grandTotal - depositTotal);
  const serviceFee = booking.pricingSummary?.serviceFee || 0;
  const discountAmount = booking.discountAmount || booking.pricingSummary?.discountAmount || booking.pricingSummary?.voucherDiscountTotal || 0;
  const isPaid = booking.status !== 'PENDING_PAYMENT' && booking.status !== 'WAITING_PAYMENT';

  // Delivered photos
  const photos = booking.deliveredPhotos && booking.deliveredPhotos.length > 0 ? booking.deliveredPhotos : [];
  const driveUrl = booking.deliveryDriveUrl;

  // Photoshoot vs Rental check
  const isPhotoshootBooking =
    booking.bookingType === 'PHOTOGRAPHY' ||
    booking.bookingType === 'COMBO' ||
    booking.items?.some((it: any) => it.itemType === 'PHOTOGRAPHY_PACKAGE');

  const photoshootSchedule = booking.schedules?.find(
    (s: any) => s.scheduleType === 'PHOTOSHOOT'
  );
  const assignedStaffSnap = photoshootSchedule?.assignedStaffSnapshot || null;
  const assignedStaffTargetId =
    assignedStaffSnap?.linkedUserId ||
    photoshootSchedule?.assignedStaffId?.toString?.() ||
    photoshootSchedule?.assignedStaffId ||
    null;
  const photoProviderId =
    photoshootSchedule?.providerId?.toString?.() ||
    photoshootSchedule?.providerId ||
    booking.items?.find((it: any) => it.itemType === 'PHOTOGRAPHY_PACKAGE')?.providerId?._id?.toString?.() ||
    booking.items?.find((it: any) => it.itemType === 'PHOTOGRAPHY_PACKAGE')?.providerId?.toString?.() ||
    booking.providerIds?.[0]?.toString?.() ||
    null;

  const handleOpenChatTarget = async (targetId: string | null, kind: 'staff' | 'studio') => {
    if (!targetId) {
      toast.error('Chưa có thông tin tài khoản trò chuyện cho lựa chọn này.');
      return;
    }
    try {
      setOpeningChatKey(kind);
      const room = await chatService.getOrCreateRoom(targetId);
      onClose();
      navigate(ROUTES.CHAT, { state: { activeRoomId: room.id } });
    } catch (err: any) {
      toast.error(err?.message || 'Không thể mở cuộc trò chuyện lúc này.');
    } finally {
      setOpeningChatKey(null);
    }
  };

  const shootLocationAddress =
    photoshootSchedule?.locationSnapshot?.address ||
    photoshootSchedule?.locationAddress ||
    booking.items?.find((it: any) => it.itemType === 'PHOTOGRAPHY_PACKAGE')?.shootLocation;

  const rentalItem = booking.items?.find(
    (it: any) => it.itemType === 'PRODUCT' || it.pickupReturnLocationSnapshot?.address
  );
  const pickupAddress =
    rentalItem?.pickupReturnLocationSnapshot?.address ||
    booking.pickupReturnLocationSnapshot?.address;

  return (
    <Modal
      isOpen={true}
      onClose={onClose}
      title={`CHI TIẾT ĐƠN HÀNG: ${booking.bookingCode}`}
      maxWidth="720px"
    >
      <div className="lume-modal-content-box animate-fade-in" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {/* Status badges row */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #ECE5DB', paddingBottom: '14px' }}>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', color: '#7D736B' }}>Trạng thái đơn:</span>
            <span
              style={{
                display: 'inline-flex',
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: 750,
                backgroundColor: matchStatus.bg,
                color: matchStatus.color,
                textTransform: 'uppercase'
              }}
            >
              {matchStatus.label}
            </span>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', color: '#7D736B' }}>Thanh toán:</span>
            <span
              style={{
                display: 'inline-flex',
                padding: '4px 10px',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: 750,
                backgroundColor: matchPayStatus.bg,
                color: matchPayStatus.color,
                textTransform: 'uppercase'
              }}
            >
              {matchPayStatus.label}
            </span>
          </div>
        </div>

        {/* Customer Information Banner */}
        <div style={{ backgroundColor: '#FCFAF7', padding: '16px 20px', borderRadius: '12px', border: '1px solid #ECE5DB' }}>
          <h4 style={{ fontSize: '12.5px', fontWeight: 800, color: '#8E1B2E', marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
            Thông tin người đặt
          </h4>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px 20px', fontSize: '13px', color: '#4A3F35' }}>
            <span>Người đặt: <strong style={{ color: '#231F20' }}>{user?.fullName || booking.customerName || 'Khách hàng'}</strong></span>
            <span>Số điện thoại: <strong style={{ color: '#231F20' }}>{user?.phone || booking.customerPhone || 'Chưa cập nhật'}</strong></span>
            <span style={{ gridColumn: '1 / -1' }}>Email: <strong style={{ color: '#231F20' }}>{user?.email || booking.customerEmail || '—'}</strong></span>
          </div>
        </div>

        {/* Incident / Damage notice if applicable */}
        {bookingIncident && (
          <div style={{ backgroundColor: '#FFF5F5', border: '1px solid #FEB2B2', borderRadius: '12px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#C53030', fontWeight: 750, fontSize: '13px' }}>
              <AlertTriangle size={15} /> <span>YÊU CẦU ĐỀN BÙ SỰ CỐ: {(bookingIncident.requestedAmount || 0).toLocaleString('vi-VN')}đ</span>
            </div>
            <p style={{ fontSize: '12.5px', color: '#4A5568', margin: 0, lineHeight: 1.5 }}>
              {bookingIncident.description || 'Sự cố hỏng trang phục cần bồi thường.'}
            </p>
            {bookingIncident.status === 'PENDING_CUSTOMER' && onIncidentResponse && (
              <div style={{ display: 'flex', gap: '10px', marginTop: '6px' }}>
                <button
                  type="button"
                  onClick={() => onIncidentResponse(true)}
                  style={{ padding: '6px 14px', backgroundColor: '#27AE60', color: 'white', border: 'none', borderRadius: '6px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                >
                  Đồng ý đền bù
                </button>
                <button
                  type="button"
                  onClick={() => onIncidentResponse(false)}
                  style={{ padding: '6px 14px', backgroundColor: '#C0392B', color: 'white', border: 'none', borderRadius: '6px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                >
                  Khiếu nại Admin
                </button>
              </div>
            )}
          </div>
        )}

        {/* Photography Delivered Photos */}
        {(photos.length > 0 || driveUrl) && (
          <div style={{ backgroundColor: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '12px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#1D4ED8', fontWeight: 800, fontSize: '13.5px' }}>
                <Camera size={16} />
                <span>ẢNH KẾT QUẢ TỪ NHIẾP ẢNH GIA</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {driveUrl && (
                  <a
                    href={driveUrl}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      background: '#2563EB',
                      color: 'white',
                      borderRadius: '6px',
                      padding: '6px 12px',
                      fontSize: '12px',
                      fontWeight: 700,
                      textDecoration: 'none'
                    }}
                  >
                    🔗 Mở Kho Ảnh Gốc (Google Drive)
                  </a>
                )}
                {photos.length > 0 && (
                  <button
                    onClick={() => {
                      const zipName = `anh_chup_${booking.bookingCode || 'ket_qua'}.zip`;
                      void downloadPhotosAsZip(photos, zipName, toast);
                    }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      background: '#1D4ED8',
                      color: 'white',
                      border: 'none',
                      borderRadius: '6px',
                      padding: '6px 10px',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    <Download size={12} /> Tải tất cả ({photos.length})
                  </button>
                )}
              </div>
            </div>

            {photos.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {photos.map((photo: string, index: number) => {
                  const photoUrl = photo.startsWith('http') ? photo : `${API_BASE_URL}${photo}`;
                  return (
                    <div key={index} style={{ position: 'relative', width: '76px', height: '76px', borderRadius: '8px', overflow: 'hidden', border: '1px solid #BFDBFE' }}>
                      <a href={photoUrl} target="_blank" rel="noreferrer" style={{ display: 'block', width: '100%', height: '100%' }}>
                        <img src={photoUrl} alt={`Ảnh ${index + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </a>
                      <button
                        type="button"
                        onClick={() => void downloadSinglePhoto(photoUrl, `photo_${index + 1}.jpg`)}
                        style={{
                          position: 'absolute',
                          bottom: '3px',
                          right: '3px',
                          background: 'rgba(29, 78, 216, 0.85)',
                          color: 'white',
                          border: 'none',
                          borderRadius: '4px',
                          padding: '3px',
                          cursor: 'pointer'
                        }}
                        title="Tải xuống"
                      >
                        <Download size={11} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Cancellation Reason Display */}
        {booking.status === 'CANCELLED' && booking.cancellation?.reason && (
          <div style={{ backgroundColor: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#DC2626', fontWeight: 750, fontSize: '13px' }}>
              <XCircle size={15} /> <span>LÝ DO HỦY ĐƠN</span>
            </div>
            <p style={{ fontSize: '13px', color: '#7F1D1D', margin: 0, fontWeight: 500 }}>
              {booking.cancellation.reason}
            </p>
          </div>
        )}

        {/* Assigned Photographer Staff & Direct Chat Card */}
        {isPhotoshootBooking && photoshootSchedule && (
          <div style={{ backgroundColor: '#FCF9F2', border: '1px solid #E7DAC9', borderRadius: '12px', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#8E1B2E', fontWeight: 800, fontSize: '13px', textTransform: 'uppercase' }}>
                <UserCheck size={15} />
                <span>Thợ chụp phụ trách</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                {!assignedStaffSnap &&
                  photoshootSchedule.executionMode === 'OWNER_SELF' &&
                  !['PENDING_PAYMENT', 'DEPOSIT_PAID'].includes(String(booking.status || '').toUpperCase()) && (
                    <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#FFF1F2', color: '#8E1B2E', border: '1px solid #FECDD3' }}>
                      Chủ Studio trực tiếp chụp
                    </span>
                  )}
                {photoshootSchedule.checkedInAt && (
                  <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#FFFBEB', color: '#B45309' }}>
                    {!assignedStaffSnap && photoshootSchedule.executionMode === 'OWNER_SELF'
                      ? 'Chủ Studio đã check-in'
                      : 'Thợ đã check-in'}
                  </span>
                )}
                {photoshootSchedule.shootFinishedAt && (
                  <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#ECFDF5', color: '#047857' }}>
                    Đã chụp xong
                  </span>
                )}
              </div>
            </div>

            {assignedStaffSnap ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  {assignedStaffSnap.avatarUrl ? (
                    <img src={assignedStaffSnap.avatarUrl} alt={assignedStaffSnap.name} style={{ width: '40px', height: '40px', borderRadius: '999px', objectFit: 'cover' }} />
                  ) : (
                    <div style={{ width: '40px', height: '40px', borderRadius: '999px', backgroundColor: '#F5E6E8', color: '#8E1B2E', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '14px' }}>
                      {assignedStaffSnap.name?.charAt(0)?.toUpperCase() || 'T'}
                    </div>
                  )}
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 750, color: '#231F20' }}>
                      {assignedStaffSnap.name}
                      {assignedStaffSnap.specialty ? ` · ${assignedStaffSnap.specialty}` : ''}
                    </div>
                    {assignedStaffSnap.phone && (
                      <div style={{ fontSize: '12.5px', color: '#6B5E54' }}>
                        SĐT liên hệ: <strong>{assignedStaffSnap.phone}</strong>
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {assignedStaffTargetId && (
                    <button
                      type="button"
                      disabled={openingChatKey === 'staff'}
                      onClick={() => handleOpenChatTarget(assignedStaffTargetId, 'staff')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#8E1B2E', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                    >
                      <MessageSquare size={13} />
                      <span>{openingChatKey === 'staff' ? 'Đang mở...' : 'Chat với thợ chụp'}</span>
                    </button>
                  )}
                  {assignedStaffSnap.phone && (
                    <a
                      href={`tel:${assignedStaffSnap.phone}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#FFFFFF', color: '#3F362F', border: '1px solid #D8CAB9', borderRadius: '8px', padding: '7px 12px', fontSize: '12px', fontWeight: 700, textDecoration: 'none' }}
                    >
                      <Phone size={13} />
                      <span>Gọi thợ</span>
                    </a>
                  )}
                  {photoProviderId && (
                    <button
                      type="button"
                      disabled={openingChatKey === 'studio'}
                      onClick={() => handleOpenChatTarget(photoProviderId, 'studio')}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#FFFFFF', color: '#3F362F', border: '1px solid #D8CAB9', borderRadius: '8px', padding: '7px 12px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                    >
                      <MessageSquare size={13} />
                      <span>Chat với Studio</span>
                    </button>
                  )}
                </div>
              </div>
            ) : photoshootSchedule.executionMode === 'OWNER_SELF' &&
              !['PENDING_PAYMENT', 'DEPOSIT_PAID'].includes(String(booking.status || '').toUpperCase()) ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', fontSize: '12.5px', color: '#4A3F35' }}>
                <span>
                  <strong style={{ color: '#231F20' }}>Chủ Studio trực tiếp phụ trách</strong> buổi chụp này cho bạn.
                </span>
                {photoProviderId && (
                  <button
                    type="button"
                    disabled={openingChatKey === 'studio'}
                    onClick={() => handleOpenChatTarget(photoProviderId, 'studio')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#8E1B2E', color: '#FFFFFF', border: 'none', borderRadius: '8px', padding: '7px 12px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <MessageSquare size={13} />
                    <span>Chat với Studio</span>
                  </button>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', fontSize: '12.5px', color: '#6B5E54' }}>
                <span>Studio sẽ phân công thợ chụp phụ trách trước giờ chụp.</span>
                {photoProviderId && (
                  <button
                    type="button"
                    disabled={openingChatKey === 'studio'}
                    onClick={() => handleOpenChatTarget(photoProviderId, 'studio')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#FFFFFF', color: '#3F362F', border: '1px solid #D8CAB9', borderRadius: '8px', padding: '6px 11px', fontSize: '12px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <MessageSquare size={13} />
                    <span>Chat với Studio</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Location change trigger if photoshoots present */}
        {isPhotoshootBooking && booking.status === 'CONFIRMED' && photoshootSchedule && onOpenLocationChange && (
          <div style={{ padding: '14px 18px', backgroundColor: '#EFF6FF', borderRadius: '12px', border: '1px solid #BFDBFE', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <MapPin size={18} color="#2563EB" style={{ flexShrink: 0 }} />
              <span style={{ fontSize: '13px', color: '#1E40AF', fontWeight: 600 }}>
                Địa điểm chụp: <strong>{shootLocationAddress || 'Theo thỏa thuận với thợ ảnh'}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onOpenLocationChange(photoshootSchedule)}
              style={{ padding: '6px 14px', backgroundColor: '#2563EB', color: 'white', border: 'none', borderRadius: '6px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}
            >
              Đổi địa điểm
            </button>
          </div>
        )}

        {/* Store pickup & return location for Ao Dai rentals */}
        {pickupAddress && (
          <div style={{ padding: '14px 18px', backgroundColor: '#FDF8F6', borderRadius: '12px', border: '1px solid #F5E6E0', display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
            <MapPin size={18} color="#8E1B2E" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div style={{ fontSize: '13px', color: '#574D4F', lineHeight: 1.5 }}>
              <span style={{ fontWeight: 600, color: '#8E1B2E' }}>Địa chỉ nhận & trả đồ (lấy tại cửa hàng): </span>
              <strong style={{ color: '#231F20' }}>{pickupAddress}</strong>
            </div>
          </div>
        )}

        {/* Items details */}
        <div>
          <h4 style={{ fontSize: '12.5px', fontWeight: 800, color: '#8E1B2E', textTransform: 'uppercase', letterSpacing: '0.03em', margin: '0 0 14px 0' }}>
            Danh sách dịch vụ & sản phẩm
          </h4>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {booking.items?.map((item: any, idx: number) => {
              const isProduct = item.itemType === 'PRODUCT';
              const pkgObj = item.photographyPackageId && typeof item.photographyPackageId === 'object' ? item.photographyPackageId : null;
              const prodObj = isProduct && item.productId && typeof item.productId === 'object' ? item.productId : null;

              const itemName = prodObj?.name || pkgObj?.name || item.name || (isProduct ? 'Sản phẩm áo dài' : 'Gói chụp ảnh');
              const itemImage = prodObj?.images?.[0] || pkgObj?.coverImage || item.image || item.productImage;

              return (
                <div key={idx} style={{ display: 'flex', gap: '16px', border: '1px solid #ECE5DB', borderRadius: '12px', padding: '16px 18px', backgroundColor: '#FFFFFF', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
                  <ImageWithFallback
                    src={itemImage || undefined}
                    alt={itemName}
                    fallback={<div style={{ width: '74px', height: '90px', borderRadius: '8px', background: '#F8F5F1' }} aria-hidden="true" />}
                    style={{ width: '74px', height: '90px', objectFit: 'cover', borderRadius: '8px' }}
                  />

                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <h5 style={{ fontSize: '14px', fontWeight: 750, color: '#231F20', margin: 0 }}>{itemName}</h5>
                        {['COMPLETED', 'RETURNED'].includes(booking.status) && (
                          item.isReviewed ? (
                            <span style={{ color: '#10B981', fontSize: '11.5px', fontWeight: 700 }}>Đã đánh giá</span>
                          ) : (
                            <button
                              onClick={() => onOpenReview({ ...item, bookingId: booking._id, booking })}
                              style={{
                                padding: '4px 10px',
                                backgroundColor: '#8E1B2E',
                                color: 'white',
                                border: 'none',
                                borderRadius: '6px',
                                fontSize: '11px',
                                fontWeight: 700,
                                cursor: 'pointer'
                              }}
                            >
                              Đánh giá
                            </button>
                          )
                        )}
                      </div>

                      <div style={{ fontSize: '12px', color: '#7D736B', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        {isProduct ? (
                          <>
                            <span>Kích cỡ: <strong>{item.selectedSize || item.size || 'M'}</strong> • Màu sắc: <strong>{item.selectedColor || item.color || 'Đỏ'}</strong></span>
                            {(item.rentalFrom || item.startDate) && (
                              <span>Thời gian thuê: <strong>{formatDate(item.rentalFrom || item.startDate)}</strong>{item.rentalTo ? ` đến ${formatDate(item.rentalTo || item.endDate)}` : ''}</span>
                            )}
                          </>
                        ) : (
                          <span>Khung giờ chụp: <strong>{item.shootTimeSlot || '09:00 - 11:00'}</strong> • Ngày: <strong>{formatDate(item.shootDate)}</strong></span>
                        )}
                        {item.shootLocation && <span>Địa điểm: <strong>{item.shootLocation}</strong></span>}
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '8px', borderTop: '1px dashed #ECE5DB', paddingTop: '8px' }}>
                      <span style={{ fontSize: '11.5px', color: '#7D736B' }}>
                        {item.unitPrice?.toLocaleString('vi-VN')}đ x {item.quantity || 1}
                      </span>
                      <strong style={{ fontSize: '14px', color: '#8E1B2E' }}>
                        {((item.unitPrice || 0) * (item.quantity || 1)).toLocaleString('vi-VN')}đ
                      </strong>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Electronic Contracts */}
        <BookingContractsSection
          bookingId={booking._id}
          bookingStatus={booking.status}
          viewerRole="customer"
          title="Hợp đồng thuê điện tử"
          hideWhenEmpty={true}
        />

        {/* Financial Summary */}
        <div style={{ marginLeft: 'auto', width: '340px', display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '1px solid #ECE5DB', paddingTop: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
            <span>Giá dịch vụ / thuê:</span>
            <span style={{ fontWeight: 600 }}>{serviceSubTotal.toLocaleString('vi-VN')}đ</span>
          </div>

          {depositTotal > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
              <span>Tiền cọc tài sản trang phục:</span>
              <span style={{ fontWeight: 600, color: '#0284C7' }}>{depositTotal.toLocaleString('vi-VN')}đ</span>
            </div>
          )}

          {serviceFee > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
              <span>Phí dịch vụ:</span>
              <span style={{ fontWeight: 600 }}>{serviceFee.toLocaleString('vi-VN')}đ</span>
            </div>
          )}

          {discountAmount > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#059669' }}>
              <span>Ưu đãi giảm giá:</span>
              <span>-{discountAmount.toLocaleString('vi-VN')}đ</span>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '15px', fontWeight: 800, color: '#231F20', borderTop: '1px dashed #ECE5DB', paddingTop: '10px' }}>
            <span>Tổng thanh toán:</span>
            <span style={{ color: '#8E1B2E' }}>{grandTotal.toLocaleString('vi-VN')}đ</span>
          </div>

          {isPaid && (
            <div style={{ fontSize: '11.5px', color: '#059669', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', padding: '6px 10px', borderRadius: '6px', textAlign: 'center', marginTop: '6px', fontWeight: 700 }}>
              ✅ Đã thanh toán đầy đủ qua PayOS
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', borderTop: '1px solid #ECE5DB', paddingTop: '20px' }}>
          {(booking.status === 'CONFIRMED' || booking.status === 'DEPOSIT_PAID') && (
            <button
              onClick={() => onOpenReschedule(booking.items?.[0])}
              style={{
                padding: '8px 18px',
                borderRadius: '8px',
                fontSize: '12.5px',
                fontWeight: 700,
                backgroundColor: '#2563EB',
                color: 'white',
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <Calendar size={14} /> Đổi lịch hẹn
            </button>
          )}

          {['PICKUP_PENDING', 'READY_FOR_PICKUP'].includes(booking.status) && (
            <button
              onClick={async () => {
                let selectedFiles: File[] = [];
                const result = await Swal.fire({
                  title: 'Xác nhận đã nhận áo dài',
                  html: `
                    <div style="text-align: left; font-size: 13.5px; color: #4A3F35; line-height: 1.6;">
                      <p style="margin-bottom: 12px;">
                        Bạn xác nhận đã nhận áo dài từ cửa hàng cho đơn <strong>#${booking.bookingCode}</strong>?
                      </p>
                      <div style="background-color: #F8F5F1; border: 1px dashed #DED7CB; border-radius: 8px; padding: 12px; margin-bottom: 12px;">
                        <label style="display: block; font-weight: 700; margin-bottom: 6px; color: #8E1B2E; font-size: 13px;">
                          📸 Tải ảnh hiện trạng áo lúc nhận (Khuyến nghị):
                        </label>
                        <input
                          type="file"
                          id="swal-modal-pickup-photos"
                          accept="image/*"
                          multiple
                          style="width: 100%; font-size: 12px;"
                        />
                        <small style="color: #7D736B; display: block; margin-top: 4px; font-size: 11px;">
                          Chụp rõ áo và phụ kiện để làm bằng chứng bảo vệ quyền lợi tiền cọc.
                        </small>
                      </div>
                      <p style="margin: 0; font-size: 12px; color: #059669; font-weight: 600;">
                        ✓ Sau khi xác nhận, thời gian thuê sẽ chính thức bắt đầu tính.
                      </p>
                    </div>
                  `,
                  showCancelButton: true,
                  confirmButtonText: 'Xác nhận nhận áo',
                  cancelButtonText: 'Đóng',
                  confirmButtonColor: '#059669',
                  cancelButtonColor: '#7D736B',
                  didOpen: () => {
                    const input = document.getElementById('swal-modal-pickup-photos') as HTMLInputElement;
                    if (input) {
                      input.addEventListener('change', (e: any) => {
                        selectedFiles = Array.from(e.target.files || []);
                      });
                    }
                  },
                  preConfirm: async () => {
                    try {
                      Swal.showLoading();
                      const uploadedUrls: string[] = [];
                      for (const file of selectedFiles) {
                        const formData = new FormData();
                        formData.append('file', file);
                        try {
                          const res: any = await httpClient.post('/bookings/upload-reference', formData);
                          if (res?.url) uploadedUrls.push(res.url);
                        } catch (e) {
                          console.warn('Lỗi tải ảnh:', e);
                        }
                      }
                      await httpClient.post(`/bookings/${booking._id}/customer-confirm-pickup`, {
                        evidencePhotos: uploadedUrls.length > 0 ? uploadedUrls : undefined
                      });
                      return true;
                    } catch (err: any) {
                      Swal.showValidationMessage(err?.message || 'Có lỗi xảy ra khi xác nhận nhận áo.');
                      return false;
                    }
                  }
                });

                if (result.isConfirmed) {
                  await Swal.fire({
                    icon: 'success',
                    title: 'Nhận áo thành công!',
                    text: 'Đơn thuê đã chuyển sang trạng thái Đang thuê.',
                    confirmButtonColor: '#8E1B2E'
                  });
                  onRefreshBooking?.();
                  onClose();
                }
              }}
              style={{
                padding: '8px 18px',
                borderRadius: '8px',
                fontSize: '12.5px',
                fontWeight: 700,
                backgroundColor: '#059669',
                color: 'white',
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <CheckSquare size={14} /> Xác nhận đã nhận áo
            </button>
          )}

          {booking.status === 'PENDING_PAYMENT' && (
            <button
              type="button"
              disabled={isContinuingPayment}
              onClick={() => {
                if (isContinuingPayment) return;
                setIsContinuingPayment(true);
                void Promise.resolve(onContinuePayment(booking._id)).finally(() => {
                  setIsContinuingPayment(false);
                });
              }}
              style={{
                padding: '8px 20px',
                borderRadius: '8px',
                fontSize: '12.5px',
                fontWeight: 750,
                backgroundColor: '#8E1B2E',
                color: 'white',
                border: 'none',
                cursor: isContinuingPayment ? 'not-allowed' : 'pointer',
                opacity: isContinuingPayment ? 0.55 : 1,
                transition: 'opacity 0.15s ease',
              }}
            >
              {isContinuingPayment ? 'Đang chuyển thanh toán...' : 'Tiếp tục thanh toán'}
            </button>
          )}

          {!['COMPLETED', 'CANCELLED', 'RETURNED'].includes(booking.status) && (
            <button
              onClick={() => onOpenCancel(booking)}
              style={{
                padding: '8px 16px',
                borderRadius: '8px',
                fontSize: '12.5px',
                fontWeight: 700,
                backgroundColor: '#FEE2E2',
                color: '#DC2626',
                border: 'none',
                cursor: 'pointer'
              }}
            >
              Hủy đơn
            </button>
          )}

          <button
            onClick={onClose}
            style={{
              padding: '8px 20px',
              borderRadius: '8px',
              fontSize: '12.5px',
              fontWeight: 700,
              backgroundColor: '#FFFFFF',
              border: '1px solid #DED7CB',
              color: '#574D4F',
              cursor: 'pointer'
            }}
          >
            Đóng
          </button>
        </div>
      </div>
    </Modal>
  );
};
