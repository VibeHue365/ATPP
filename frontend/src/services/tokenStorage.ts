const ACCESS_TOKEN_KEY = 'accessToken';
const REFRESH_TOKEN_KEY = 'refreshToken';

const getPersistentStorage = () => window.localStorage;
const getSessionStorage = () => window.sessionStorage;

export const tokenStorage = {
  hasTabSession(): boolean {
    return Boolean(
      getSessionStorage().getItem(ACCESS_TOKEN_KEY) ||
        getSessionStorage().getItem(REFRESH_TOKEN_KEY),
    );
  },

  getAccessToken(): string | null {
    return (
      getSessionStorage().getItem(ACCESS_TOKEN_KEY) ??
      getPersistentStorage().getItem(ACCESS_TOKEN_KEY)
    );
  },

  getRefreshToken(): string | null {
    return (
      getSessionStorage().getItem(REFRESH_TOKEN_KEY) ??
      getPersistentStorage().getItem(REFRESH_TOKEN_KEY)
    );
  },

  hasPersistentSession(): boolean {
    if (this.hasTabSession()) return false;
    return Boolean(
      getPersistentStorage().getItem(ACCESS_TOKEN_KEY) ||
        getPersistentStorage().getItem(REFRESH_TOKEN_KEY),
    );
  },

  saveTokens(
    accessToken: string,
    refreshToken: string,
    rememberSession: boolean,
  ): void {
    if (rememberSession) {
      getSessionStorage().removeItem(ACCESS_TOKEN_KEY);
      getSessionStorage().removeItem(REFRESH_TOKEN_KEY);
      getPersistentStorage().setItem(ACCESS_TOKEN_KEY, accessToken);
      getPersistentStorage().setItem(REFRESH_TOKEN_KEY, refreshToken);
      return;
    }

    // Tab-scoped session: keep localStorage untouched so another tab's
    // remembered session is not overwritten when testing multiple roles.
    getSessionStorage().setItem(ACCESS_TOKEN_KEY, accessToken);
    getSessionStorage().setItem(REFRESH_TOKEN_KEY, refreshToken);
  },

  replaceTokens(accessToken: string, refreshToken: string): void {
    this.saveTokens(accessToken, refreshToken, this.hasPersistentSession());
  },

  clearActiveSession(): void {
    if (this.hasTabSession()) {
      getSessionStorage().removeItem(ACCESS_TOKEN_KEY);
      getSessionStorage().removeItem(REFRESH_TOKEN_KEY);
      return;
    }
    this.clearTokens();
  },

  clearTokens(): void {
    getPersistentStorage().removeItem(ACCESS_TOKEN_KEY);
    getPersistentStorage().removeItem(REFRESH_TOKEN_KEY);
    getSessionStorage().removeItem(ACCESS_TOKEN_KEY);
    getSessionStorage().removeItem(REFRESH_TOKEN_KEY);
  },
};
