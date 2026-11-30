import { BadRequestException } from '@nestjs/common';

const ALLOWED_MOBILE_REDIRECT_SCHEMES = new Set([
  'tago:',
  'vibehue:',
  'exp:',
  'exps:',
]);

/**
 * Extracts the primary frontend origin from FRONTEND_URL.
 * Supports comma-separated origin strings (used in CORS settings)
 * and strips any trailing slash.
 */
export function getPrimaryFrontendUrl(rawUrl?: string | null): string {
  if (!rawUrl) {
    return 'http://localhost:5173';
  }

  const primary = rawUrl.split(',')[0].trim();
  return (primary || 'http://localhost:5173').replace(/\/+$/, '');
}

/**
 * Extracts normalized origins (scheme + host + port) from comma-separated FRONTEND_URL.
 */
export function getAllowedFrontendOrigins(rawUrl?: string | null): string[] {
  const entries = (rawUrl || 'http://localhost:5173')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  const origins: string[] = [];
  for (const entry of entries) {
    try {
      origins.push(new URL(entry).origin);
    } catch {
      // Ignore malformed origin entries
    }
  }

  return origins.length > 0 ? origins : ['http://localhost:5173'];
}

/**
 * Validates an OAuth redirect_uri against trusted mobile deep-link schemes
 * and configured FRONTEND_URL origins to prevent Open Redirect / OAuth code theft.
 */
export function assertSafeOAuthRedirectUri(
  redirectUri: string,
  rawFrontendUrl?: string | null,
  nodeEnv?: string | null,
): string {
  const trimmed = redirectUri.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BadRequestException('Invalid OAuth redirect_uri');
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException('Invalid OAuth redirect_uri');
  }

  const protocol = parsed.protocol.toLowerCase();
  if (ALLOWED_MOBILE_REDIRECT_SCHEMES.has(protocol)) {
    return trimmed;
  }

  if (protocol === 'https:' || protocol === 'http:') {
    const allowedOrigins = getAllowedFrontendOrigins(rawFrontendUrl);
    if (allowedOrigins.includes(parsed.origin)) {
      return trimmed;
    }

    if (
      nodeEnv !== 'production' &&
      protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return trimmed;
    }
  }

  throw new BadRequestException('Invalid OAuth redirect_uri');
}
