import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProfileSecurityTab } from '../src/features/profile/components/tabs/ProfileSecurityTab';

const { mockToast, mockAuthService, mockNavigate } = vi.hoisted(() => ({
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
  mockAuthService: {
    getSecurityOverview: vi.fn(),
    revokeSession: vi.fn(),
    revokeOtherSessions: vi.fn(),
    resendVerification: vi.fn(),
    changePassword: vi.fn(),
    setPassword: vi.fn(),
  },
  mockNavigate: vi.fn(),
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => mockToast,
}));

vi.mock('../src/features/auth/services/authService', () => ({
  authService: mockAuthService,
}));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

describe('ProfileSecurityTab & upgraded ChangePasswordForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders real security health score, active sessions, and login history, and revokes another session', async () => {
    mockAuthService.getSecurityOverview.mockResolvedValue({
      account: {
        email: 'khach@tago.vn',
        emailVerified: true,
        phone: '0905123456',
        phoneVerified: false,
        hasLocalPassword: true,
        authProviders: ['LOCAL', 'GOOGLE'],
        passwordChangedAt: '2026-11-15T10:00:00.000Z',
        lastLoginAt: '2026-12-03T08:00:00.000Z',
        failedLoginAttempts: 0,
      },
      securityScore: 100,
      activeSessions: [
        {
          id: 'sess-current',
          isCurrent: true,
          deviceName: null,
          ipAddress: '::1',
          userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0',
          createdAt: '2026-12-03T08:00:00.000Z',
          lastActiveAt: '2026-12-03T08:10:00.000Z',
          expiresAt: '2026-12-10T08:00:00.000Z',
        },
        {
          id: 'sess-phone',
          isCurrent: false,
          deviceName: null,
          ipAddress: '14.232.10.2',
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1',
          createdAt: '2026-12-02T09:00:00.000Z',
          lastActiveAt: '2026-12-02T09:30:00.000Z',
          expiresAt: '2026-12-09T09:00:00.000Z',
        },
      ],
      loginHistory: [
        {
          id: 'hist-1',
          provider: 'LOCAL',
          status: 'SUCCESS',
          ipAddress: '::1',
          userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0',
          loggedInAt: '2026-12-03T08:00:00.000Z',
          failureReason: null,
        },
      ],
    });
    mockAuthService.revokeSession.mockResolvedValue({
      success: true,
      revokedSessionId: 'sess-phone',
      message: 'Đã đăng xuất khỏi thiết bị thành công.',
    });

    render(
      <MemoryRouter>
        <ProfileSecurityTab />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/An toàn cao · 100\/100/i)).toBeTruthy();
    expect(screen.getByText('Phiên hiện tại')).toBeTruthy();
    expect(screen.getByText('Safari trên iPhone (iOS)')).toBeTruthy();
    expect(screen.getByText(/14\.232\.10\.2/)).toBeTruthy();
    expect(screen.getByText('Thành công')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));

    await waitFor(() => {
      expect(mockAuthService.revokeSession).toHaveBeenCalledWith('sess-phone');
    });
    expect(screen.queryByText('Safari trên iPhone (iOS)')).toBeNull();
  });

  it('switches to initial password setup for Google-only accounts and calls setPassword', async () => {
    mockAuthService.getSecurityOverview.mockResolvedValue({
      account: {
        email: 'googleuser@gmail.com',
        emailVerified: true,
        phone: null,
        phoneVerified: false,
        hasLocalPassword: false,
        authProviders: ['GOOGLE'],
        passwordChangedAt: null,
        lastLoginAt: '2026-12-03T08:00:00.000Z',
        failedLoginAttempts: 0,
      },
      securityScore: 75,
      activeSessions: [
        {
          id: 'sess-current',
          isCurrent: true,
          deviceName: null,
          ipAddress: '::1',
          userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130.0.0.0',
          createdAt: '2026-12-03T08:00:00.000Z',
          lastActiveAt: '2026-12-03T08:10:00.000Z',
          expiresAt: '2026-12-10T08:00:00.000Z',
        },
      ],
      loginHistory: [],
    });
    mockAuthService.setPassword.mockResolvedValue({
      message: 'Thiết lập mật khẩu thành công!',
    });

    const onNavigateTab = vi.fn();
    render(
      <MemoryRouter>
        <ProfileSecurityTab onNavigateTab={onNavigateTab} />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Thiết lập mật khẩu đăng nhập')).toBeTruthy();
    expect(screen.queryByPlaceholderText('Nhập mật khẩu hiện tại')).toBeNull();

    // Clicking "Cập nhật ở Thông tin cá nhân ->" navigates to personal tab
    fireEvent.click(screen.getByText(/Cập nhật ở Thông tin cá nhân/i));
    expect(onNavigateTab).toHaveBeenCalledWith('personal');

    fireEvent.change(screen.getByPlaceholderText('Tối thiểu 8 ký tự, gồm chữ và số'), {
      target: { value: 'TagoSecure2026!' },
    });
    fireEvent.change(screen.getByPlaceholderText('Nhập lại mật khẩu mới'), {
      target: { value: 'TagoSecure2026!' },
    });
    expect(screen.getByText(/Độ mạnh: Rất mạnh/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Thiết lập mật khẩu' }));

    await waitFor(() => {
      expect(mockAuthService.setPassword).toHaveBeenCalledWith({
        newPassword: 'TagoSecure2026!',
      });
    });
  });

  it('redirects cleanly to /login and dispatches auth-logout after password change', async () => {
    mockAuthService.getSecurityOverview.mockResolvedValue({
      account: {
        email: 'local@tago.vn',
        emailVerified: true,
        phone: '0905123456',
        phoneVerified: false,
        hasLocalPassword: true,
        authProviders: ['LOCAL'],
        passwordChangedAt: null,
        lastLoginAt: '2026-12-03T08:00:00.000Z',
        failedLoginAttempts: 0,
      },
      securityScore: 100,
      activeSessions: [],
      loginHistory: [],
    });
    mockAuthService.changePassword.mockResolvedValue({
      message: 'Password changed successfully. Please login again.',
    });

    const logoutListener = vi.fn();
    window.addEventListener('auth-logout', logoutListener);

    render(
      <MemoryRouter>
        <ProfileSecurityTab />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Thay đổi mật khẩu tài khoản')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('Nhập mật khẩu hiện tại'), {
      target: { value: 'OldPass123' },
    });
    fireEvent.change(screen.getByPlaceholderText('Tối thiểu 8 ký tự, gồm chữ và số'), {
      target: { value: 'NewStrongPass99!' },
    });
    fireEvent.change(screen.getByPlaceholderText('Nhập lại mật khẩu mới'), {
      target: { value: 'NewStrongPass99!' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Cập nhật mật khẩu' }));

    await waitFor(() => {
      expect(mockAuthService.changePassword).toHaveBeenCalledWith({
        currentPassword: 'OldPass123',
        newPassword: 'NewStrongPass99!',
      });
    });
    expect(logoutListener).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/auth/login', { replace: true });

    window.removeEventListener('auth-logout', logoutListener);
  });
});
