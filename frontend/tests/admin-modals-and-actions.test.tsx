import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import Swal from 'sweetalert2';
import { CategoryManagement } from '../src/pages/admin/components/CategoryManagement';
import ComboModerationManagement from '../src/pages/admin/components/ComboModerationManagement';
import { PartnerVerificationManagement } from '../src/pages/admin/components/PartnerVerificationManagement';
import { BookingManagementPanel } from '../src/pages/admin/components/BookingManagementPanel';
import { CustomerManagementPanel } from '../src/pages/admin/components/CustomerManagementPanel';
import { PartnerManagementPanel } from '../src/pages/admin/components/PartnerManagementPanel';
import { httpClient } from '../src/services/httpClient';
import { categoryService } from '../src/features/categories/services/categoryService';
import { adminVerificationApi } from '../src/features/admin-verifications/api/adminVerificationApi';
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

vi.mock('sweetalert2', () => ({
  default: {
    fire: vi.fn(),
  },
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

vi.mock('../src/features/categories/services/categoryService', () => ({
  categoryErrorMessage: (_err: unknown, fallback: string) => fallback,
  categoryService: {
    getAdmin: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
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

describe('Admin Modals & Actions Regression Suite', () => {
  beforeEach(() => {
    mockToast.success.mockClear();
    mockToast.error.mockClear();
    mockToast.info.mockClear();
    mockToast.warning.mockClear();
    mockToast.show.mockClear();
    vi.mocked(Swal.fire).mockReset();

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

  it('1. CategoryManagement: Add modal opens, Escape closes it, and all 16 modal CSS classes exist under .lume-category-container', async () => {
    vi.mocked(categoryService.getAdmin).mockResolvedValue({ data: [] } as any);

    render(<CategoryManagement />);

    const addBtn = await screen.findByRole('button', { name: /Thêm danh mục/i });
    fireEvent.click(addBtn);

    expect(await screen.findByText('Thêm danh mục mới')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByText('Thêm danh mục mới')).toBeNull();
    });

    const cssPath = path.resolve(
      __dirname,
      '../src/pages/admin/components/categoryManagementFigma.css',
    );
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    const overlayMatch = cssContent.match(
      /\.lume-category-container\s+\.lume-category-modal-overlay\s*\{([^}]*)\}/,
    );
    expect(overlayMatch).not.toBeNull();
    expect(overlayMatch![1]).toMatch(/position:\s*fixed\s*;/);
    const zMatch = overlayMatch![1].match(/z-index:\s*(\d+)\s*;/);
    expect(zMatch).not.toBeNull();
    expect(Number(zMatch![1])).toBeGreaterThanOrEqual(1100);

    const requiredClasses = [
      'lume-category-modal-overlay',
      'lume-category-modal',
      'lume-category-modal__header',
      'lume-category-modal__title-group',
      'lume-category-modal__title-icon',
      'lume-category-modal__title',
      'lume-category-modal__form',
      'lume-category-form-grid-2',
      'lume-category-form-field',
      'lume-category-form-label',
      'lume-category-form-input',
      'lume-category-form-select',
      'lume-category-form-textarea',
      'lume-category-modal__footer',
      'lume-category-btn-cancel',
      'lume-category-btn-submit',
    ];
    for (const cls of requiredClasses) {
      expect(cssContent).toMatch(
        new RegExp(`\\.lume-category-container\\s+\\.${cls}\\b`),
      );
    }
  });

  it('2. AdminContractPolicyReviewPanel: modal overlay stacks above admin header (z-[1100], not z-50 or backdrop-blur-xs)', () => {
    const panelPath = path.resolve(
      __dirname,
      '../src/features/admin-contract-policy/components/AdminContractPolicyReviewPanel.tsx',
    );
    const source = fs.readFileSync(panelPath, 'utf8');

    expect(source).toContain('z-[1100]');
    expect(source).not.toMatch(/fixed inset-0 z-50/);
    expect(source).not.toContain('backdrop-blur-xs');
  });

  it('3. ComboModerationManagement: ACTIVE combo disables approve button, Escape closes modal before drawer, and CSS regression holds', async () => {
    const activeCombo = {
      _id: 'combo-1',
      name: 'Combo Đại Nội Hoàng Hôn',
      code: 'CB000001',
      status: 'ACTIVE',
      discountPercent: 15,
      comboPrice: 500000,
      validFrom: '2026-07-01T00:00:00.000Z',
      validTo: '2026-12-31T00:00:00.000Z',
      createdAt: '2026-12-01T00:00:00.000Z',
      providerId: {
        _id: 'prov-1',
        businessName: 'Áo Dài Cố Đô',
      },
      productId: {
        _id: 'prod-1',
        name: 'Áo dài Ngũ Thân',
        basePrice: 300000,
        images: ['https://example.com/aodai.jpg'],
      },
      photographyPackageId: {
        _id: 'pkg-1',
        name: 'Gói Chụp Ngoại Cảnh',
        price: 300000,
        durationHours: 2,
        editedPhotosCount: 50,
        images: ['https://example.com/photo.jpg'],
      },
    };

    vi.mocked(httpClient.get).mockImplementation(async (url: string) => {
      if (url.startsWith('/admin/stats/providers')) {
        return { items: [] };
      }
      if (url.startsWith('/combo-promotions/admin/all')) {
        return {
          items: [activeCombo],
          total: 1,
          page: 1,
          limit: 8,
          totalPages: 1,
          metrics: {
            total: 1,
            pending: 0,
            approved: 1,
            rejected: 0,
            changesRequested: 0,
            trends: {
              pending: '0%',
              approved: '100%',
              rejected: '0%',
              changesRequested: '0%',
              total: '1 combo',
            },
          },
        };
      }
      return {};
    });

    render(<ComboModerationManagement />);

    const comboTitle = await screen.findByText('Combo Đại Nội Hoàng Hôn');
    fireEvent.click(comboTitle);

    const approvedBtn = (await screen.findByRole('button', {
      name: 'Đã phê duyệt',
    })) as HTMLButtonElement;
    expect(approvedBtn.disabled).toBe(true);

    // Open Reject modal -> Escape closes modal first while drawer remains open -> second Escape closes drawer
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    expect(screen.getByText('Từ chối phê duyệt combo')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByText('Từ chối phê duyệt combo')).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Đã phê duyệt' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Đã phê duyệt' })).toBeNull();
    });

    const cssPath = path.resolve(
      __dirname,
      '../src/pages/admin/components/comboModerationFigma.css',
    );
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    const backdropMatch = cssContent.match(
      /\.lume-combo-mod-container\s+\.lume-modal-backdrop\s*\{([^}]*)\}/,
    );
    expect(backdropMatch).not.toBeNull();
    const modalZMatch = backdropMatch![1].match(/z-index:\s*(\d+)\s*;/);
    const drawerMatch = cssContent.match(/\.lume-combo-detail-drawer\s*\{([^}]*)\}/);
    const drawerZMatch = drawerMatch?.[1].match(/z-index:\s*(\d+)\s*;/);
    expect(Number(modalZMatch![1])).toBeGreaterThan(Number(drawerZMatch![1]));

    const modalBoxMatch = cssContent.match(
      /\.lume-combo-mod-container\s+\.lume-modal-box\s*\{([^}]*)\}/,
    );
    expect(modalBoxMatch?.[1]).toMatch(/max-height:\s*90vh\s*;/);

    for (const cls of [
      'lume-combo-partner-link',
      'lume-combo-audit-card',
      'lume-combo-audit-reason',
      'lume-combo-dock-info-list',
      'lume-combo-dock-info-row',
      'lume-combo-dock-info-label',
      'lume-combo-dock-info-val',
      'lume-combo-modal-textarea',
    ]) {
      expect(cssContent).toMatch(new RegExp(`\\.${cls}\\b`));
    }
  });

  it('4. PartnerVerificationManagement: locks actions for APPROVED profiles and executes real API calls on bulk approve', async () => {
    const approvedItem = {
      verificationId: 'ver-approved-1',
      _id: 'ver-approved-1',
      status: 'APPROVED',
      requestedCapabilities: ['AODAI_RENTAL'],
      businessProfile: {
        businessName: 'Studio Đã Duyệt',
        ownerName: 'Nguyễn A',
        phone: '0901111111',
        province: 'Thừa Thiên Huế',
      },
      documents: [],
      submittedAt: '2026-12-01T00:00:00.000Z',
    };
    const submittedItem = {
      verificationId: 'ver-submitted-1',
      _id: 'ver-submitted-1',
      status: 'SUBMITTED',
      requestedCapabilities: ['PHOTOGRAPHY'],
      businessProfile: {
        businessName: 'Studio Chờ Duyệt',
        ownerName: 'Trần B',
        phone: '0902222222',
        province: 'Thừa Thiên Huế',
      },
      documents: [],
      submittedAt: '2026-12-02T00:00:00.000Z',
    };

    vi.mocked(adminVerificationApi.list).mockResolvedValue({
      items: [approvedItem, submittedItem] as any,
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
    vi.mocked(adminVerificationApi.detail).mockImplementation(async (id: string) =>
      id === 'ver-approved-1' ? (approvedItem as any) : (submittedItem as any),
    );
    vi.mocked(adminVerificationApi.approve).mockResolvedValue(undefined);
    vi.mocked(Swal.fire).mockResolvedValue({ isConfirmed: true } as any);

    render(<PartnerVerificationManagement />);

    await screen.findByText('Studio Đã Duyệt');

    // Open APPROVED detail drawer -> Reject & Request Changes hidden, Approve button disabled & clicking does NOT invoke approve API
    const viewButtons = screen.getAllByRole('button', { name: 'Xem chi tiết' });
    fireEvent.click(viewButtons[0]);

    const lockedApproveBtn = (await screen.findByRole('button', {
      name: /Đã phê duyệt đối tác/i,
    })) as HTMLButtonElement;
    expect(lockedApproveBtn.disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Từ chối hồ sơ' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Yêu cầu bổ sung' })).toBeNull();

    fireEvent.click(lockedApproveBtn);
    expect(adminVerificationApi.approve).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Đã phê duyệt đối tác/i })).toBeNull();
    });

    // Select SUBMITTED row checkbox and trigger Bulk Approve -> calls real adminVerificationApi.approve
    const checkboxes = screen.getAllByRole('checkbox');
    // checkboxes[0] is header select-all, checkboxes[1] is approvedItem, checkboxes[2] is submittedItem
    fireEvent.click(checkboxes[2]);
    fireEvent.click(screen.getByRole('button', { name: 'Phê duyệt hàng loạt' }));

    await waitFor(() => {
      expect(adminVerificationApi.approve).toHaveBeenCalledWith('ver-submitted-1', {
        reason: 'Hồ sơ đạt tiêu chuẩn thẩm định.',
      });
    });
  });

  it('5. BookingManagementPanel: removes fake "Khóa giao dịch" no-op button from menu and detail dock', async () => {
    const sampleBooking = {
      id: 'bk-1',
      bookingId: 'bk-1',
      bookingCode: 'BK00001',
      customerName: 'Nguyễn Văn A',
      providerName: 'HueStudio',
      items: 'Áo dài lụa',
      price: 500000,
      deposit: 200000,
      status: 'CONFIRMED',
      statusLabel: 'Đã xác nhận',
      rentalDate: '2026-12-10',
      returnDate: '2026-12-12',
      createdAt: '2026-12-05T00:00:00.000Z',
      isPaid: true,
      issue: '-',
      schedule: { date: '2026-12-10', time: '09:00', location: 'Huế' },
      customer: {
        id: 'cust-1',
        code: '#KH01',
        fullName: 'Nguyễn Văn A',
        phone: '0901111111',
        email: 'a@example.com',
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
        avatar: '',
      },
      serviceDetails: {
        name: 'Áo dài lụa',
        package: 'Gói tiêu chuẩn',
        specs: 'Size M',
        image: '',
        location: 'Huế',
        guests: '1',
      },
      financials: {
        total: 500000,
        paid: 200000,
        refunded: 0,
        disputesCount: 0,
      },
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
          total: '1 đơn',
          pendingConfirmation: '0%',
          upcoming: '100%',
          completed: '0%',
          cancelled: '0%',
          disputedOrRefund: '0%',
        },
      },
    });

    render(<BookingManagementPanel />);

    const bookingCell = await screen.findByText('BK00001');
    fireEvent.click(bookingCell);

    await screen.findByRole('button', { name: 'Cập nhật trạng thái' });
    expect(screen.queryByText('Khóa giao dịch')).toBeNull();
  });

  it('6. CustomerManagementPanel & PartnerManagementPanel: surface API errors instead of faking SUSPENDED status', async () => {
    vi.mocked(adminStatsApi.get).mockResolvedValue({
      customers: { total: 1, active: 1, banned: 0, restricted: 0, newThisMonth: 1, withOpenIssues: 0 },
      operational: { openDisputes: 0, pendingVerifications: 0 },
      shops: { total: 1 },
      photographers: { total: 0 },
    } as any);
    vi.mocked(adminStatsApi.getCustomerDetail).mockResolvedValue({
      stats: {
        totalBookings: 0,
        completedBookings: 0,
        totalRefunds: 0,
        totalDisputes: 0,
        riskLevel: 'LOW',
        totalSpent: 0,
      },
      bookings: [],
      disputes: [],
      refunds: [],
    } as any);
    vi.mocked(adminDirectoryApi.customers).mockResolvedValue({
      items: [
        {
          id: 'cust-1',
          fullName: 'Khách Hàng Test',
          email: 'cust@test.vn',
          phone: '0901234567',
          status: 'ACTIVE',
          date: '05/12/2026',
          bookings: 0,
          completedBookings: 0,
          refunds: 0,
          disputes: 0,
          spent: 0,
          isVerified: true,
        },
      ],
      total: 1,
      page: 1,
      limit: 100,
      totalPages: 1,
    } as any);
    vi.mocked(adminDirectoryApi.banCustomer).mockRejectedValue(new Error('Server lỗi 500'));
    vi.mocked(Swal.fire).mockResolvedValue({ isConfirmed: true, value: 'Vi phạm' } as any);

    render(<CustomerManagementPanel />);

    const customerName = await screen.findByText('Khách Hàng Test');
    fireEvent.click(customerName);

    const lockBtn = await screen.findByRole('button', { name: 'Khóa tài khoản' });
    fireEvent.click(lockBtn);

    await waitFor(() => {
      expect(mockToast.show).toHaveBeenCalledWith('Server lỗi 500', 'error');
    });
    // Button should still say "Khóa tài khoản" (status remained ACTIVE, not falsely flipped to SUSPENDED/"Mở khóa")
    expect(screen.getByRole('button', { name: 'Khóa tài khoản' })).toBeTruthy();

    cleanup();
    mockToast.show.mockClear();

    vi.mocked(adminDirectoryApi.providers).mockResolvedValue({
      items: [
        {
          id: 'prov-1',
          businessName: 'Đối Tác Test',
          ownerName: 'Chủ Shop',
          avatar: '',
          coverUrl: '',
          email: 'prov@test.vn',
          phone: '0909999999',
          website: '',
          address: 'Huế',
          capability: ['AODAI_RENTAL'],
          status: 'ACTIVE',
          taxCode: '',
          bankAccount: '',
          bankName: '',
          createdAt: '05/12/2026',
          createdAtIso: '2026-12-05T00:00:00.000Z',
          rating: 4.9,
          totalReviews: 1,
          totalProducts: 1,
          completedBookings: 1,
          totalBookings: 1,
          completionRate: 100,
          totalEarnings: 100000,
          isVerified: true,
          hasIdCard: true,
          hasBusinessLicense: true,
          hasStudioProof: false,
          products: [],
          reviews: [],
        },
      ],
      total: 1,
      page: 1,
      limit: 200,
      totalPages: 1,
    } as any);
    vi.mocked(adminDirectoryApi.suspendProvider).mockRejectedValue(
      new Error('Không thể tạm ngưng từ backend'),
    );

    render(<PartnerManagementPanel />);

    const partnerName = await screen.findByText('Đối Tác Test');
    fireEvent.click(partnerName);

    const suspendBtn = await screen.findByRole('button', { name: 'Tạm ngưng' });
    fireEvent.click(suspendBtn);

    await waitFor(() => {
      expect(mockToast.show).toHaveBeenCalledWith('Không thể tạm ngưng từ backend', 'error');
    });
    expect(screen.getByRole('button', { name: 'Tạm ngưng' })).toBeTruthy();
  });
});
