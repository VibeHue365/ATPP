import {
  BadRequestException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { TryonController } from '../controllers/tryon.controller';
import { TryonService } from './tryon.service';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string, defaultValue?: unknown) => {
      const value = values[key];
      return value === undefined ? defaultValue : value;
    },
  } as unknown as ConfigService;
}

const sampleParams = {
  personBuffer: Buffer.from('person-bytes'),
  personFilename: 'person.jpg',
  personMimeType: 'image/jpeg',
  clothBuffer: Buffer.from('cloth-bytes'),
  clothFilename: 'cloth.png',
  clothMimeType: 'image/png',
  category: 'one-pieces',
  numTimesteps: 10,
};

describe('TryonService & TryonController safeguard', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('disables Try-On 2D by default in production and makes zero outbound fetch calls', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const service = new TryonService(
      makeConfig({
        NODE_ENV: 'production',
        TRYON_2D_API_URL: 'https://example.hf.space',
        HF_TOKEN: 'hf_test_token',
      }),
    );

    expect(service.isEnabled()).toBe(false);
    await expect(service.checkHealth()).resolves.toEqual({ ok: false, mode: 'DISABLED' });
    await expect(service.generate2D(sampleParams)).rejects.toThrow(ServiceUnavailableException);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respects explicit TRYON_2D_ENABLED=false even in development', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;

    const service = new TryonService(
      makeConfig({
        NODE_ENV: 'development',
        TRYON_2D_ENABLED: 'false',
        TRYON_2D_API_URL: 'https://example.hf.space',
        HF_TOKEN: 'hf_test_token',
      }),
    );

    expect(service.isEnabled()).toBe(false);
    await expect(service.checkHealth()).resolves.toEqual({ ok: false, mode: 'DISABLED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('caches checkHealth result for 60s when TRYON_2D_ENABLED=true', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ gpu_name: 'NVIDIA T4', mode: 'SERVER_ACTIVE' }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const service = new TryonService(
      makeConfig({
        NODE_ENV: 'production',
        TRYON_2D_ENABLED: 'true',
        TRYON_2D_API_URL: 'https://example.hf.space',
        HF_TOKEN: 'hf_test_token',
      }),
    );

    const first = await service.checkHealth();
    const second = await service.checkHealth();

    expect(first).toEqual({ ok: true, gpu: 'NVIDIA T4', mode: 'SERVER_ACTIVE' });
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.hf.space/health',
      expect.objectContaining({
        headers: { Authorization: 'Bearer hf_test_token' },
      }),
    );
  });

  it('does not trigger a second inference call on timeout or 429', async () => {
    const timeoutErr = new Error('The operation timed out');
    timeoutErr.name = 'TimeoutError';
    const fetchMock = jest.fn().mockRejectedValueOnce(timeoutErr);
    global.fetch = fetchMock as unknown as typeof fetch;

    const service = new TryonService(
      makeConfig({
        NODE_ENV: 'production',
        TRYON_2D_ENABLED: 'true',
        TRYON_2D_API_URL: 'https://example.hf.space',
      }),
    );

    await expect(service.generate2D(sampleParams)).rejects.toThrow(ServiceUnavailableException);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const fetch429 = jest.fn().mockResolvedValueOnce({ ok: false, status: 429 });
    global.fetch = fetch429 as unknown as typeof fetch;
    await expect(service.generate2D(sampleParams)).rejects.toThrow(ServiceUnavailableException);
    expect(fetch429).toHaveBeenCalledTimes(1);
  });

  it('enforces assertEnabled and file validation before consuming quotas, then enforces 3-tier quotas', async () => {
    const rateLimitMock = {
      assertRateLimit: jest.fn().mockResolvedValue(undefined),
    };
    const disabledService = new TryonService(
      makeConfig({ NODE_ENV: 'production' }),
    );
    const disabledController = new TryonController(
      disabledService,
      rateLimitMock as any,
    );
    const fakeRes = { setHeader: jest.fn() } as unknown as Response;
    const fakeUser = { sub: 'user-1' } as any;

    await expect(
      disabledController.generate2D(fakeUser, {}, {}, fakeRes),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(rateLimitMock.assertRateLimit).not.toHaveBeenCalled();

    const enabledService = new TryonService(
      makeConfig({
        NODE_ENV: 'production',
        TRYON_2D_ENABLED: 'true',
        TRYON_2D_PER_MINUTE_LIMIT: '2',
        TRYON_2D_DAILY_USER_LIMIT: '5',
        TRYON_2D_DAILY_GLOBAL_LIMIT: '30',
      }),
    );
    jest.spyOn(enabledService, 'generate2D').mockResolvedValue(Buffer.from('png-out'));
    const enabledController = new TryonController(
      enabledService,
      rateLimitMock as any,
    );

    // Invalid files should fail before touching rate limits
    await expect(
      enabledController.generate2D(fakeUser, {}, {}, fakeRes),
    ).rejects.toThrow(BadRequestException);
    expect(rateLimitMock.assertRateLimit).not.toHaveBeenCalled();

    const validFiles = {
      person_image: [
        {
          buffer: Buffer.from('p'),
          originalname: 'p.jpg',
          mimetype: 'image/jpeg',
        } as Express.Multer.File,
      ],
      cloth_image: [
        {
          buffer: Buffer.from('c'),
          originalname: 'c.png',
          mimetype: 'image/png',
        } as Express.Multer.File,
      ],
    };

    await enabledController.generate2D(fakeUser, validFiles, {}, fakeRes);
    expect(rateLimitMock.assertRateLimit).toHaveBeenCalledTimes(3);
    expect(rateLimitMock.assertRateLimit).toHaveBeenNthCalledWith(1, 'ai_tryon_user-1', 2, 60);
    expect(rateLimitMock.assertRateLimit).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/^ai_tryon_day_\d{4}-\d{2}-\d{2}_user-1$/),
      5,
      86_400,
    );
    expect(rateLimitMock.assertRateLimit).toHaveBeenNthCalledWith(
      3,
      expect.stringMatching(/^ai_tryon_global_\d{4}-\d{2}-\d{2}$/),
      30,
      86_400,
    );

    // Exceeding global daily cap throws 429 with clear Vietnamese message
    rateLimitMock.assertRateLimit
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new HttpException('Too many requests', HttpStatus.TOO_MANY_REQUESTS));

    await expect(
      enabledController.generate2D(fakeUser, validFiles, {}, fakeRes),
    ).rejects.toThrow('Hệ thống thử đồ AI đã đạt giới hạn lượt xử lý trong ngày');
  });
});
