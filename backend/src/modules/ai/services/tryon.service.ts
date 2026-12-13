import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const DEFAULT_TRYON_2D_API_URL = 'https://kianalover-tago-tryon-api.hf.space';
const DEFAULT_TRYON_TIMEOUT_MS = 120_000;
const HEALTH_TIMEOUT_MS = 10_000;
const HEALTH_CACHE_TTL_MS = 60_000;
const DEFAULT_PER_MINUTE_LIMIT = 2;
const DEFAULT_DAILY_USER_LIMIT = 5;
const DEFAULT_DAILY_GLOBAL_LIMIT = 30;

export interface ForwardTryOnParams {
  personBuffer: Buffer;
  personFilename: string;
  personMimeType: string;
  clothBuffer: Buffer;
  clothFilename: string;
  clothMimeType: string;
  category: string;
  numTimesteps: number;
  garmentPhotoType?: string;
}

export interface TryOnHealthResult {
  ok: boolean;
  gpu?: string;
  mode?: string;
}

@Injectable()
export class TryonService {
  private readonly logger = new Logger(TryonService.name);
  private healthCache: { result: TryOnHealthResult; expiresAt: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  private parsePositiveInt(key: string, fallback: number): number {
    const rawValue = this.config.get<string>(key);
    if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
      return fallback;
    }
    const parsed = Number.parseInt(String(rawValue).trim(), 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  }

  isEnabled(): boolean {
    const baseUrl = this.getBaseUrl();
    if (!baseUrl) {
      return false;
    }
    const rawFlag = this.config.get<string>('TRYON_2D_ENABLED');
    if (rawFlag !== undefined && rawFlag !== null && String(rawFlag).trim() !== '') {
      const normalized = String(rawFlag).trim().toLowerCase();
      if (['false', '0', 'off', 'no'].includes(normalized)) {
        return false;
      }
      if (['true', '1', 'on', 'yes'].includes(normalized)) {
        return true;
      }
    }
    const nodeEnv = String(this.config.get<string>('NODE_ENV', 'development'))
      .trim()
      .toLowerCase();
    // Safe default on production: keep Try-On 2D off until explicitly opted in via TRYON_2D_ENABLED=true
    return nodeEnv !== 'production';
  }

  assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new ServiceUnavailableException(
        'Tính năng Thử đồ AI 2D hiện đang tạm đóng để tiết kiệm tài nguyên. Vui lòng thử lại sau.',
      );
    }
  }

  getQuotaLimits(): {
    perMinuteUserLimit: number;
    dailyUserLimit: number;
    dailyGlobalLimit: number;
  } {
    return {
      perMinuteUserLimit: this.parsePositiveInt(
        'TRYON_2D_PER_MINUTE_LIMIT',
        DEFAULT_PER_MINUTE_LIMIT,
      ),
      dailyUserLimit: this.parsePositiveInt(
        'TRYON_2D_DAILY_USER_LIMIT',
        DEFAULT_DAILY_USER_LIMIT,
      ),
      dailyGlobalLimit: this.parsePositiveInt(
        'TRYON_2D_DAILY_GLOBAL_LIMIT',
        DEFAULT_DAILY_GLOBAL_LIMIT,
      ),
    };
  }

  getVietnamDateKey(now: Date = new Date()): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }

  private getBaseUrl(): string {
    const raw = this.config.get<string>('TRYON_2D_API_URL', DEFAULT_TRYON_2D_API_URL);
    return String(raw ?? '').trim().replace(/\/+$/, '').replace(/\/health$/, '');
  }

  private getAuthHeaders(): Record<string, string> {
    const baseUrl = this.getBaseUrl().toLowerCase();
    if (!baseUrl.includes('hf.space') && !baseUrl.includes('huggingface.co')) {
      return {};
    }
    const token = this.config.get<string>('HF_TOKEN', '').trim();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }

  private getTimeoutMs(): number {
    const raw = Number(this.config.get<string>('TRYON_2D_TIMEOUT_MS', String(DEFAULT_TRYON_TIMEOUT_MS)));
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TRYON_TIMEOUT_MS;
  }

  private buildTryOnFormData(params: ForwardTryOnParams): FormData {
    const formData = new FormData();
    formData.append(
      'person_image',
      new Blob([new Uint8Array(params.personBuffer)], { type: params.personMimeType }),
      params.personFilename || 'person.jpg',
    );
    formData.append(
      'cloth_image',
      new Blob([new Uint8Array(params.clothBuffer)], { type: params.clothMimeType }),
      params.clothFilename || 'cloth.jpg',
    );
    formData.append('category', params.category);
    formData.append('num_timesteps', String(params.numTimesteps));
    if (params.garmentPhotoType) {
      formData.append('garment_photo_type', params.garmentPhotoType);
    }
    return formData;
  }

  async checkHealth(): Promise<TryOnHealthResult> {
    if (!this.isEnabled()) {
      return { ok: false, mode: 'DISABLED' };
    }
    const now = Date.now();
    if (this.healthCache && this.healthCache.expiresAt > now) {
      return this.healthCache.result;
    }

    const baseUrl = this.getBaseUrl();
    let result: TryOnHealthResult;
    try {
      const res = await fetch(`${baseUrl}/health`, {
        method: 'GET',
        headers: this.getAuthHeaders(),
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      if (!res.ok) {
        result = { ok: false };
      } else {
        const data = (await res.json()) as {
          gpu_name?: string;
          gpu_available?: boolean;
          mode?: string;
        };
        result = {
          ok: true,
          gpu: data.gpu_name || (data.gpu_available ? 'NVIDIA GPU' : 'Active'),
          mode: data.mode || 'SERVER_ACTIVE',
        };
      }
    } catch (error) {
      this.logger.warn(`Try-on health check failed: ${(error as Error).message}`);
      result = { ok: false };
    }

    this.healthCache = { result, expiresAt: now + HEALTH_CACHE_TTL_MS };
    return result;
  }

  async generate2D(params: ForwardTryOnParams): Promise<Buffer> {
    this.assertEnabled();

    const baseUrl = this.getBaseUrl();
    const headers = this.getAuthHeaders();
    const timeoutMs = this.getTimeoutMs();

    // 1. Try binary PNG endpoint first
    try {
      const response = await fetch(`${baseUrl}/api/v1/tryon-2d`, {
        method: 'POST',
        headers,
        body: this.buildTryOnFormData(params),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.ok) {
        const arrayBuf = await response.arrayBuffer();
        return Buffer.from(arrayBuf);
      }

      if (response.status === 401 || response.status === 403) {
        this.logger.error(`HF Space auth failed (${response.status}). Check HF_TOKEN.`);
        throw new BadGatewayException('Máy chủ AI từ chối xác thực (kiểm tra HF_TOKEN).');
      }
      if (response.status === 429) {
        throw new ServiceUnavailableException(
          'Máy chủ AI đang quá tải hoặc tạm hết hạn mức GPU. Vui lòng thử lại sau.',
        );
      }
      if (response.status === 503) {
        throw new ServiceUnavailableException(
          'Máy chủ AI đang tạm dừng hoặc đang khởi động. Vui lòng thử lại sau ít phút.',
        );
      }
    } catch (error) {
      if (error instanceof BadGatewayException || error instanceof ServiceUnavailableException) {
        throw error;
      }
      if ((error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError') {
        this.logger.warn(`Primary /api/v1/tryon-2d timed out after ${timeoutMs}ms`);
        throw new ServiceUnavailableException(
          'Máy chủ AI xử lý quá thời gian chờ. Vui lòng thử lại sau ít phút.',
        );
      }
      this.logger.warn(`Primary /api/v1/tryon-2d failed: ${(error as Error).message}`);
    }

    // 2. Fallback to JSON base64 endpoint (only for non-timeout/non-503/non-429 compatibility)
    let detailMessage = 'Lỗi máy chủ AI khi ghép ảnh 2D';
    try {
      const responseJson = await fetch(`${baseUrl}/api/v1/tryon-2d/json`, {
        method: 'POST',
        headers,
        body: this.buildTryOnFormData(params),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (responseJson.ok) {
        const data = (await responseJson.json()) as { image_base64?: string };
        const base64Payload = data.image_base64?.replace(/^data:image\/\w+;base64,/, '');
        if (base64Payload) {
          return Buffer.from(base64Payload, 'base64');
        }
      } else {
        if (responseJson.status === 429) {
          throw new ServiceUnavailableException(
            'Máy chủ AI đang quá tải hoặc tạm hết hạn mức GPU. Vui lòng thử lại sau.',
          );
        }
        if (responseJson.status === 503) {
          throw new ServiceUnavailableException(
            'Máy chủ AI đang tạm dừng hoặc đang khởi động. Vui lòng thử lại sau ít phút.',
          );
        }
        try {
          const errBody = (await responseJson.json()) as { detail?: string };
          if (errBody?.detail) {
            detailMessage = errBody.detail;
          }
        } catch {
          // ignore non-JSON error body
        }
      }
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      this.logger.error(`Fallback /api/v1/tryon-2d/json failed: ${(error as Error).message}`);
      throw new ServiceUnavailableException(
        'Không thể kết nối máy chủ AI thử đồ. Có thể Space đang ngủ hoặc tạm dừng.',
      );
    }

    throw new BadGatewayException(detailMessage);
  }
}
