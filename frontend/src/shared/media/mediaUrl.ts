import { API_BASE_URL } from '../../config/env';

const ABSOLUTE_URL_PATTERN = /^(?:https?:|data:|blob:)/i;

/**
 * Legacy seed records referenced `/uploads/products/demo/<file>`, while those
 * bundled demo assets live directly under `frontend/public/<file>`.
 */
const BUNDLED_PUBLIC_DEMO_FILES = new Set([
  'ai_mockup.webp',
  'avatar_hanna.webp',
  'avatar_mai_anh.webp',
  'avatar_minh_tam.webp',
  'cuc_hoa_mi.webp',
  'hero_bg.webp',
  'hoang_minh.webp',
  'hong_lien_hoa.webp',
  'lam_ngoc.webp',
  'le_thao.webp',
  'nang_thuy_tien.webp',
  'partner_cover.jpg',
  'phuong_hoang.webp',
  'tran_bao.webp',
  'tuyet_mai.webp',
]);

const EXTRA_DEMO_PUBLIC_FILES = new Set([
  'ao_dai_do.webp',
  'avatar_co_phong.svg',
]);

const STOCK_OR_PLACEHOLDER_HOSTS = [
  'unsplash.com',
  'example.com',
  'ui-avatars.com',
  'dicebear.com',
  'pravatar.cc',
];

const INLINE_PREVIEW_URL_PATTERN = /^(?:data:|blob:)/i;

const extractNormalizedPathname = (value: string): string => {
  if (/^https?:\/\//i.test(value)) {
    try {
      return new URL(value).pathname.toLowerCase();
    } catch {
      return value.split(/[?#]/)[0].toLowerCase();
    }
  }
  const withoutQuery = value.split(/[?#]/)[0].trim();
  const normalized = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  return normalized.toLowerCase();
};

/**
 * Returns true when an image URL is empty, points to bundled `frontend/public/`
 * demo assets, legacy `/uploads/products/demo/*` seed files, or stock placeholder hosts.
 */
export const isDemoOrStockImageUrl = (value?: string | null): boolean => {
  if (typeof value !== 'string') {
    return true;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return true;
  }
  if (INLINE_PREVIEW_URL_PATTERN.test(trimmed)) {
    return false;
  }

  const lower = trimmed.toLowerCase();
  if (STOCK_OR_PLACEHOLDER_HOSTS.some((host) => lower.includes(host))) {
    return true;
  }

  const pathname = extractNormalizedPathname(trimmed);
  if (
    pathname.startsWith('/uploads/products/demo/') ||
    pathname.startsWith('/figma/') ||
    pathname.startsWith('/figma-overview/')
  ) {
    return true;
  }

  const fileName = pathname.startsWith('/') ? pathname.slice(1) : pathname;
  if (
    fileName &&
    !fileName.includes('/') &&
    (BUNDLED_PUBLIC_DEMO_FILES.has(fileName) || EXTRA_DEMO_PUBLIC_FILES.has(fileName))
  ) {
    return true;
  }

  return false;
};

/**
 * Converts a media path returned by the API into a browser-safe URL.
 * API responses can contain either a full CDN URL or a relative `/uploads/...` path.
 */
export const getMediaUrl = (value?: string | null): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  const url = value.trim();

  if (!url) {
    return undefined;
  }

  if (ABSOLUTE_URL_PATTERN.test(url)) {
    return url;
  }

  const baseUrl = API_BASE_URL.replace(/\/$/, '');
  const normalizedPath = url.startsWith('/') ? url : `/${url}`;

  if (normalizedPath.startsWith('/uploads/products/demo/')) {
    const fileName = normalizedPath.slice('/uploads/products/demo/'.length);
    if (BUNDLED_PUBLIC_DEMO_FILES.has(fileName)) {
      return `/${fileName}`;
    }
  }

  if (normalizedPath.startsWith('/uploads/')) {
    return `${baseUrl}${normalizedPath}`;
  }

  return normalizedPath;
};

export const getMediaUrls = (values?: Array<string | null | undefined>): string[] => {
  const unique = new Set<string>();
  for (const value of values ?? []) {
    const resolved = getMediaUrl(value);
    if (resolved) {
      unique.add(resolved);
    }
  }
  return Array.from(unique);
};

export const getFirstMediaUrl = (...candidates: Array<string | null | undefined>): string | undefined =>
  candidates.map(getMediaUrl).find((url): url is string => Boolean(url));

/**
 * Resolves a real user/partner avatar URL and strips missing, bundled demo,
 * or stock placeholder URLs so UI components render clean empty placeholders instead.
 */
export const sanitizeRealAvatarUrl = (value?: string | null): string => {
  if (typeof value !== 'string') {
    return '';
  }
  const trimmed = value.trim();
  if (!trimmed || isDemoOrStockImageUrl(trimmed)) {
    return '';
  }
  return getMediaUrl(trimmed) ?? '';
};
