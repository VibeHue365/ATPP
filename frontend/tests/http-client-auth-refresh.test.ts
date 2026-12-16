// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { httpClient } from '../src/services/httpClient';
import { tokenStorage } from '../src/services/tokenStorage';

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('BUG-HID-06 httpClient 401 refresh handling', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not refresh token or retry when /auth/change-password returns 401', async () => {
    tokenStorage.saveTokens('access-old', 'refresh-old', true);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ message: 'Current password is incorrect' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      httpClient.post('/auth/change-password', {
        currentPassword: 'wrong',
        newPassword: 'NewPassword@123',
      }),
    ).rejects.toMatchObject({ status: 401 });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/auth/change-password');
    expect(tokenStorage.getAccessToken()).toBe('access-old');
    expect(tokenStorage.getRefreshToken()).toBe('refresh-old');
  });

  it('does not refresh token or wipe localStorage when /auth/login returns 401', async () => {
    window.localStorage.setItem('accessToken', 'tab1-access');
    window.localStorage.setItem('refreshToken', 'tab1-refresh');
    const logoutSpy = vi.fn();
    window.addEventListener('auth-logout', logoutSpy);

    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse({ message: 'Invalid credentials' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      httpClient.post('/auth/login?from=tab2', { email: 'a@b.com', password: 'bad' }),
    ).rejects.toMatchObject({ status: 401 });

    window.removeEventListener('auth-logout', logoutSpy);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(logoutSpy).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('accessToken')).toBe('tab1-access');
    expect(window.localStorage.getItem('refreshToken')).toBe('tab1-refresh');
  });

  it('still refreshes token and retries once on 401 for protected endpoints', async () => {
    tokenStorage.saveTokens('expired-access', 'valid-refresh', true);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: 'Unauthorized' }, 401))
      .mockResolvedValueOnce(
        jsonResponse({ accessToken: 'new-access', refreshToken: 'new-refresh' }, 201),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }, 200));
    vi.stubGlobal('fetch', fetchMock);

    const result = await httpClient.get<{ ok: boolean }>('/bookings');

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(String(fetchMock.mock.calls[1][0])).toContain('/auth/refresh-token');
    expect(tokenStorage.getAccessToken()).toBe('new-access');
    expect(tokenStorage.getRefreshToken()).toBe('new-refresh');
  });

  it('clears only sessionStorage when a tab-scoped session fails to refresh', async () => {
    window.localStorage.setItem('accessToken', 'tab1-access');
    window.localStorage.setItem('refreshToken', 'tab1-refresh');
    window.sessionStorage.setItem('accessToken', 'tab2-expired-access');
    window.sessionStorage.setItem('refreshToken', 'tab2-invalid-refresh');
    const logoutSpy = vi.fn();
    window.addEventListener('auth-logout', logoutSpy);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: 'Unauthorized' }, 401))
      .mockResolvedValueOnce(jsonResponse({ message: 'Invalid refresh token' }, 401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(httpClient.get('/bookings')).rejects.toMatchObject({ status: 401 });

    window.removeEventListener('auth-logout', logoutSpy);
    expect(logoutSpy).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.getItem('accessToken')).toBeNull();
    expect(window.sessionStorage.getItem('refreshToken')).toBeNull();
    expect(window.localStorage.getItem('accessToken')).toBe('tab1-access');
    expect(window.localStorage.getItem('refreshToken')).toBe('tab1-refresh');
  });
});
