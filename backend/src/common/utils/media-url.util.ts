const BUNDLED_DEMO_PUBLIC_FILES = new Set([
  'ai_mockup.webp',
  'ao_dai_do.webp',
  'avatar_co_phong.svg',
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

const STOCK_OR_PLACEHOLDER_HOSTS = [
  'unsplash.com',
  'example.com',
  'ui-avatars.com',
  'dicebear.com',
  'pravatar.cc',
];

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
 * Returns real user/partner avatar URLs and strips empty, stock placeholder,
 * or bundled `frontend/public/` demo paths (`''` when absent/demo).
 */
export const sanitizeRealAvatarUrl = (url?: string | null): string => {
  if (!url || typeof url !== 'string') {
    return '';
  }
  const trimmed = url.trim();
  if (!trimmed) {
    return '';
  }

  const lower = trimmed.toLowerCase();
  if (STOCK_OR_PLACEHOLDER_HOSTS.some((host) => lower.includes(host))) {
    return '';
  }

  if (/^(?:data:|blob:)/i.test(trimmed)) {
    return trimmed;
  }

  const pathname = extractNormalizedPathname(trimmed);
  if (
    pathname.startsWith('/uploads/products/demo/') ||
    pathname.startsWith('/figma/') ||
    pathname.startsWith('/figma-overview/')
  ) {
    return '';
  }

  const fileName = pathname.startsWith('/') ? pathname.slice(1) : pathname;
  if (fileName && !fileName.includes('/') && BUNDLED_DEMO_PUBLIC_FILES.has(fileName)) {
    return '';
  }

  return trimmed;
};
