/**
 * Admins are normally sent back to the admin dashboard when they open a customer page
 * (LandingLayout / MainLayout). The admin sidebar's "Trở về trang chủ" button opts out of that
 * for the current browser tab, so an admin can look at the public site like a provider can.
 * Opening the admin dashboard again turns the redirect back on.
 */
const KEY = 'tago_admin_browsing_site';

const storage = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

export const adminSiteBrowsing = {
  allow(): void {
    try {
      storage()?.setItem(KEY, '1');
    } catch {
      // Storage unavailable: the admin is simply redirected as before.
    }
  },
  clear(): void {
    try {
      storage()?.removeItem(KEY);
    } catch {
      // ignore
    }
  },
  isAllowed(): boolean {
    try {
      return storage()?.getItem(KEY) === '1';
    } catch {
      return false;
    }
  },
};
