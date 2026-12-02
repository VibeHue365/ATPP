import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import { bookingApi } from '@/apis/bookingApi';
import { productApi } from '@/apis/productApi';
import { providerApi } from '@/apis/providerApi';
import { CustomerOverdueDominoSection } from '@/components/booking/CustomerOverdueDominoSection';
import { ProviderOverdueSection } from '@/components/provider/orders/ProviderOverdueSection';
import type { Booking } from '@/types/booking';

const mockShowToast = jest.fn();

jest.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ show: mockShowToast }),
}));

jest.mock('expo-image', () => ({
  Image: 'Image',
}));

jest.mock('@/apis/providerApi', () => ({
  providerApi: {
    reverseOverdue: jest.fn(),
    confirmLostItem: jest.fn(),
    simulateOverdue: jest.fn(),
  },
}));

jest.mock('@/apis/bookingApi', () => ({
  bookingApi: {
    resolveDominoChoice: jest.fn(),
  },
}));

jest.mock('@/apis/productApi', () => ({
  productApi: {
    detail: jest.fn(),
  },
}));

const mockedReverseOverdue = providerApi.reverseOverdue as jest.Mock;
const mockedConfirmLostItem = providerApi.confirmLostItem as jest.Mock;
const mockedSimulateOverdue = providerApi.simulateOverdue as jest.Mock;
const mockedResolveDomino = bookingApi.resolveDominoChoice as jest.Mock;
const mockedProductDetail = productApi.detail as jest.Mock;

describe('ProviderOverdueSection & CustomerOverdueDominoSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const overdueProviderOrder = {
    _id: 'bk-ov-1',
    bookingCode: 'VH-OV-01',
    status: 'OVERDUE',
    depositTotal: 500000,
    pricingSummary: { depositTotal: 500000, lateFee: 100000 },
    overdueTracking: {
      isOverdue: true,
      minutesOverdue: 75,
      calculatedLateFee: 100000,
      maxLateFeeCap: 250000,
      lostItemProposedAt: '2026-12-01T10:00:00.000Z',
    },
    items: [{ _id: 'item-1', itemType: 'PRODUCT', depositAmount: 500000, quantity: 1 }],
  };

  it('settles overdue booking via reverseOverdue and invokes onOrderUpdated', async () => {
    mockedReverseOverdue.mockResolvedValueOnce({
      success: true,
      lateFeeDeducted: 100000,
      depositRefunded: 400000,
    });
    const onOrderUpdated = jest.fn();

    const screen = await render(
      <ProviderOverdueSection order={overdueProviderOrder} onOrderUpdated={onOrderUpdated} />,
    );

    expect(screen.getByText('QUÁ HẠN TRẢ TRANG PHỤC')).toBeTruthy();
    expect(screen.getByText('-100.000đ')).toBeTruthy();
    expect(screen.getByText('400.000đ')).toBeTruthy();

    await fireEvent.press(screen.getByText('Đối soát & Hoàn cọc dư'));
    await fireEvent.press(screen.getByText('Xác nhận đối soát ngay'));

    await waitFor(() => {
      expect(mockedReverseOverdue).toHaveBeenCalledWith('bk-ov-1');
    });
    expect(onOrderUpdated).toHaveBeenCalledTimes(1);
  });

  it('enforces >= 3 contact attempts before calling confirmLostItem', async () => {
    mockedConfirmLostItem.mockResolvedValueOnce({ success: true });
    const onOrderUpdated = jest.fn();

    const screen = await render(
      <ProviderOverdueSection order={overdueProviderOrder} onOrderUpdated={onOrderUpdated} />,
    );

    await fireEvent.press(screen.getByText('Xác nhận Mất đồ'));
    const countInput = screen.getByPlaceholderText('3');
    await fireEvent.changeText(countInput, '2');

    const confirmBtns = screen.getAllByText('Xác nhận Mất đồ');
    await fireEvent.press(confirmBtns[confirmBtns.length - 1]);

    expect(mockedConfirmLostItem).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith(
      expect.stringContaining('tối thiểu 3 lần'),
      'error',
    );

    await fireEvent.changeText(countInput, '4');
    await fireEvent.changeText(
      screen.getByPlaceholderText(/Gọi 3 lần/),
      'Khách thuê tắt máy quá 24h',
    );
    await fireEvent.press(screen.getAllByText('Xác nhận Mất đồ')[1]);

    await waitFor(() => {
      expect(mockedConfirmLostItem).toHaveBeenCalledWith('bk-ov-1', {
        contactAttempts: 4,
        reason: 'Khách thuê tắt máy quá 24h',
      });
    });
    expect(onOrderUpdated).toHaveBeenCalledTimes(1);
  });

  it('triggers demo overdue simulation from provider panel', async () => {
    mockedSimulateOverdue.mockResolvedValueOnce({
      success: true,
      overdueTracking: { calculatedLateFee: 250000 },
    });
    const onOrderUpdated = jest.fn();

    const screen = await render(
      <ProviderOverdueSection
        order={{ _id: 'bk-pick-1', status: 'PICKED_UP', items: [] }}
        onOrderUpdated={onOrderUpdated}
      />,
    );

    await fireEvent.press(screen.getByText('Demo: Giả lập đơn quá hạn'));
    await fireEvent.press(screen.getByText('Trễ 3 giờ (T+3h)'));
    await fireEvent.press(screen.getByText('Chạy giả lập ngay'));

    await waitFor(() => {
      expect(mockedSimulateOverdue).toHaveBeenCalledWith('bk-pick-1', 3);
    });
    expect(onOrderUpdated).toHaveBeenCalledTimes(1);
  });

  it('renders customer overdue warning & resolves Domino Recovery choices', async () => {
    mockedProductDetail.mockResolvedValueOnce({
      _id: 'alt-1',
      name: 'Nhật Bình Hoàng Gia Đỏ',
      basePrice: 350000,
      images: ['/img/alt-1.jpg'],
    });
    mockedResolveDomino.mockResolvedValue({ success: true });

    const onRequestReturn = jest.fn();
    const onRefresh = jest.fn();

    const customerBooking: Booking = {
      _id: 'bk-dom-1',
      bookingCode: 'VH-DOM1',
      bookingType: 'AODAI_RENTAL',
      status: 'OVERDUE',
      items: [{ _id: 'it-1', itemType: 'PRODUCT', unitPrice: 300000, depositAmount: 500000, quantity: 1 }],
      pricingSummary: {
        subTotal: 300000,
        depositTotal: 500000,
        discountAmount: 0,
        travelFee: 0,
        overtimeFee: 0,
        lateFee: 100000,
        damageFee: 0,
        grandTotal: 800000,
      },
      overdueTracking: {
        isOverdue: true,
        minutesOverdue: 90,
        calculatedLateFee: 100000,
        maxLateFeeCap: 250000,
      },
      dominoRecovery: {
        hasConflict: true,
        status: 'OFFERED',
        alternativeProductIds: ['alt-1'],
      },
    };

    const screen = await render(
      <CustomerOverdueDominoSection
        booking={customerBooking}
        storeName="Cổ Phục TàGo"
        canRequestReturn
        onRequestReturn={onRequestReturn}
        onRefresh={onRefresh}
      />,
    );

    expect(screen.getByText('ĐƠN THUÊ ÁO DÀI ĐANG QUÁ HẠN TRẢ')).toBeTruthy();
    await fireEvent.press(screen.getByText('Gửi yêu cầu trả áo ngay'));
    expect(onRequestReturn).toHaveBeenCalledTimes(1);

    expect(await screen.findByText('Nhật Bình Hoàng Gia Đỏ')).toBeTruthy();
    await fireEvent.press(screen.getByText('Đổi mẫu này'));
    await fireEvent.press(screen.getByText('Đồng ý đổi mẫu'));

    await waitFor(() => {
      expect(mockedResolveDomino).toHaveBeenCalledWith('bk-dom-1', {
        action: 'SELECT_ALTERNATIVE',
        alternativeProductId: 'alt-1',
      });
    });

    await fireEvent.press(screen.getByText('Phương án 2: Hủy đơn & Nhận hoàn tiền 100%'));
    await fireEvent.press(screen.getByText('Xác nhận hoàn tiền'));

    await waitFor(() => {
      expect(mockedResolveDomino).toHaveBeenCalledWith('bk-dom-1', {
        action: 'REFUND_100%',
      });
    });
    expect(onRefresh).toHaveBeenCalled();
  });
});
