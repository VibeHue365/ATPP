import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { sanitizeRealAvatarUrl, getMediaUrl } from '../src/shared/media/mediaUrl';
import { PartnerVerificationManagement } from '../src/pages/admin/components/PartnerVerificationManagement';
import { ProductModerationPanel } from '../src/pages/admin/components/ProductModerationPanel';
import { BookingManagementPanel } from '../src/pages/admin/components/BookingManagementPanel';
import { CategoryManagement } from '../src/pages/admin/components/CategoryManagement';
import { CustomerManagementPanel } from '../src/pages/admin/components/CustomerManagementPanel';
import { httpClient } from '../src/services/httpClient';
import { adminVerificationApi } from '../src/features/admin-verifications/api/adminVerificationApi';
import { categoryService } from '../src/features/categories/services/categoryService';
import { adminDirectoryApi } from '../src/features/admin-directory/api/adminDirectoryApi';
import { adminStatsApi } from '../src/features/admin-dashboard/api/adminStatsApi';

const mockToast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  remove: vi.fn(),
  show: vi.fn(),
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => mockToast,
}));

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: vi.fn(),
    patch: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../src/features/admin-verifications/api/adminVerificationApi', () => ({
  adminVerificationApi: {
    list: vi.fn(),
    detail: vi.fn(),
    startReview: vi.fn(),
    approve: vi.fn(),
    reject: vi.fn(),
    requestChanges: vi.fn(),
    addNote: vi.fn(),
    runOcr: vi.fn(),
  },
}));

vi.mock('../src/features/categories/services/categoryService', () => ({
  categoryErrorMessage: (_err: unknown, fallback: string) => fallback,
  categoryService: {
    getAdmin: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../src/features/admin-directory/api/adminDirectoryApi', () => ({
  adminDirectoryApi: {
    customers: vi.fn(),
    providers: vi.fn(),
    bookings: vi.fn(),
    banCustomer: vi.fn(),
    unbanCustomer: vi.fn(),
    unrestrictCustomer: vi.fn(),
    suspendProvider: vi.fn(),
    unsuspendProvider: vi.fn(),
  },
}));

vi.mock('../src/features/admin-dashboard/api/adminStatsApi', () => ({
  adminStatsApi: {
    get: vi.fn(),
    getCustomerDetail: vi.fn(),
  },
}));

vi.mock('../src/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { roles: ['ADMIN'] },
    permissions: [],
  }),
}));

vi.mock('../src/context/SocketContext', () => ({
  useSocket: () => ({ socket: null }),
}));

vi.mock('../src/components/contracts/BookingContractsSection', () => ({
  BookingContractsSection: () => null,
}));

vi.mock('../src/components/identity/IdentityCardSecureViewer', () => ({
  IdentityCardSecureViewer: () => null,
}));

describe('Admin Avatar Sanitization — No public demo or stock fallbacks', () => {
  beforeEach(() => {
    mockToast.success.mockClear();
    mockToast.error.mockClear();
    mockToast.info.mockClear();
    mockToast.warning.mockClear();
    mockToast.show.mockClear();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: [] }),
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('sanitizeRealAvatarUrl rejects bundled public demo & stock URLs while preserving real URLs', () => {
    const blockedUrls = [
      '',
      '   ',
      null,
      undefined,
      '/le_thao.webp',
      '/avatar_mai_anh.webp',
      '/avatar_hanna.webp',
      '/hoang_minh.webp',
      '/uploads/products/demo/avatar_mai_anh.webp',
      '/figma/avatar-tran-phu.png',
      '/figma-overview/avatar-duy.png',
      'https://tagohue.app/avatar_mai_anh.webp?w=100',
      'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120',
      'https://example.com/a.jpg',
      'https://ui-avatars.com/api/?name=Test',
    ];

    for (const url of blockedUrls) {
      expect(sanitizeRealAvatarUrl(url)).toBe('');
    }

    expect(
      sanitizeRealAvatarUrl('https://res.cloudinary.com/demo/image/upload/v1/real-avatar.jpg'),
    ).toBe('https://res.cloudinary.com/demo/image/upload/v1/real-avatar.jpg');

    expect(sanitizeRealAvatarUrl('data:image/png;base64,abc')).toBe(
      'data:image/png;base64,abc',
    );

    expect(sanitizeRealAvatarUrl('/uploads/avatars/partner-1.jpg')).toBe(
      getMediaUrl('/uploads/avatars/partner-1.jpg'),
    );
  });

  it('PartnerVerificationManagement hides legacy public avatars in table rows, drawer header, and internal notes', async () => {
    const legacyRow = {
      verificationId: 'ver-legacy',
      _id: 'ver-legacy',
      partnerCode: '#DT00060',
      status: 'APPROVED',
      requestedCapabilities: ['PHOTOGRAPHY'],
      businessProfile: {
        businessName: 'Studio Legacy',
        ownerName: 'Lê Thảo',
        phone: '0901000060',
        province: 'Thừa Thiên Huế',
        avatar: '/le_thao.webp',
      },
      documents: [],
      internalNotes: [
        {
          adminName: 'Admin',
          avatar: '/hoang_minh.webp',
          createdAt: '2026-12-01T00:00:00.000Z',
          content: 'Đã kiểm tra giấy tờ',
        },
      ],
      submittedAt: '2026-12-01T00:00:00.000Z',
    };

    const realRow = {
      verificationId: 'ver-real',
      _id: 'ver-real',
      partnerCode: '#DT99999',
      status: 'SUBMITTED',
      requestedCapabilities: ['AODAI_RENTAL'],
      businessProfile: {
        businessName: 'Studio Thực Tế',
        ownerName: 'Nguyễn Real',
        phone: '0909999999',
        province: 'Thừa Thiên Huế',
        avatar: 'https://res.cloudinary.com/demo/real.jpg',
      },
      documents: [],
      internalNotes: [],
      submittedAt: '2026-12-02T00:00:00.000Z',
    };

    vi.mocked(adminVerificationApi.list).mockResolvedValue({
      items: [legacyRow, realRow] as any,
      total: 2,
      page: 1,
      limit: 8,
      totalPages: 1,
      metrics: {
        total: 2,
        submitted: 1,
        underReview: 0,
        needsChanges: 0,
        approved: 1,
        rejected: 0,
      },
    });
    vi.mocked(adminVerificationApi.detail).mockResolvedValue(legacyRow as any);

    const { container } = render(<PartnerVerificationManagement />);

    await screen.findByText('Studio Legacy');

    const rowImgs = Array.from(container.querySelectorAll('img')).map((el) =>
      el.getAttribute('src'),
    );
    expect(rowImgs).toEqual(['https://res.cloudinary.com/demo/real.jpg']);
    expect(container.querySelector('.pv-partner-avatar-fallback')).not.toBeNull();

    const viewButtons = screen.getAllByRole('button', { name: 'Xem chi tiết' });
    fireEvent.click(viewButtons[0]);

    await screen.findByText('Đã kiểm tra giấy tờ');
    expect(container.querySelector('.pv-dh-avatar-fallback')).not.toBeNull();

    const imgsAfterDrawer = Array.from(container.querySelectorAll('img')).map((el) =>
      el.getAttribute('src'),
    );
    expect(imgsAfterDrawer.some((src) => src?.includes('le_thao.webp'))).toBe(false);
    expect(imgsAfterDrawer.some((src) => src?.includes('hoang_minh.webp'))).toBe(false);
  });

  it('ProductModerationPanel does not fallback missing partner avatar to unsplash.com', async () => {
    const product = {
      _id: 'prod-1',
      id: 'prod-1',
      itemType: 'PHOTOGRAPHY',
      name: 'Gói chụp Hoàng Thành',
      code: 'SP123',
      partnerCode: '#DT123',
      images: ['https://res.cloudinary.com/demo/item.jpg'],
      basePrice: 500000,
      status: 'DRAFT',
      moderationStatus: 'PENDING_REVIEW',
      createdAt: '2026-12-05T00:00:00.000Z',
      updatedAt: '2026-12-05T00:00:00.000Z',
      providerId: {
        _id: 'prov-1',
        businessName: 'HueStudio',
        media: {},
      },
    };

    vi.mocked(httpClient.get).mockImplementation(async (url: string) => {
      if (url === '/categories') return [];
      if (url.startsWith('/admin/stats/providers')) return { items: [] };
      if (url.startsWith('/admin/products/moderation')) {
        return {
          items: [product],
          total: 1,
          page: 1,
          limit: 8,
          totalPages: 1,
          metrics: {
            total: 1,
            totalPending: 1,
            totalApproved: 0,
            totalRejected: 0,
            totalChangesRequested: 0,
            pendingAodai: 0,
            pendingPhotography: 1,
            trends: { pending: '', approved: '', rejected: '', changesRequested: '', total: '' },
          },
        };
      }
      return {};
    });

    const { container } = render(<ProductModerationPanel />);
    const itemName = await screen.findByText('Gói chụp Hoàng Thành');
    fireEvent.click(itemName);
    await screen.findByRole('button', { name: 'Phê duyệt sản phẩm' });

    const imgs = Array.from(container.querySelectorAll('img')).map((el) =>
      el.getAttribute('src') || '',
    );
    expect(imgs.some((src) => src.includes('unsplash.com'))).toBe(false);
  });

  it('BookingManagementPanel renders no avatar_mai_anh.webp or ao_dai_do.webp in drawer', async () => {
    const sampleBooking = {
      id: 'bk-avatar-test',
      bookingId: 'bk-avatar-test',
      bookingCode: 'BK999',
      customerName: 'Nguyễn Khách',
      providerName: 'HueStudio',
      items: 'Áo dài cổ phục',
      price: 500000,
      deposit: 200000,
      status: 'CONFIRMED',
      statusLabel: 'Đã xác nhận',
      rentalDate: '2026-12-10',
      returnDate: '2026-12-12',
      createdAt: '2026-12-05T00:00:00.000Z',
      isPaid: true,
      issue: '-',
      schedule: { date: '2026-12-10', time: '09:00' },
      customer: {
        id: 'cust-1',
        code: '#KH01',
        fullName: 'Nguyễn Khách',
        phone: '0901111111',
        email: 'a@test.vn',
        avatar: '',
        address: 'Huế',
      },
      provider: {
        id: 'prov-1',
        code: '#DT01',
        businessName: 'HueStudio',
        phone: '0902222222',
        city: 'Huế',
        fullAddress: 'Huế',
        avatar: '/avatar_mai_anh.webp',
      },
      serviceDetails: {
        name: 'Áo dài cổ phục',
        package: 'Gói tiêu chuẩn',
        specs: 'Size M',
        image: '',
        location: 'Huế',
        guests: '1',
      },
      financials: { total: 500000, paid: 200000, refunded: 0, disputesCount: 0 },
      timeline: [],
    };

    vi.mocked(httpClient.get).mockResolvedValue({
      items: [sampleBooking],
      total: 1,
      page: 1,
      limit: 8,
      totalPages: 1,
      metrics: {
        total: 1,
        pendingConfirmation: 0,
        upcoming: 1,
        completed: 0,
        cancelled: 0,
        disputedOrRefund: 0,
        trends: {
          total: '',
          pendingConfirmation: '',
          upcoming: '',
          completed: '',
          cancelled: '',
          disputedOrRefund: '',
        },
      },
    });

    const { container } = render(<BookingManagementPanel />);
    const codeCell = await screen.findByText('BK999');
    fireEvent.click(codeCell);

    await waitFor(() => {
      expect(screen.getByText('Thông tin khách hàng')).toBeTruthy();
    });

    const imgs = Array.from(container.querySelectorAll('img')).map((el) =>
      el.getAttribute('src') || '',
    );
    expect(imgs.some((src) => src.includes('avatar_mai_anh.webp'))).toBe(false);
    expect(imgs.some((src) => src.includes('ao_dai_do.webp'))).toBe(false);
  });

  it('CategoryManagement renders folder fallback instead of hoang_minh.webp when category has no icon', async () => {
    vi.mocked(categoryService.getAdmin).mockResolvedValue({
      data: [
        {
          id: 'cat-1',
          name: 'Áo dài Nhật Bình',
          slug: 'ao-dai-nhat-binh',
          type: 'AODAI',
          status: 'ACTIVE',
          displayOrder: 1,
          iconUrl: '',
          coverImageUrl: '',
        },
      ],
    } as any);

    const { container } = render(<CategoryManagement />);
    const catName = await screen.findByText('Áo dài Nhật Bình');
    expect(container.querySelector('.lume-cat-img-fallback')).not.toBeNull();

    fireEvent.click(catName);
    await waitFor(() => {
      expect(container.querySelector('.lume-detail-preview-top .lume-detail-thumb')).not.toBeNull();
    });

    const imgs = Array.from(container.querySelectorAll('img')).map((el) =>
      el.getAttribute('src') || '',
    );
    expect(imgs.some((src) => src.includes('hoang_minh.webp'))).toBe(false);
  });

  it('CustomerManagementPanel strips demo public avatars and renders real avatars only', async () => {
    vi.mocked(adminDirectoryApi.customers).mockResolvedValue({
      items: [
        {
          id: 'cust-demo',
          fullName: 'Khách Demo',
          email: 'demo@test.vn',
          phone: '0901000001',
          avatar: '/avatar_mai_anh.webp',
          status: 'ACTIVE',
          date: '01/12/2026',
          bookings: 1,
          spent: 100000,
        },
        {
          id: 'cust-real',
          fullName: 'Khách Thật',
          email: 'real@test.vn',
          phone: '0901000002',
          avatar: 'https://res.cloudinary.com/demo/cust.jpg',
          status: 'ACTIVE',
          date: '02/12/2026',
          bookings: 2,
          spent: 200000,
        },
      ],
      total: 2,
      page: 1,
      limit: 100,
      totalPages: 1,
    } as any);
    vi.mocked(adminStatsApi.get).mockResolvedValue({
      customers: { total: 2, active: 2, banned: 0, restricted: 0, newThisMonth: 2, withOpenIssues: 0 },
    } as any);

    const { container } = render(<CustomerManagementPanel />);
    await screen.findByText('Khách Demo');

    const imgs = Array.from(container.querySelectorAll('img')).map((el) =>
      el.getAttribute('src') || '',
    );
    expect(imgs).toEqual(['https://res.cloudinary.com/demo/cust.jpg']);
  });
});
