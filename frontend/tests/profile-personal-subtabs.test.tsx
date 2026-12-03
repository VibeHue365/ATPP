import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MembershipTierCard } from '../src/features/profile/components/personal/MembershipTierCard';
import { ProfilePersonalInfoTab } from '../src/features/profile/components/tabs/ProfilePersonalInfoTab';

const mockGet = vi.fn();

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: (...args: unknown[]) => mockGet(...args),
    patch: vi.fn(),
  },
}));

vi.mock('../src/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      fullName: 'Ding Le',
      email: 'dinhleabc55@gmail.com',
      phone: '0342420879',
      roles: ['CUSTOMER'],
      favorites: [],
    },
    updateProfile: vi.fn(),
    updateAvatar: vi.fn(),
  }),
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  }),
}));

describe('Profile Personal Hub & MembershipTierCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockImplementation((url: string) => {
      if (url === '/reviews/me') {
        return Promise.resolve([
          {
            _id: 'rev-1',
            bookingId: 'b-1',
            bookingCode: 'PS-1001',
            bookingItemId: 'item-reviewed',
            providerId: 'prov-1',
            providerName: 'Studio Cổ Phong Huế',
            itemType: 'PHOTOGRAPHY_PACKAGE',
            itemName: 'Gói Chụp Ảnh Đại Nội',
            itemImage: null,
            targetId: 'pkg-1',
            rating: 5,
            comment: 'Thợ chụp cực kỳ nhiệt tình và chỉnh ảnh đẹp.',
            images: [],
            reply: 'Cảm ơn bạn đã tin tưởng studio!',
            repliedAt: '2026-12-01T10:00:00.000Z',
            isHidden: false,
            createdAt: '2026-12-01T08:00:00.000Z',
          },
        ]);
      }
      if (url === '/users/me/addresses') return Promise.resolve([]);
      if (url === '/users/me') return Promise.resolve({});
      return Promise.resolve([]);
    });
  });

  it('renders readable Silver badge and opens Membership Policy modal', () => {
    const { container } = render(
      <MembershipTierCard
        stats={{
          photoshootsCount: 4,
          favoritesCount: 0,
          totalSpent: 825000,
          membershipTier: 'Silver Member',
          membershipExpiry: '31/12/2026',
        }}
      />,
    );

    expect(container.querySelector('.lume-membership-tier-badge--silver')).toBeTruthy();
    expect(screen.getByText('825.000đ / 1.000.000đ')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Xem chính sách hội viên/i }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('Chính sách Hội viên TàGo VIP')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Đã hiểu' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('switches cleanly across all 4 personal sub-tabs in place without losing the header', async () => {
    const onOpenReview = vi.fn();
    const bookings = [
      {
        _id: 'b-1',
        bookingCode: 'PS-1001',
        bookingType: 'PHOTOGRAPHY',
        status: 'COMPLETED',
        totalAmount: 825000,
        items: [
          {
            _id: 'item-pending',
            itemType: 'PHOTOGRAPHY_PACKAGE',
            name: 'Gói Chụp Ảnh Hoàng Thành',
            shootDate: '2026-12-10T08:00:00.000Z',
            shootTimeSlot: '08:00 - 10:30',
          },
        ],
      },
    ];

    render(
      <MemoryRouter>
        <ProfilePersonalInfoTab
          stats={{
            photoshootsCount: 1,
            favoritesCount: 0,
            totalSpent: 825000,
            membershipTier: 'Silver Member',
            membershipExpiry: '31/12/2026',
          }}
          bookings={bookings}
          specialOffers={[
            {
              id: 'off-1',
              code: 'SILVER10',
              title: 'Ưu đãi hội viên Silver',
              description: 'Giảm 10% cho đơn thuê áo dài và chụp ảnh',
              expiryDate: '31/12/2026',
              type: 'DISCOUNT_PERCENT',
              discountValue: '10%',
            },
          ]}
          onOpenReview={onOpenReview}
        />
      </MemoryRouter>,
    );

    // 1. Default Info tab shows form + membership card
    expect(screen.getByText('Cập nhật thông tin cá nhân của bạn')).toBeTruthy();

    // 2. Switch to Photoshoot History sub-tab
    fireEvent.click(screen.getByRole('tab', { name: /Lịch sử đặt chụp/i }));
    expect(screen.getByText('Gói Chụp Ảnh Hoàng Thành')).toBeTruthy();
    // Header stays visible
    expect(screen.getByText('Ding Le')).toBeTruthy();

    // 3. Switch to My Reviews sub-tab -> shows written review from GET /reviews/me & pending item
    fireEvent.click(screen.getByRole('tab', { name: /Đánh giá của tôi/i }));
    await waitFor(() => {
      expect(screen.getByText('Thợ chụp cực kỳ nhiệt tình và chỉnh ảnh đẹp.')).toBeTruthy();
    });
    expect(screen.getByText('Cảm ơn bạn đã tin tưởng studio!')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Chờ đánh giá/i }));
    fireEvent.click(screen.getByRole('button', { name: /Viết đánh giá/i }));
    expect(onOpenReview).toHaveBeenCalledTimes(1);

    // 4. Switch to My Offers sub-tab -> shows voucher ticket
    fireEvent.click(screen.getByRole('tab', { name: /Ưu đãi của tôi/i }));
    expect(screen.getByText('SILVER10')).toBeTruthy();
    expect(screen.getByText('Giảm 10%')).toBeTruthy();
  });
});
