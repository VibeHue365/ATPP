import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  assertSafeOAuthRedirectUri,
  getAllowedFrontendOrigins,
} from '../../../common/config/frontend-url.util';
import {
  resolveAuthIpRateLimit,
  resolveBcryptSaltRounds,
} from './auth-runtime-config.util';

describe('Auth runtime config & OAuth redirect validation', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  const makeConfig = (values: Record<string, string | undefined>) =>
    ({
      get: jest.fn((key: string) => values[key]),
    }) as unknown as ConfigService;

  describe('resolveAuthIpRateLimit', () => {
    it('falls back to defaultLimit when no env overrides exist', () => {
      delete process.env.THROTTLE_AUTH_LIMIT;
      delete process.env.AUTH_IP_RATE_LIMIT;
      delete process.env.AUTH_REGISTER_IP_LIMIT;

      expect(
        resolveAuthIpRateLimit(makeConfig({}), 5, 'AUTH_REGISTER_IP_LIMIT'),
      ).toBe(5);
    });

    it('scales up automatically when THROTTLE_AUTH_LIMIT is higher than default', () => {
      expect(
        resolveAuthIpRateLimit(
          makeConfig({ THROTTLE_AUTH_LIMIT: '2000' }),
          5,
          'AUTH_REGISTER_IP_LIMIT',
        ),
      ).toBe(2000);
    });

    it('prefers specific env key over shared AUTH_IP_RATE_LIMIT and THROTTLE_AUTH_LIMIT', () => {
      expect(
        resolveAuthIpRateLimit(
          makeConfig({
            THROTTLE_AUTH_LIMIT: '2000',
            AUTH_IP_RATE_LIMIT: '1500',
            AUTH_REGISTER_IP_LIMIT: '500',
          }),
          5,
          'AUTH_REGISTER_IP_LIMIT',
        ),
      ).toBe(500);
    });
  });

  describe('resolveBcryptSaltRounds', () => {
    it('uses BCRYPT_SALT_ROUNDS when valid (10..14)', () => {
      expect(resolveBcryptSaltRounds(makeConfig({ BCRYPT_SALT_ROUNDS: '10' }))).toBe(
        10,
      );
    });

    it('defaults to 12 when unset or out of range', () => {
      delete process.env.BCRYPT_SALT_ROUNDS;
      expect(resolveBcryptSaltRounds(makeConfig({}))).toBe(12);
      expect(resolveBcryptSaltRounds(makeConfig({ BCRYPT_SALT_ROUNDS: '4' }))).toBe(
        12,
      );
    });
  });

  describe('assertSafeOAuthRedirectUri', () => {
    const prodOrigins = 'https://tagohue.app,https://www.tagohue.app';

    it('extracts normalized allowed origins', () => {
      expect(getAllowedFrontendOrigins(prodOrigins)).toEqual([
        'https://tagohue.app',
        'https://www.tagohue.app',
      ]);
    });

    it('allows trusted mobile deep links and configured production origins', () => {
      expect(
        assertSafeOAuthRedirectUri('tago://oauth/callback', prodOrigins, 'production'),
      ).toBe('tago://oauth/callback');
      expect(
        assertSafeOAuthRedirectUri(
          'vibehue://auth/callback',
          prodOrigins,
          'production',
        ),
      ).toBe('vibehue://auth/callback');
      expect(
        assertSafeOAuthRedirectUri(
          'exp://192.168.1.5:8081/--/oauth',
          prodOrigins,
          'production',
        ),
      ).toBe('exp://192.168.1.5:8081/--/oauth');
      expect(
        assertSafeOAuthRedirectUri(
          'https://tagohue.app/oauth/callback',
          prodOrigins,
          'production',
        ),
      ).toBe('https://tagohue.app/oauth/callback');
    });

    it('rejects untrusted external origins, javascript: schemes, and localhost in production', () => {
      for (const bad of [
        'https://evil.example/steal',
        'https://tagohue.app.evil.com/oauth',
        'javascript:alert(1)',
        'http://localhost:5173/oauth/callback',
        'https://user:pass@tagohue.app/oauth',
      ]) {
        expect(() =>
          assertSafeOAuthRedirectUri(bad, prodOrigins, 'production'),
        ).toThrow(BadRequestException);
      }
    });

    it('allows localhost in development mode', () => {
      expect(
        assertSafeOAuthRedirectUri(
          'http://localhost:5173/oauth/callback',
          prodOrigins,
          'development',
        ),
      ).toBe('http://localhost:5173/oauth/callback');
    });
  });
});
