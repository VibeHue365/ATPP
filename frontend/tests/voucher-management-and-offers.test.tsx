import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { VoucherManagementPanel } from '../src/pages/admin/components/VoucherManagementPanel';
import { PersonalOffersSubTab } from '../src/features/profile/components/personal/PersonalOffersSubTab';
import { VoucherCard } from '../src/features/provider-dashboard/vouchers/components/VoucherCard';

const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPut = vi.fn();
const mockDelete = vi.fn();

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    put: (...args: unknown[]) => mockPut(...args),
    delete: (...args: unknown[]) => mockDelete(...args),
  },
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

vi.mock('../src/utils/confirmModal', () => ({
  ConfirmModal: {
    delete: vi.fn().mockResolvedValue({ isConfirmed: true }),
  },
}));

describe('Admin VoucherManagementPanel, PersonalOffersSubTab & Provider VoucherCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockResolvedValue([
      {
        _id: 'v-platform-1',
        code: 'VIBEHUE20',
        name: 'Khuyến mãi mùa lễ hội',
        description: 'Giảm 20% tối đa 100k',
        discountType: 'PERCENTAGE',
        discountValue: 20,
        maxDiscountAmount: 100000,
        minOrderValue: 300000,
        usageLimit: 100,
        usedCount: 12,
        usageLimitPerUser: 1,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2027-10-08T00:00:00.000Z',
        status: 'ACTIVE',
        scope: 'PLATFORM',
        providerId: null,
        providerName: null,
      },
      {
        _id: 'v-shop-1',
        code: 'HUEXUA15',
        name: 'Ưu đãi Áo Dài Huế Xưa',
        discountType: 'PERCENTAGE',
        discountValue: 15,
        minOrderValue: 200000,
        usageLimit: 50,
        usedCount: 0,
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2027-10-08T00:00:00.000Z',
        status: 'ACTIVE',
        scope: 'SHOP',
        providerId: 'prov-1',
        providerName: 'Áo Dài Huế Xưa',
      },
    ]);
    mockPut.mockResolvedValue({});
    mockPost.mockResolvedValue({ _id: 'v-new' });
  });

  it('Admin VoucherManagementPanel separates platform and shop vouchers and toggles pause', async () => {
    render(<VoucherManagementPanel />);

    await waitFor(() => {
      expect(screen.getByText('VIBEHUE20')).toBeTruthy();
    });

    // Platform tab is active by default so shop voucher is in the second tab
    expect(screen.queryByText('HUEXUA15')).toBeNull();

    // Pause platform voucher
    fireEvent.click(screen.getByRole('button', { name: /Tạm dừng/i }));
    await waitFor(() => {
      expect(mockPut).toHaveBeenCalledWith('/promotions/v-platform-1', { status: 'INACTIVE' });
    });

    // Switch to Shop vouchers monitoring tab
    fireEvent.click(screen.getByRole('tab', { name: /Voucher của Đối tác/i }));
    await waitFor(() => {
      expect(screen.getByText('HUEXUA15')).toBeTruthy();
    });
    expect(screen.getByText('Áo Dài Huế Xưa')).toBeTruthy();
  });

  it('PersonalOffersSubTab distinguishes platform vs shop offers, filters, and disables ineligible cards', () => {
    render(
      <MemoryRouter>
        <PersonalOffersSubTab
          stats={{
            photoshootsCount: 4,
            favoritesCount: 0,
            totalSpent: 825000,
            membershipTier: 'Silver Member',
            membershipExpiry: '31/12/2026',
          }}
          offers={[
            {
              id: 'o-1',
              code: 'VIBEHUE20',
              title: 'Giảm 20% toàn sàn',
              description: 'Áp dụng mọi dịch vụ',
              expiryDate: '08/10/2027',
              type: 'DISCOUNT_PERCENT',
              discountValue: '20%',
              scope: 'PLATFORM',
              minOrderValue: 300000,
              maxDiscountAmount: 100000,
              remainingUses: 88,
            },
            {
              id: 'o-2',
              code: 'HUEXUA15',
              title: 'Ưu đãi Huế Xưa',
              description: 'Giảm riêng tại cửa hàng',
              expiryDate: '08/10/2027',
              type: 'DISCOUNT_PERCENT',
              discountValue: '15%',
              scope: 'SHOP',
              providerId: 'prov-1',
              providerName: 'Áo Dài Huế Xưa',
              minOrderValue: 200000,
            },
            {
              id: 'o-3',
              code: 'LUMEWELCOME',
              title: 'Chào bạn mới',
              description: 'Cho đơn đầu tiên',
              expiryDate: '08/10/2027',
              type: 'DISCOUNT_FIXED',
              discountValue: '50.000đ',
              scope: 'PLATFORM',
              audience: 'NEW_CUSTOMER',
              ineligibleReason: 'Chỉ áp dụng cho đơn đặt đầu tiên',
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Shop: Áo Dài Huế Xưa')).toBeTruthy();
    expect(screen.getByText('Đơn từ 300.000đ')).toBeTruthy();
    expect(screen.getByText('Giảm tối đa 100.000đ')).toBeTruthy();
    expect(screen.getByText('Chỉ áp dụng cho đơn đặt đầu tiên')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Không khả dụng' })).toHaveProperty('disabled', true);

    // Filter to Shop vouchers only
    fireEvent.click(screen.getByRole('button', { name: /Voucher Cửa hàng/i }));
    expect(screen.getByText('HUEXUA15')).toBeTruthy();
    expect(screen.queryByText('VIBEHUE20')).toBeNull();
  });

  it('Provider VoucherCard renders paused state, per-user cap, and calls toggle/delete with usedCount', () => {
    const onToggle = vi.fn();
    const onDelete = vi.fn();
    render(
      <VoucherCard
        voucher={{
          _id: 'pv-1',
          code: 'SHOP20',
          name: 'Ưu đãi tháng 12',
          discountType: 'PERCENTAGE',
          discountValue: 20,
          usageLimit: 30,
          usedCount: 4,
          usageLimitPerUser: 1,
          audience: 'NEW_CUSTOMER',
          status: 'INACTIVE',
          startDate: '2026-01-01T00:00:00.000Z',
          endDate: '2027-12-31T00:00:00.000Z',
        }}
        onToggleStatus={onToggle}
        onDelete={onDelete}
      />,
    );

    expect(screen.getByText('Đang tạm dừng')).toBeTruthy();
    expect(screen.getByText('1 lượt/khách')).toBeTruthy();
    expect(screen.getByText('Khách hàng mới')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Kích hoạt/i }));
    expect(onToggle).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Lưu trữ/i }));
    expect(onDelete).toHaveBeenCalledWith('pv-1', 4);
  });
});
