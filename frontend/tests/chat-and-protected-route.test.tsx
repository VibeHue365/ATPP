import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const mockUseAuth = vi.fn();
const mockToastError = vi.fn();
const mockGetRooms = vi.fn();
const mockGetAvailablePartners = vi.fn();
const mockGetOrCreateRoom = vi.fn();
const mockGetOrCreateSupportRoom = vi.fn();

vi.mock('../src/features/auth/hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => ({
    error: mockToastError,
    success: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  }),
}));

vi.mock('../src/context/SocketContext', () => ({
  useSocket: () => ({ socket: null }),
}));

vi.mock('../src/services/chatService', () => ({
  chatService: {
    getRooms: (...args: unknown[]) => mockGetRooms(...args),
    getAvailablePartners: (...args: unknown[]) => mockGetAvailablePartners(...args),
    getOrCreateRoom: (...args: unknown[]) => mockGetOrCreateRoom(...args),
    getOrCreateSupportRoom: (...args: unknown[]) => mockGetOrCreateSupportRoom(...args),
    getMessages: vi.fn().mockResolvedValue([]),
    markAsRead: vi.fn().mockResolvedValue(undefined),
  },
}));

import { ProtectedRoute } from '../src/routes/ProtectedRoute';
import { RoleChatWorkspace } from '../src/features/chat/RoleChatWorkspace';
import { ROUTES } from '../src/config/routes';

describe('BUG-014 ProtectedRoute role guard for ProviderDashboard', () => {
  const ProviderMountSpy = vi.fn(() => <div>PROVIDER_DASHBOARD_MOUNTED</div>);

  beforeEach(() => {
    ProviderMountSpy.mockClear();
    mockToastError.mockClear();
  });

  const renderWithRoute = () =>
    render(
      <MemoryRouter initialEntries={[ROUTES.PROVIDER_DASHBOARD]}>
        <Routes>
          <Route path={ROUTES.LOGIN} element={<div>LOGIN_PAGE</div>} />
          <Route path={ROUTES.LANDING} element={<div>LANDING_PAGE</div>} />
          <Route
            element={
              <ProtectedRoute
                allowedRoles={['PROVIDER']}
                deniedMessage="Bạn không có quyền truy cập trang quản trị của Đối tác!"
              />
            }
          >
            <Route path={ROUTES.PROVIDER_DASHBOARD} element={<ProviderMountSpy />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

  it('redirects unauthenticated visitors to login without mounting ProviderDashboard', () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: false,
      isLoading: false,
      user: null,
    });

    renderWithRoute();

    expect(screen.getByText('LOGIN_PAGE')).toBeTruthy();
    expect(ProviderMountSpy).not.toHaveBeenCalled();
  });

  it('redirects non-PROVIDER users to landing with toast without mounting ProviderDashboard', async () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: { _id: 'u1', roles: ['CUSTOMER'] },
    });

    renderWithRoute();

    expect(screen.getByText('LANDING_PAGE')).toBeTruthy();
    expect(ProviderMountSpy).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(mockToastError).toHaveBeenCalledWith(
        'Bạn không có quyền truy cập trang quản trị của Đối tác!',
      );
    });
  });

  it('mounts ProviderDashboard when user has PROVIDER role', () => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: { _id: 'p1', roles: ['PROVIDER'] },
    });

    renderWithRoute();

    expect(screen.getByText('PROVIDER_DASHBOARD_MOUNTED')).toBeTruthy();
    expect(ProviderMountSpy).toHaveBeenCalledTimes(1);
  });
});

describe('BUG-DBL-CHAT RoleChatWorkspace double-click lock', () => {
  beforeEach(() => {
    mockUseAuth.mockReturnValue({
      isAuthenticated: true,
      isLoading: false,
      user: { _id: 'user-1', roles: ['CUSTOMER'] },
    });
    mockGetRooms.mockReset().mockResolvedValue([]);
    mockGetAvailablePartners.mockReset().mockResolvedValue([
      {
        userId: 'partner-1',
        businessName: 'Studio Áo Dài Huế',
        subtitle: 'Sẵn sàng hỗ trợ',
        avatarUrl: null,
      },
    ]);
    mockGetOrCreateRoom.mockReset();
    mockGetOrCreateSupportRoom.mockReset();
  });

  it('sends only one getOrCreateRoom request when double-clicking a partner card', async () => {
    let resolveRoom!: (val: unknown) => void;
    mockGetOrCreateRoom.mockReturnValue(
      new Promise((resolve) => {
        resolveRoom = resolve;
      }),
    );

    render(<RoleChatWorkspace mode="customer" />);

    const newChatBtn = await screen.findByRole('button', { name: /Tin nhắn mới|Tạo|Liên hệ/i });
    fireEvent.click(newChatBtn);

    const partnerBtn = await screen.findByRole('button', { name: /Studio Áo Dài Huế/i });
    fireEvent.click(partnerBtn);
    fireEvent.click(partnerBtn);
    fireEvent.click(partnerBtn);

    expect(mockGetOrCreateRoom).toHaveBeenCalledTimes(1);
    expect(mockGetOrCreateRoom).toHaveBeenCalledWith('partner-1');
    expect((partnerBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Đang mở...')).toBeTruthy();

    resolveRoom({
      id: 'room-1',
      otherParticipant: { id: 'partner-1', fullName: 'Studio Áo Dài Huế', roles: ['PROVIDER'] },
      lastMessage: null,
      lastMessageAt: new Date().toISOString(),
    });

    await waitFor(() => {
      expect(mockGetRooms).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('Đang mở...')).toBeNull();
    });
  });
});
