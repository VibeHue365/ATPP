// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Swal from 'sweetalert2';
import { ToastProvider } from '../src/components/feedback/Toast';
import {
  OrderDetailDrawer,
  formatRescheduleBannerData,
} from '../src/features/provider-dashboard/orders/components/OrderDetailDrawer';
import {
  RefundManagement,
  validateApproveRefundAmount,
} from '../src/pages/admin/components/RefundManagement';
import { httpClient } from '../src/services/httpClient';

vi.mock('sweetalert2', () => ({
  default: {
    fire: vi.fn(),
  },
}));

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('OrderDetailDrawer reschedule fix (BUG-LOG-06 & BUG-DBL-08)', () => {
  it('formats real Ao Dai rental and photography reschedule dates, countdown, and reason', () => {
    const nowMs = new Date('2026-12-16T10:00:00.000Z').getTime();

    const rentalDisplay = formatRescheduleBannerData(
      {
        itemType: 'PRODUCT',
        rentalFrom: '2026-12-18T00:00:00.000Z',
        rentalTo: '2026-12-19T00:00:00.000Z',
        rescheduleRequest: {
          status: 'PENDING',
          newRentalFrom: '2026-12-25T00:00:00.000Z',
          newRentalTo: '2026-12-26T00:00:00.000Z',
          lockedExpiresAt: '2026-12-16T15:00:00.000Z',
          customerReason: 'Đổi sang 25/12 vì trời mưa',
        },
      },
      nowMs,
    );

    expect(rentalDisplay.oldScheduleText).toBe('18/12/2026 - 19/12/2026');
    expect(rentalDisplay.newScheduleText).toBe('25/12/2026 - 26/12/2026');
    expect(rentalDisplay.remainingText).toBe('Còn 5 giờ');
    expect(rentalDisplay.reasonText).toBe('Đổi sang 25/12 vì trời mưa');

    const photoDisplay = formatRescheduleBannerData(
      {
        itemType: 'PHOTOGRAPHY_PACKAGE',
        shootDate: '2026-12-20',
        shootTimeSlot: '08:00 - 11:00',
        rescheduleRequest: {
          status: 'PENDING',
          newShootDate: '2026-12-24',
          newShootTimeSlot: '14:00 - 17:00',
          lockedExpiresAt: '2026-12-16T09:00:00.000Z',
          customerReason: '   ',
        },
      },
      nowMs,
    );

    expect(photoDisplay.oldScheduleText).toBe('20/12/2026 • 08:00 - 11:00');
    expect(photoDisplay.newScheduleText).toBe('24/12/2026 • 14:00 - 17:00');
    expect(photoDisplay.remainingText).toBe('Đã hết hạn phản hồi');
    expect(photoDisplay.reasonText).toBeNull();
  });

  it('renders real reschedule request data and prevents double-clicking approve/reject', async () => {
    vi.mocked(httpClient.get).mockResolvedValue([] as any);

    let finishResolve!: () => void;
    const resolveRescheduleRequest = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishResolve = resolve;
        }),
    );

    const pendingItem = {
      _id: 'item-1',
      itemType: 'PRODUCT',
      name: 'Mây Trắng Ngàn Năm',
      selectedSize: 'L',
      selectedColor: 'RED',
      quantity: 1,
      unitPrice: 300000,
      depositAmount: 140000,
      rentalFrom: '2026-12-18T00:00:00.000Z',
      rentalTo: '2026-12-19T00:00:00.000Z',
      rescheduleRequest: {
        status: 'PENDING',
        newRentalFrom: '2026-12-25T00:00:00.000Z',
        newRentalTo: '2026-12-26T00:00:00.000Z',
        lockedExpiresAt: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
        customerReason: 'Em muốn đổi sang ngày 25/12/2026 vì trời mưa to',
      },
    };

    const order: any = {
      _id: 'bk-99001',
      id: '#BK99001',
      bookingCode: 'BK99001',
      bookingType: 'AODAI_RENTAL',
      status: 'CONFIRMED',
      rawStatus: 'CONFIRMED',
      customerName: 'Ding Le',
      customerEmail: 'dinhleabc55@gmail.com',
      customerInitials: 'DL',
      productName: 'Mây Trắng Ngàn Năm',
      totalAmount: 440000,
      date: '15/12/2026',
      items: [pendingItem],
      pricingSummary: { subTotal: 300000, depositTotal: 140000, grandTotal: 440000 },
      paymentSummary: { totalPaid: 440000, paymentStatus: 'PAID' },
    };

    render(
      <ToastProvider>
        <OrderDetailDrawer
          order={order}
          orders={[order]}
          onClose={vi.fn()}
          onSelectOrder={vi.fn()}
          resolveRescheduleRequest={resolveRescheduleRequest}
          changeOrderStatus={vi.fn().mockResolvedValue(true)}
          onOpenIncidentReport={vi.fn()}
          onOpenChat={vi.fn()}
          onOpenFulfillmentModal={vi.fn()}
          toast={{ success: vi.fn(), error: vi.fn(), info: vi.fn() } as any}
          fetchOrders={vi.fn().mockResolvedValue(undefined)}
        />
      </ToastProvider>,
    );

    expect(screen.getByText(/Lịch cũ: 18\/12\/2026 - 19\/12\/2026/)).toBeTruthy();
    expect(screen.getByText(/Lịch mới: 25\/12\/2026 - 26\/12\/2026/)).toBeTruthy();
    expect(screen.getByText(/Em muốn đổi sang ngày 25\/12\/2026 vì trời mưa to/)).toBeTruthy();
    expect(screen.queryByText(/27\/07\/2024/)).toBeNull();
    expect(screen.queryByText(/28\/07\/2024/)).toBeNull();

    const acceptBtn = screen.getByRole('button', { name: 'Chấp nhận' }) as HTMLButtonElement;
    const rejectBtn = screen.getByRole('button', { name: 'Từ chối' }) as HTMLButtonElement;

    fireEvent.click(acceptBtn);
    fireEvent.click(acceptBtn);
    fireEvent.click(rejectBtn);

    expect(resolveRescheduleRequest).toHaveBeenCalledTimes(1);
    expect(acceptBtn.disabled).toBe(true);
    expect(rejectBtn.disabled).toBe(true);

    await act(async () => {
      finishResolve();
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Chấp nhận' })).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Chấp nhận' }) as HTMLButtonElement).disabled).toBe(false);
    });
  });
});

describe('RefundManagement validation & per-row locking', () => {
  it('validates approve refund amount strictly against <= 0, empty, NaN, and non-integers', () => {
    expect(validateApproveRefundAmount('')).toBeTruthy();
    expect(validateApproveRefundAmount('0')).toBeTruthy();
    expect(validateApproveRefundAmount('-100000')).toBeTruthy();
    expect(validateApproveRefundAmount('abc')).toBeTruthy();
    expect(validateApproveRefundAmount('1000.5')).toBeTruthy();
    expect(validateApproveRefundAmount('150000')).toBeUndefined();
  });

  it('rejects negative or zero approve amounts in Swal validator and blocks POST request', async () => {
    const pendingRefund = {
      _id: 'ref-1',
      code: 'RF-001',
      amount: 300000,
      status: 'PENDING',
      type: 'DEPOSIT',
      version: 1,
      bookingId: { _id: 'bk-1', bookingCode: 'BK001' },
    };
    vi.mocked(httpClient.get).mockResolvedValue([pendingRefund] as any);
    vi.mocked(Swal.fire).mockImplementation(async (options: any) => {
      if (options?.input === 'number') {
        expect(options.inputValidator('-100000')).toBeTruthy();
        expect(options.inputValidator('0')).toBeTruthy();
        expect(options.inputValidator('200000')).toBeUndefined();
        return { isConfirmed: true, value: '-100000' } as any;
      }
      return { isConfirmed: true } as any;
    });

    render(<RefundManagement />);
    await screen.findByText('RF-001');

    fireEvent.click(screen.getByRole('button', { name: 'Duyệt' }));

    await waitFor(() => {
      expect(Swal.fire).toHaveBeenCalledTimes(2);
    });
    expect(httpClient.post).not.toHaveBeenCalled();
  });

  it('keeps row A locked while row B starts an independent action', async () => {
    const refunds = [
      {
        _id: 'ref-a',
        code: 'RF-A',
        amount: 200000,
        status: 'PENDING',
        type: 'DEPOSIT',
        version: 1,
        bookingId: { _id: 'bk-a', bookingCode: 'BKA' },
      },
      {
        _id: 'ref-b',
        code: 'RF-B',
        amount: 300000,
        status: 'PENDING',
        type: 'DEPOSIT',
        version: 1,
        bookingId: { _id: 'bk-b', bookingCode: 'BKB' },
      },
    ];
    vi.mocked(httpClient.get).mockResolvedValue(refunds as any);
    vi.mocked(Swal.fire).mockResolvedValue({ isConfirmed: true, value: '200000' } as any);

    const pendingPostResolvers: Array<() => void> = [];
    vi.mocked(httpClient.post).mockImplementation(
      () =>
        new Promise((resolve) => {
          pendingPostResolvers.push(() => resolve({}));
        }) as any,
    );

    render(<RefundManagement />);
    await screen.findByText('RF-A');

    const approveButtons = screen.getAllByRole('button', { name: 'Duyệt' }) as HTMLButtonElement[];
    fireEvent.click(approveButtons[0]);
    await waitFor(() => expect(approveButtons[0].disabled).toBe(true));

    fireEvent.click(approveButtons[1]);
    await waitFor(() => expect(approveButtons[1].disabled).toBe(true));
    expect(approveButtons[0].disabled).toBe(true);

    await act(async () => {
      pendingPostResolvers.forEach((fn) => fn());
    });
  });
});
