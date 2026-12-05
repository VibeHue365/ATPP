import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { CustomerManagementPanel } from '../src/pages/admin/components/CustomerManagementPanel';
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

describe('CustomerManagementPanel defense readiness & CSS/AccessControl regressions', () => {
  const sampleCustomers = [
    {
      id: 'cust-unverified-with-phone',
      fullName: 'Khách Có SĐT Chưa Xác Thực',
      email: 'unverified@test.vn',
      phone: '0901234567',
      avatar: '',
      emailVerified: false,
      phoneVerified: false,
      authProviders: ['LOCAL'],
      registrationSource: 'Email & Mật khẩu',
      address: '15 Trần Hưng Đạo, Huế',
      lastLoginAt: null,
      createdAt: new Date().toISOString(),
      status: 'ACTIVE' as const,
      isRestricted: false,
      date: '05/12/2026',
      bookings: 38,
      completedBookings: 3,
      cancelledBookings: 23,
      disputes: 5,
      riskLevel: 'HIGH' as const,
      spent: 150000,
    },
    {
      id: 'cust-verified-email-only',
      fullName: 'Khách Xác Thực Email Google',
      email: 'verified@test.vn',
      phone: '0907654321',
      avatar: '',
      emailVerified: true,
      phoneVerified: false,
      authProviders: ['GOOGLE'],
      registrationSource: 'Google OAuth',
      address: '',
      lastLoginAt: '2026-12-04T10:15:00.000Z',
      createdAt: '2025-01-01T00:00:00.000Z',
      status: 'ACTIVE' as const,
      isRestricted: true,
      restrictedReason: 'Trễ hạn trả áo dài',
      restrictedAt: '2026-12-03T14:00:00.000Z',
      date: '01/01/2025',
      bookings: 2,
      completedBookings: 1,
      cancelledBookings: 0,
      disputes: 1,
      riskLevel: 'HIGH' as const,
      spent: 350000,
    },
    {
      id: 'cust-low-risk',
      fullName: 'Khách Uy Tín Thấp Rủi Ro',
      email: 'safe@test.vn',
      phone: '',
      avatar: '',
      emailVerified: true,
      phoneVerified: false,
      authProviders: ['LOCAL'],
      registrationSource: 'Email & Mật khẩu',
      address: '',
      lastLoginAt: '2026-12-02T08:00:00.000Z',
      createdAt: '2025-05-01T00:00:00.000Z',
      status: 'ACTIVE' as const,
      isRestricted: false,
      date: '01/05/2025',
      bookings: 4,
      completedBookings: 4,
      cancelledBookings: 0,
      disputes: 0,
      riskLevel: 'LOW' as const,
      spent: 900000,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(adminStatsApi.get).mockResolvedValue({
      customers: {
        total: 3,
        active: 3,
        banned: 0,
        restricted: 1,
        newThisMonth: 1,
        withOpenIssues: 2,
      },
      operational: { openDisputes: 2, pendingVerifications: 0 },
      shops: { total: 0 },
      photographers: { total: 0 },
    } as any);
    vi.mocked(adminDirectoryApi.customers).mockResolvedValue({
      items: sampleCustomers,
      total: 3,
      page: 1,
      limit: 100,
      totalPages: 1,
    });
    vi.mocked(adminStatsApi.getCustomerDetail).mockImplementation(async (id: string) => {
      const found = sampleCustomers.find((c) => c.id === id) ?? sampleCustomers[0];
      return {
        user: {
          id: found.id,
          fullName: found.fullName,
          avatar: found.avatar,
          email: found.email,
          phone: found.phone,
          emailVerified: found.emailVerified,
          phoneVerified: found.phoneVerified,
          registrationSource: found.registrationSource,
          address: found.address,
          lastLoginAt: found.lastLoginAt,
          isRestricted: found.isRestricted,
          restrictedReason: found.restrictedReason ?? null,
          restrictedAt: found.restrictedAt ?? null,
          status: 'ACTIVE',
        },
        stats: {
          totalBookings: found.bookings,
          completedBookings: found.completedBookings,
          cancelledBookings: found.cancelledBookings,
          totalSpent: found.spent,
          totalRefunds: 0,
          totalDisputes: found.disputes,
          riskLevel: found.riskLevel,
        },
        bookings: [],
        refunds: [],
        disputes: [],
      };
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('displays truthful emailVerified vs phone contact labels and never renders hardcoded fake metadata or KYC strings', async () => {
    render(<CustomerManagementPanel />);

    // Customer with phone present but emailVerified === false MUST remain "Chưa xác thực"
    const firstCustomer = await screen.findByText('Khách Có SĐT Chưa Xác Thực');
    expect(screen.getByText('5 tranh chấp')).toBeTruthy();
    expect(screen.getByText('Hạn chế đặt đơn')).toBeTruthy();

    // Open customer with emailVerified === true and phoneVerified === false
    fireEvent.click(screen.getByText('Khách Xác Thực Email Google'));

    await waitFor(() => {
      expect(screen.getByText('Thông tin khách hàng')).toBeTruthy();
    });

    const detailEl = document.querySelector('.lume-cust-detail-panel') as HTMLElement;
    expect(detailEl).not.toBeNull();
    const detail = within(detailEl);

    // Email row shows "Đã xác thực", phone row shows "Liên hệ" (NOT fake "Xác thực" SMS badge)
    await waitFor(() => {
      expect(detail.getByText('Đã xác thực Email')).toBeTruthy();
      expect(detail.getByText('Đã xác thực')).toBeTruthy();
      expect(detail.getByText('Liên hệ')).toBeTruthy();
      expect(detail.queryByText('Xác thực SMS')).toBeNull();
      expect(detail.getByText('Google OAuth')).toBeTruthy();
    });

    // Hardcoded mock strings must NEVER appear anywhere
    expect(screen.queryByText('Hôm nay')).toBeNull();
    expect(screen.queryByText('Website TàGo')).toBeNull();
    expect(screen.queryByText('Mạng bảo mật (Nội bộ)')).toBeNull();
    expect(screen.queryByText('Trình duyệt Web / Di động')).toBeNull();
    expect(screen.queryByText('Tiếng Việt')).toBeNull();

    // Expand "Xem thêm chi tiết" -> risk level matches HIGH
    fireEvent.click(detail.getByRole('button', { name: /Xem thêm chi tiết/i }));
    expect(detail.getByText('Cao')).toBeTruthy();

    // Switch to "Nhật ký" tab -> no fake KYC wording, real logs only
    fireEvent.click(detail.getByRole('button', { name: 'Nhật ký' }));
    expect(detail.queryByText('Trạng thái hồ sơ KYC')).toBeNull();
    expect(detail.getByText('Xác thực Email tài khoản')).toBeTruthy();
    expect(detail.getByText('Email đã xác thực qua OTP / Google OAuth')).toBeTruthy();
    expect(detail.getByText('Hạn chế quyền đặt đơn')).toBeTruthy();

    // First customer with cancelledBookings=23 opens cleanly and displays real cancellation count 23
    fireEvent.click(firstCustomer);
    fireEvent.click(detail.getByRole('button', { name: 'Tổng quan' }));
    await waitFor(() => {
      const updatedDetailEl = document.querySelector('.lume-cust-detail-panel') as HTMLElement;
      const updatedDetail = within(updatedDetailEl);
      expect(updatedDetail.getByText('23')).toBeTruthy();
      expect(updatedDetail.getByText('Chưa ghi nhận')).toBeTruthy();
      expect(updatedDetail.getByText('15 Trần Hưng Đạo, Huế')).toBeTruthy();
    });
  });

  it('supports Needs Check, Risk Level, Email Verification, and Date Range filters accurately', async () => {
    render(<CustomerManagementPanel />);
    await screen.findByText('Khách Có SĐT Chưa Xác Thực');

    // Filter by "Cần kiểm tra" -> only restricted active customer appears
    fireEvent.change(screen.getAllByRole('combobox')[0], {
      target: { value: 'NEEDS_CHECK' },
    });
    expect(screen.getByText('Khách Xác Thực Email Google')).toBeTruthy();
    expect(screen.queryByText('Khách Uy Tín Thấp Rủi Ro')).toBeNull();
    fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'ALL' } });

    // Filter by Email Verification = VERIFIED -> hides cust-unverified-with-phone
    fireEvent.change(screen.getByLabelText('Xác thực Email'), {
      target: { value: 'VERIFIED' },
    });
    expect(screen.queryByText('Khách Có SĐT Chưa Xác Thực')).toBeNull();
    expect(screen.getByText('Khách Xác Thực Email Google')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Xác thực Email'), { target: { value: 'ALL' } });

    // Filter by Risk Level = LOW
    fireEvent.change(screen.getByLabelText('Mức độ rủi ro'), {
      target: { value: 'LOW' },
    });
    expect(screen.getByText('Khách Uy Tín Thấp Rủi Ro')).toBeTruthy();
    expect(screen.queryByText('Khách Có SĐT Chưa Xác Thực')).toBeNull();
    fireEvent.change(screen.getByLabelText('Mức độ rủi ro'), { target: { value: 'ALL' } });

    // Filter by Date Range = 7D -> only customer created now appears
    fireEvent.change(screen.getByLabelText('Khoảng thời gian đăng ký'), {
      target: { value: '7D' },
    });
    expect(screen.getByText('Khách Có SĐT Chưa Xác Thực')).toBeTruthy();
    expect(screen.queryByText('Khách Xác Thực Email Google')).toBeNull();
  });

  it('prevents crushed horizontal scrollbars on customer & partner detail tabs in CSS and removes fake logs in AccessControl', () => {
    const custCss = fs.readFileSync(
      path.resolve(__dirname, '../src/pages/admin/components/customerManagementFigma.css'),
      'utf8',
    );
    const partnerCss = fs.readFileSync(
      path.resolve(__dirname, '../src/pages/admin/components/partnerManagementFigma.css'),
      'utf8',
    );

    const custTabsBlock = custCss.match(/\.lume-cust-panel-tabs\s*\{([^}]*)\}/);
    expect(custTabsBlock).not.toBeNull();
    expect(custTabsBlock![1]).toContain('flex-shrink: 0');
    expect(custTabsBlock![1]).toContain('flex-wrap: wrap');
    expect(custTabsBlock![1]).not.toContain('overflow-x: auto');

    const partnerTabsBlock = partnerCss.match(/\.lume-partner-panel-tabs\s*\{([^}]*)\}/);
    expect(partnerTabsBlock).not.toBeNull();
    expect(partnerTabsBlock![1]).toContain('flex-shrink: 0');
    expect(partnerTabsBlock![1]).toContain('flex-wrap: wrap');
    expect(partnerTabsBlock![1]).not.toContain('overflow-x: auto');

    const accessControlSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/pages/admin/components/AccessControl.tsx'),
      'utf8',
    );
    expect(accessControlSrc).not.toContain('Đã xác minh Email & SĐT');
    expect(accessControlSrc).not.toContain('14.232.208.12');
    expect(accessControlSrc).not.toContain('15/07/2024 10:20');
    expect(accessControlSrc).not.toContain('24/07/2024 10:00');
  });
});
