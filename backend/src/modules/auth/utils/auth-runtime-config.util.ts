import type { ConfigService } from '@nestjs/config';

function parsePositiveInt(value: unknown): number | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

function readEnv(
  configService: ConfigService | undefined,
  key: string,
): unknown {
  const fromConfig = configService?.get<unknown>(key);
  if (fromConfig !== undefined && fromConfig !== null && fromConfig !== '') {
    return fromConfig;
  }
  return process.env[key];
}

/**
 * Resolves per-IP auth rate limits so shared Wi-Fi / production deployments
 * configured with a high THROTTLE_AUTH_LIMIT (or AUTH_IP_RATE_LIMIT) do not
 * get throttled by hardcoded low per-IP caps, while preserving safe defaults.
 */
export function resolveAuthIpRateLimit(
  configService: ConfigService | undefined,
  defaultLimit: number,
  specificEnvKey?: string,
): number {
  if (specificEnvKey) {
    const specific = parsePositiveInt(readEnv(configService, specificEnvKey));
    if (specific !== null) {
      return specific;
    }
  }

  const sharedOverride = parsePositiveInt(
    readEnv(configService, 'AUTH_IP_RATE_LIMIT'),
  );
  if (sharedOverride !== null) {
    return sharedOverride;
  }

  const throttleAuthLimit = parsePositiveInt(
    readEnv(configService, 'THROTTLE_AUTH_LIMIT'),
  );
  if (throttleAuthLimit !== null && throttleAuthLimit > defaultLimit) {
    return throttleAuthLimit;
  }

  return defaultLimit;
}

/**
 * Resolves bcrypt cost factor from BCRYPT_SALT_ROUNDS (10..14, default 12).
 */
export function resolveBcryptSaltRounds(
  configService?: ConfigService,
): number {
  const configured = parsePositiveInt(
    readEnv(configService, 'BCRYPT_SALT_ROUNDS'),
  );
  if (configured === null || configured < 10 || configured > 14) {
    return 12;
  }
  return configured;
}
