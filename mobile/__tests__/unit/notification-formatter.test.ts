import type { NotificationItem } from '@/types/notification';
import { formatNotification } from '@/utils/notificationFormatter';

const makeNotification = (
  overrides: Partial<NotificationItem> = {},
): NotificationItem => ({
  _id: 'notif-1',
  title: 'Cập nhật đơn hàng',
  content: 'Thông báo từ hệ thống',
  type: 'BOOKING',
  isRead: false,
  createdAt: '2026-11-15T10:00:00.000Z',
  ...overrides,
});

describe('formatNotification', () => {
  it('translates raw BE status transitions like PICKUP_PENDING to Vietnamese', () => {
    const formatted = formatNotification(
      makeNotification({
        content:
          'Đơn hàng VH-9912 của bạn đã chuyển sang trạng thái: PICKUP_PENDING',
        metadata: { bookingId: 'bk-123' },
      }),
    );

    expect(formatted.statusCode).toBe('PICKUP_PENDING');
    expect(formatted.category).toBe('HANDOVER');
    expect(formatted.title).toBe('Cổ phục đã sẵn sàng bàn giao');
    expect(formatted.content).toContain('Đơn #VH-9912');
    expect(formatted.content).not.toContain('PICKUP_PENDING');
    expect(formatted.actionRequired).toBe(true);
    expect(formatted.bookingId).toBe('bk-123');
  });

  it('translates RETURN_PENDING and COMPLETED accurately', () => {
    const incident = formatNotification(
      makeNotification({
        content: 'Đơn hàng VH-404 cập nhật trạng thái: RETURN_PENDING',
        metadata: { bookingId: 'bk-404' },
      }),
    );
    expect(incident.category).toBe('DISPUTE');
    expect(incident.title).toBe('Cần xác nhận biên bản sự cố trả đồ');
    expect(incident.actionRequired).toBe(true);

    const completed = formatNotification(
      makeNotification({
        content: 'Đơn #VH-555 chuyển trạng thái: COMPLETED',
      }),
    );
    expect(completed.category).toBe('REFUND');
    expect(completed.title).toBe('Hoàn tất đơn & Giải phóng cọc');
    expect(completed.actionRequired).toBe(false);
  });

  it('supports metadata.newStatus and contract notifications', () => {
    const byMeta = formatNotification(
      makeNotification({
        content: 'Hợp đồng cần xác nhận',
        metadata: {
          bookingId: 'bk-888',
          bookingCode: 'VH-888',
          newStatus: 'PENDING_PAYMENT',
        },
      }),
    );
    expect(byMeta.category).toBe('CONTRACT');
    expect(byMeta.content).toContain('Đơn #VH-888');
    expect(byMeta.actionRequired).toBe(true);

    const contractDoc = formatNotification(
      makeNotification({
        type: 'CONTRACT_SIGNED',
        title: 'Đã ký Hợp đồng điện tử',
        content: 'Bản PDF hợp đồng đã sẵn sàng.',
        metadata: { contractId: 'ct-1', bookingId: 'bk-888' },
      }),
    );
    expect(contractDoc.category).toBe('CONTRACT');
    expect(contractDoc.contractId).toBe('ct-1');
  });

  it('formats WEATHER notifications with dedicated category, icon and actionRequired flag', () => {
    const alert = formatNotification(
      makeNotification({
        type: 'WEATHER',
        title: 'Cảnh báo thời tiết xấu',
        content: 'Dự báo mưa lớn tại Đại Nội. Hãy chọn Plan B để đổi lịch chụp.',
        metadata: { bookingId: 'bk-weather-1' },
      }),
    );

    expect(alert.category).toBe('WEATHER');
    expect(alert.categoryLabel).toBe('THỜI TIẾT');
    expect(alert.icon).toBe('cloud-outline');
    expect(alert.actionRequired).toBe(true);
    expect(alert.bookingId).toBe('bk-weather-1');

    const info = formatNotification(
      makeNotification({
        type: 'WEATHER',
        title: 'Hoàn tất cập nhật điểm chụp',
        content: 'Lịch chụp mới đã được cập nhật thuận lợi.',
      }),
    );
    expect(info.category).toBe('WEATHER');
    expect(info.actionRequired).toBe(false);
  });

  it('formats CUSTOMER_RETURN_REQUESTED and preserves local-sync rental banner copy with targetRole', () => {
    const returnNotif = formatNotification(
      makeNotification({
        title: 'Cập nhật trả đồ',
        content: 'Đơn #VH-RET9 khách hẹn trả áo và gửi ảnh kiểm chứng',
        metadata: {
          bookingId: 'bk-ret-9',
          bookingCode: 'VH-RET9',
          newStatus: 'RETURN_PENDING',
          targetRole: 'provider',
        },
      }),
    );
    expect(returnNotif.category).toBe('RETURN');
    expect(returnNotif.title).toBe('Khách hàng đã gửi yêu cầu trả đồ');
    expect(returnNotif.targetRole).toBe('provider');
    expect(returnNotif.actionRequired).toBe(true);

    const localSyncNotif = formatNotification(
      makeNotification({
        _id: 'local-sync-handover-1',
        title: 'Đã có ảnh bàn giao #VH-HV1',
        content: 'Tiệm vừa tải ảnh bàn giao cổ phục. Vui lòng kiểm tra và xác nhận đã nhận áo.',
        metadata: {
          bookingId: 'bk-hv',
          bookingCode: 'VH-HV1',
          stage: 'HANDOVER_AWAITING_CUSTOMER',
          targetRole: 'customer',
        },
      }),
    );
    expect(localSyncNotif.category).toBe('HANDOVER');
    expect(localSyncNotif.title).toBe('Đã có ảnh bàn giao #VH-HV1');
    expect(localSyncNotif.content).toContain('Tiệm vừa tải ảnh bàn giao cổ phục');
    expect(localSyncNotif.targetRole).toBe('customer');
    expect(localSyncNotif.actionRequired).toBe(true);
  });

  it('formats OVERDUE, LOST_ITEM, late warnings, and Domino Recovery notifications accurately', () => {
    const overdueStatus = formatNotification(
      makeNotification({
        content: 'Đơn hàng VH-OV1 đã chuyển sang trạng thái: OVERDUE',
        metadata: { bookingId: 'bk-ov1' },
      }),
    );
    expect(overdueStatus.category).toBe('OVERDUE');
    expect(overdueStatus.categoryLabel).toBe('QUÁ HẠN TRẢ ĐỒ');
    expect(overdueStatus.actionRequired).toBe(true);

    const overdueAlert = formatNotification(
      makeNotification({
        title: 'Cảnh báo: Đơn thuê áo dài trễ hạn 1 giờ',
        content: 'Đơn hàng #VH-OV1 đã trễ 1 giờ. Tiền phạt hiện tại: 50.000đ.',
      }),
    );
    expect(overdueAlert.category).toBe('OVERDUE');
    expect(overdueAlert.actionRequired).toBe(true);

    const lostNotif = formatNotification(
      makeNotification({
        title: 'Đề xuất xác nhận mất đồ (LOST_ITEM)',
        content: 'Đơn hàng #VH-OV1 đã quá hạn 24 giờ.',
      }),
    );
    expect(lostNotif.category).toBe('DISPUTE');
    expect(lostNotif.actionRequired).toBe(true);

    const dominoNotif = formatNotification(
      makeNotification({
        title: 'Hỗ trợ Domino Recovery',
        content: 'Hệ thống gửi bạn phương án đổi mẫu thay thế miễn phí.',
      }),
    );
    expect(dominoNotif.category).toBe('BOOKING');
    expect(dominoNotif.actionRequired).toBe(true);
  });

  it('maps unprepared handover SLA notifications to mobile roles and actions', () => {
    const customerWarning = formatNotification(
      makeNotification({
        title: 'Cảnh báo: Shop chưa chuẩn bị áo dài đúng hẹn',
        content: 'Bạn có thể yêu cầu hoàn tiền 100% trong chi tiết đơn.',
        metadata: {
          bookingId: 'bk-sla-customer',
          reminderKey: 'unprepared_warn_customer_bk-sla-customer',
          slaEvent: 'UNPREPARED_HANDOVER_WARNING',
          targetRole: 'customer',
        },
      }),
    );
    expect(customerWarning.category).toBe('REFUND');
    expect(customerWarning.targetRole).toBe('customer');
    expect(customerWarning.actionRequired).toBe(true);
    expect(customerWarning.bookingId).toBe('bk-sla-customer');

    const providerWarning = formatNotification(
      makeNotification({
        title: 'Khẩn: Đơn hàng chưa chuẩn bị áo dài',
        content: 'Vui lòng chuẩn bị và gửi ảnh bàn giao ngay.',
        metadata: {
          bookingId: 'bk-sla-provider',
          reminderKey: 'unprepared_warn_provider_bk-sla-provider_shop-1',
          slaEvent: 'UNPREPARED_HANDOVER_WARNING',
          targetRole: 'provider',
        },
      }),
    );
    expect(providerWarning.category).toBe('HANDOVER');
    expect(providerWarning.targetRole).toBe('provider');
    expect(providerWarning.actionRequired).toBe(true);
  });

  it('maps refund-started and refund-completed notifications as informational refund updates', () => {
    const started = formatNotification(
      makeNotification({
        title: 'Đã tạo yêu cầu hoàn tiền 100%',
        content: 'Yêu cầu hoàn tiền đang được cổng thanh toán xử lý.',
        metadata: {
          bookingId: 'bk-refund-started',
          refundStatus: 'REFUND_PENDING',
          slaEvent: 'UNPREPARED_HANDOVER_REFUND_STARTED',
          targetRole: 'customer',
        },
      }),
    );
    expect(started.category).toBe('REFUND');
    expect(started.actionRequired).toBe(false);

    const completed = formatNotification(
      makeNotification({
        type: 'PAYMENT',
        title: 'Hoàn tiền hoàn tất',
        content: 'Cổng thanh toán đã xác nhận hoàn trả tiền.',
        metadata: {
          bookingId: 'bk-refund-completed',
          refundStatus: 'COMPLETED',
          targetRole: 'customer',
        },
      }),
    );
    expect(completed.category).toBe('REFUND');
    expect(completed.targetRole).toBe('customer');
    expect(completed.actionRequired).toBe(false);
  });
});
