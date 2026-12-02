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

export interface ForwardTryOnParams {
  personBuffer: Buffer;
  personFilename: string;
  personMimeType: string;
  clothBuffer: Buffer;
  clothFilename: string;
  clothMimeType: string;
  category: string;
  numTimesteps: number;
}

@Injectable()
export class TryonService {
  private readonly logger = new Logger(TryonService.name);

  constructor(private readonly config: ConfigService) {}

  private getBaseUrl(): string {
    const raw = this.config.get<string>('TRYON_2D_API_URL', DEFAULT_TRYON_2D_API_URL);
    return raw.trim().replace(/\/+$/, '').replace(/\/health$/, '');
  }

  private getAuthHeaders(): Record<string, string> {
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
    return formData;
  }

  async checkHealth(): Promise<{ ok: boolean; gpu?: string; mode?: string }> {
    const baseUrl = this.getBaseUrl();
    try {
      const res = await fetch(`${baseUrl}/health`, {
        method: 'GET',
        headers: this.getAuthHeaders(),
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      if (!res.ok) {
        return { ok: false };
      }
      const data = (await res.json()) as {
        gpu_name?: string;
        gpu_available?: boolean;
        mode?: string;
      };
      return {
        ok: true,
        gpu: data.gpu_name || (data.gpu_available ? 'NVIDIA GPU' : 'Active'),
        mode: data.mode || 'SERVER_ACTIVE',
      };
    } catch (error) {
      this.logger.warn(`Try-on health check failed: ${(error as Error).message}`);
      return { ok: false };
    }
  }

  async generate2D(params: ForwardTryOnParams): Promise<Buffer> {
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
      if (response.status === 503) {
        throw new ServiceUnavailableException(
          'Máy chủ AI đang tạm dừng hoặc đang khởi động. Vui lòng thử lại sau ít phút.',
        );
      }
    } catch (error) {
      if (error instanceof BadGatewayException || error instanceof ServiceUnavailableException) {
        throw error;
      }
      this.logger.warn(`Primary /api/v1/tryon-2d failed: ${(error as Error).message}`);
    }

    // 2. Fallback to JSON base64 endpoint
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
