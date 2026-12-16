import { API_BASE_URL } from '../config/env';
import { tokenStorage } from './tokenStorage';
import { translateError } from '../utils/errorTranslator';

type RequestOptions = RequestInit & { timeoutMs?: number };

const AUTH_SKIP_REFRESH_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/refresh-token',
  '/auth/change-password',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/verify-email',
  '/auth/resend-verification',
  '/auth/oauth/exchange',
]);

function shouldSkipRefresh(path: string): boolean {
  const normalized = path.split('?')[0].split('#')[0].replace(/\/+$/, '');
  return AUTH_SKIP_REFRESH_PATHS.has(normalized);
}

class HttpClient {
  private isRefreshing = false;
  private refreshSubscribers: ((token: string | null) => void)[] = [];
  private inFlightGets = new Map<string, Promise<unknown>>();

  private subscribeTokenRefresh(cb: (token: string | null) => void) {
    this.refreshSubscribers.push(cb);
  }

  private onRefreshFinished(token: string | null) {
    this.refreshSubscribers.forEach((cb) => cb(token));
    this.refreshSubscribers = [];
  }

  async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const { timeoutMs: customTimeoutMs, ...fetchOptions } = options;
    const url = `${API_BASE_URL}${path}`;
    const headers = new Headers(options.headers);

    // Attach access token if present
    const accessToken = tokenStorage.getAccessToken();
    if (accessToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }

    // Default JSON Content-Type unless FormData is passed
    if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const isFormData = options.body instanceof FormData;
    const timeoutMs =
      customTimeoutMs ??
      (isFormData ? 90_000 : options.method === 'GET' ? 30_000 : 60_000);
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;
    const config: RequestInit = {
      ...fetchOptions,
      headers,
      signal,
    };

    try {
      const response = await fetch(url, config);

      if (response.status === 401 && !shouldSkipRefresh(path)) {
        // Try refreshing token
        const newAccessToken = await this.handleTokenRefresh();
        if (newAccessToken) {
          // Retry the original request with a fresh timeout budget
          headers.set('Authorization', `Bearer ${newAccessToken}`);
          const retryTimeout = AbortSignal.timeout(timeoutMs);
          const retrySignal = options.signal
            ? AbortSignal.any([options.signal, retryTimeout])
            : retryTimeout;
          const retryResponse = await fetch(url, {
            ...config,
            headers,
            signal: retrySignal,
          });
          return this.parseResponse<T>(retryResponse);
        }
      }

      return this.parseResponse<T>(response);
    } catch (error: any) {
      if (
        error?.name === 'AbortError' ||
        error?.code === 'ERR_CANCELED' ||
        error?.name === 'CanceledError' ||
        error?.message?.includes('aborted')
      ) {
        throw error;
      }
      console.error(`API Request failed on ${path}:`, error);
      if (error?.response || error?.status) {
        throw error;
      }
      const translated = translateError(error?.message || 'Lỗi kết nối máy chủ.');
      const networkErr: any = new Error(translated);
      networkErr.name = error?.name || 'Error';
      networkErr.cause = error;
      throw networkErr;
    }
  }

  private async parseResponse<T>(response: Response): Promise<T> {
    const contentType = response.headers.get('content-type');
    let data: any = null;

    if (contentType && contentType.includes('application/json')) {
      // Preserve null — backend may return literal null for "not found" cases
      const raw = await response.text().catch(() => '');
      try {
        data = raw.length > 0 ? JSON.parse(raw) : null;
      } catch {
        data = {};
      }
    } else {
      const text = await response.text().catch(() => '');
      data = text.length > 0 ? { message: text } : null;
    }

    if (!response.ok) {
      const errorMessage =
        (data && typeof data === 'object' ? data.message : null) ||
        `Request failed with status ${response.status}`;
      const err: any = new Error(translateError(errorMessage));
      err.status = response.status;
      err.response = { status: response.status, data };
      throw err;
    }

    return data as T;
  }

  private async handleTokenRefresh(): Promise<string | null> {
    const refreshToken = tokenStorage.getRefreshToken();
    if (!refreshToken) {
      this.clearSessionAndRedirect();
      return null;
    }

    if (this.isRefreshing) {
      return new Promise((resolve) => {
        this.subscribeTokenRefresh((token) => {
          resolve(token);
        });
      });
    }

    this.isRefreshing = true;

    try {
      const response = await fetch(`${API_BASE_URL}/auth/refresh-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ refreshToken }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        throw new Error('Phiên đăng nhập không hợp lệ');
      }

      const data = await response.json();
      const newAccessToken = data.accessToken;
      const newRefreshToken = data.refreshToken;

      if (newAccessToken && newRefreshToken) {
        tokenStorage.replaceTokens(newAccessToken, newRefreshToken);
        this.onRefreshFinished(newAccessToken);
        return newAccessToken;
      }

      throw new Error('Tokens missing in refresh response');
    } catch (error) {
      console.error('Không thể làm mới phiên đăng nhập:', error);
      this.onRefreshFinished(null);
      this.clearSessionAndRedirect();
      return null;
    } finally {
      this.isRefreshing = false;
    }
  }

  private clearSessionAndRedirect() {
    tokenStorage.clearActiveSession();
    window.dispatchEvent(new Event('auth-logout'));
  }

  get<T>(path: string, options?: Omit<RequestOptions, 'method'>): Promise<T> {
    const canDeduplicate = !options?.signal && !options?.headers && !options?.timeoutMs;
    if (!canDeduplicate) {
      return this.request<T>(path, { ...options, method: 'GET' });
    }

    const token = tokenStorage.getAccessToken() || '';
    const key = `${token}:${path}`;
    const existing = this.inFlightGets.get(key);
    if (existing) return existing as Promise<T>;

    const request = this.request<T>(path, { ...options, method: 'GET' });
    this.inFlightGets.set(key, request);
    request.then(
      () => { if (this.inFlightGets.get(key) === request) this.inFlightGets.delete(key); },
      () => { if (this.inFlightGets.get(key) === request) this.inFlightGets.delete(key); },
    );
    return request;
  }

  /** Fetch a protected binary resource while retaining the normal token-refresh behaviour. */
  async getBlob(path: string, options?: Omit<RequestOptions, 'method'>): Promise<Blob> {
    const { timeoutMs: customTimeoutMs, ...fetchOptions } = options ?? {};
    const headers = new Headers(fetchOptions.headers);
    const accessToken = tokenStorage.getAccessToken();
    if (accessToken && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${accessToken}`);
    }
    const request = () => fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      method: 'GET',
      headers,
      signal: fetchOptions.signal ?? AbortSignal.timeout(customTimeoutMs ?? 30_000),
    });

    let response = await request();
    if (response.status === 401) {
      const refreshedToken = await this.handleTokenRefresh();
      if (refreshedToken) {
        headers.set('Authorization', `Bearer ${refreshedToken}`);
        response = await request();
      }
    }
    if (!response.ok) {
      const error: any = new Error(`Request failed with status ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return response.blob();
  }

  post<T>(path: string, body?: any, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<T> {
    return this.request<T>(path, {
      ...options,
      method: 'POST',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  }

  put<T>(path: string, body?: any, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<T> {
    return this.request<T>(path, {
      ...options,
      method: 'PUT',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  }

  patch<T>(path: string, body?: any, options?: Omit<RequestOptions, 'method' | 'body'>): Promise<T> {
    return this.request<T>(path, {
      ...options,
      method: 'PATCH',
      body: body instanceof FormData ? body : JSON.stringify(body),
    });
  }

  delete<T>(path: string, options?: Omit<RequestOptions, 'method'>): Promise<T> {
    return this.request<T>(path, { ...options, method: 'DELETE' });
  }
}

export const httpClient = new HttpClient();
