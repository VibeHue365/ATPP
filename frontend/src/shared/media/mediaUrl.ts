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
