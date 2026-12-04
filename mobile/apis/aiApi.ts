import axios from 'axios';
import httpClient, { API_BASE_URL } from '@/apis/httpClient';
import type { AiChatResponse, AiImageMessage, VisualSearchResult } from '@/types/ai';
import { translateApiMessage } from '@/utils/apiError';
import { tokenStorage } from '@/utils/storage';

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i] ?? 0;
    const has2 = i + 1 < bytes.length;
    const has3 = i + 2 < bytes.length;
    const b2 = has2 ? (bytes[i + 1] ?? 0) : 0;
    const b3 = has3 ? (bytes[i + 2] ?? 0) : 0;

    const triplet = (b1 << 16) | (b2 << 8) | b3;
    result += BASE64_CHARS[(triplet >> 18) & 0x3f];
    result += BASE64_CHARS[(triplet >> 12) & 0x3f];
    result += has2 ? BASE64_CHARS[(triplet >> 6) & 0x3f] : '=';
    result += has3 ? BASE64_CHARS[triplet & 0x3f] : '=';
  }
  return result;
}

export type TryOn2DCategory = 'one-pieces' | 'tops' | 'bottoms';

export interface TryOn2DHealthResponse {
  ok: boolean;
  gpu?: string;
  mode?: string;
}

export interface TryOn2DGenerateResult {
  imageUri: string;
  timeSeconds: number;
}

export const aiApi = {
  chat: (message: string) =>
    httpClient.post<never, AiChatResponse>('/ai/chat', { message }),
  chatWithImage: (payload: AiImageMessage) =>
    httpClient.post<never, AiChatResponse>('/ai/chat/with-image', payload),
  /** VIB-93: open to guests; the backend rate-limits by user or IP. */
  visualSearch: (imageBase64: string, mimeType: string) =>
    httpClient.post<never, VisualSearchResult>('/ai/visual-search/match', {
      image_base64: imageBase64,
      mime_type: mimeType,
    }),

  tryon2dHealth: () =>
    httpClient.get<never, TryOn2DHealthResponse>('/ai/tryon-2d/health'),

  async generateTryOn2D(params: {
    personPart: Blob;
    clothPart: Blob;
    category?: TryOn2DCategory;
    numTimesteps?: number;
  }): Promise<TryOn2DGenerateResult> {
    const base = API_BASE_URL.replace(/\/+$/, '');
    const url = `${base}/ai/tryon-2d`;

    const buildBody = () => {
      const fd = new FormData();
      fd.append('person_image', params.personPart);
      fd.append('cloth_image', params.clothPart);
      fd.append('category', params.category ?? 'one-pieces');
      fd.append('num_timesteps', String(params.numTimesteps ?? 10));
      return fd;
    };

    const doFetch = (accessToken: string | null) =>
      fetch(url, {
        method: 'POST',
        headers: accessToken
          ? { Authorization: `Bearer ${accessToken}` }
          : undefined,
        body: buildBody(),
      });

    const startedAt = Date.now();
    const token = await tokenStorage.getAccessToken();
    let response = await doFetch(token);

    if (response.status === 401) {
      const refreshToken = await tokenStorage.getRefreshToken();
      if (refreshToken) {
        try {
          const refreshed = await axios.post<{
            accessToken: string;
            refreshToken: string;
          }>(`${base}/auth/refresh-token`, { refreshToken });
          await tokenStorage.replaceTokens(
            refreshed.data.accessToken,
            refreshed.data.refreshToken,
          );
          response = await doFetch(refreshed.data.accessToken);
        } catch {
          // keep original 401
        }
      }
    }

    if (!response.ok) {
      if (response.status === 401) {
        throw new Error('Vui lòng đăng nhập để sử dụng tính năng thử đồ AI 2D.');
      }
      let message = 'Máy chủ thử đồ AI 2D đang bận, vui lòng thử lại sau.';
      try {
        const text = await response.text();
        try {
          const parsed = JSON.parse(text);
          const raw = parsed?.message ?? parsed?.detail ?? parsed?.error;
          if (Array.isArray(raw) && raw[0]) message = String(raw[0]);
          else if (typeof raw === 'string' && raw.trim()) message = raw;
        } catch {
          if (text.trim()) message = text.trim();
        }
      } catch {
        // ignore read error
      }
      throw new Error(translateApiMessage(message));
    }

    const contentType = response.headers.get('content-type') || 'image/png';
    const mime = contentType.split(';')[0]?.trim() || 'image/png';
    const buffer = await response.arrayBuffer();
    const base64 = uint8ArrayToBase64(new Uint8Array(buffer));
    const timeSeconds = Math.max(
      0.1,
      Math.round((Date.now() - startedAt) / 100) / 10,
    );

    return {
      imageUri: `data:${mime};base64,${base64}`,
      timeSeconds,
    };
  },
};
