import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LandingHeader } from '../src/features/landing/components/LandingHeader';

interface MockAuthState {
  isAuthenticated: boolean;
  user: {
    id: string;
    fullName: string;
    email: string;
    avatar?: string;
    roles: string[];
  };
  logout: ReturnType<typeof vi.fn>;
}

let mockAuthState: MockAuthState = {
  isAuthenticated: true,
  user: {
    id: 'user-1',
    fullName: 'Nguyen Van A',
    email: 'user@example.com',
    avatar: undefined,
    roles: ['CUSTOMER'],
  },
  logout: vi.fn(),
};

vi.mock('../src/features/auth/hooks/useAuth', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../src/context/CartContext', () => ({
  useCart: () => ({ cart: [] }),
}));

vi.mock('../src/features/notifications/hooks/useNotifications', () => ({
  useNotifications: () => ({
    notifications: [],
    loading: false,
    unreadCount: 0,
    fetchNotifications: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
  }),
  getTimeAgo: () => 'Vừa xong',
}));

describe('LandingHeader avatar fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState = {
      isAuthenticated: true,
      user: {
        id: 'user-1',
        fullName: 'Nguyen Van A',
        email: 'user@example.com',
        avatar: undefined,
        roles: ['CUSTOMER'],
      },
      logout: vi.fn(),
    };
  });

  it('renders default user icon avatar in trigger and dropdown when user has no avatar', () => {
    const { container } = render(
      <MemoryRouter>
        <LandingHeader />
      </MemoryRouter>
    );

    const trigger = screen.getByRole('button', { name: 'Mở menu tài khoản' });
    const triggerFallback = trigger.querySelector('.lume-account__avatar-fallback');
    expect(triggerFallback).not.toBeNull();
    expect(triggerFallback?.querySelector('svg')).not.toBeNull();
    expect(trigger.querySelector('img')).toBeNull();

    fireEvent.click(trigger);

    const dropdownFallback = container.querySelector('.lume-account__profile .lume-account__avatar-fallback--lg');
    expect(dropdownFallback).not.toBeNull();
    expect(dropdownFallback?.querySelector('svg')).not.toBeNull();
  });

  it('falls back to default user icon avatar when avatar image fails to load', () => {
    mockAuthState = {
      ...mockAuthState,
      user: {
        ...mockAuthState.user,
        avatar: 'https://example.com/broken-avatar.png',
      },
    };

    const { container } = render(
      <MemoryRouter>
        <LandingHeader />
      </MemoryRouter>
    );

    const trigger = screen.getByRole('button', { name: 'Mở menu tài khoản' });
    const img = trigger.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://example.com/broken-avatar.png');

    fireEvent.error(img!);

    expect(trigger.querySelector('img')).toBeNull();
    const triggerFallback = trigger.querySelector('.lume-account__avatar-fallback');
    expect(triggerFallback).not.toBeNull();
    expect(triggerFallback?.querySelector('svg')).not.toBeNull();

    fireEvent.click(trigger);
    const dropdownFallback = container.querySelector('.lume-account__profile .lume-account__avatar-fallback--lg');
    expect(dropdownFallback).not.toBeNull();
    expect(dropdownFallback?.querySelector('svg')).not.toBeNull();
  });

  it('renders avatar image when user has a valid avatar URL', () => {
    mockAuthState = {
      ...mockAuthState,
      user: {
        ...mockAuthState.user,
        avatar: 'https://res.cloudinary.com/demo/image/upload/avatar.jpg',
      },
    };

    render(
      <MemoryRouter>
        <LandingHeader />
      </MemoryRouter>
    );

    const trigger = screen.getByRole('button', { name: 'Mở menu tài khoản' });
    const img = trigger.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://res.cloudinary.com/demo/image/upload/avatar.jpg');
    expect(trigger.querySelector('.lume-account__avatar-fallback')).toBeNull();
  });
});
