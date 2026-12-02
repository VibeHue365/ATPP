import type { Product, ProductCategory } from '@/types/product';

const STYLE_LABELS_VI: Record<string, string> = {
  traditional: 'Truyền thống',
  modern: 'Cách tân',
  vintage: 'Cổ điển',
  edgy: 'Phá cách',
  minimalist: 'Tối giản',
  indie: 'Indie',
  classic: 'Cổ điển',
  royal: 'Hoàng cung',
  ancient: 'Cổ phục',
  heritage: 'Di sản',
  wedding: 'Áo dài cưới',
  couple: 'Áo dài đôi',
  yearbook: 'Kỷ yếu',
  truyen_thong: 'Truyền thống',
  cach_tan: 'Cách tân',
  pha_cach: 'Phá cách',
  co_phuc: 'Cổ phục',
};

export function normalizeCategoryId(
  cat?: { id?: string; _id?: string } | string | null,
): string {
  if (!cat) return '';
  if (typeof cat === 'string') return cat.trim();
  return String(cat.id ?? cat._id ?? '').trim();
}

export function getProductCategoryId(product?: Pick<Product, 'categoryId'> | null): string {
  return normalizeCategoryId(product?.categoryId);
}

export function getProductCategoryName(
  product?: Pick<Product, 'categoryId'> | null,
  categories?: ProductCategory[],
): string | null {
  if (!product?.categoryId) return null;
  if (typeof product.categoryId === 'object' && product.categoryId.name?.trim()) {
    return product.categoryId.name.trim();
  }
  const id = getProductCategoryId(product);
  if (!id || !categories?.length) return null;
  const matched = categories.find((c) => normalizeCategoryId(c) === id);
  return matched?.name?.trim() || null;
}

export function formatProductStyleLabel(style?: string | null): string | null {
  const raw = style?.trim();
  if (!raw) return null;
  const key = raw.toLowerCase().replace(/[\s-]+/g, '_');
  if (STYLE_LABELS_VI[key]) return STYLE_LABELS_VI[key];
  const lower = raw.toLowerCase();
  if (STYLE_LABELS_VI[lower]) return STYLE_LABELS_VI[lower];
  return raw;
}

/**
 * Deduplicate and normalize active DB categories from `/products/categories`,
 * falling back to populated `product.categoryId` objects if the category endpoint returns empty.
 */
export function resolveDisplayCategories(
  apiCategories: ProductCategory[],
  products: Product[] = [],
): Array<{ id: string; name: string; slug: string }> {
  const seen = new Set<string>();
  const result: Array<{ id: string; name: string; slug: string }> = [];

  for (const cat of apiCategories) {
    const id = normalizeCategoryId(cat);
    const name = cat.name?.trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    result.push({ id, name, slug: (cat.slug || '').trim().toLowerCase() });
  }

  if (result.length > 0) return result;

  for (const product of products) {
    if (product.categoryId && typeof product.categoryId === 'object') {
      const id = normalizeCategoryId(product.categoryId);
      const name = product.categoryId.name?.trim();
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      result.push({
        id,
        name,
        slug: (product.categoryId.slug || '').trim().toLowerCase(),
      });
    }
  }

  return result;
}

export function getProductPrimaryBadge(
  product: Product,
  options?: {
    campaignLabel?: string | null;
    categories?: ProductCategory[];
  },
): string | null {
  const explicitBadge = product.badges?.[0]?.label?.trim();
  if (explicitBadge) return explicitBadge;
  if (options?.campaignLabel) return options.campaignLabel;
  const categoryName = getProductCategoryName(product, options?.categories);
  if (categoryName) return categoryName;
  const styleLabel = formatProductStyleLabel(product.style);
  if (styleLabel) return styleLabel;
  const material = product.materials?.[0]?.trim();
  return material || null;
}

export function getCategoryIconName(
  slugOrName: string,
): 'sparkles-outline' | 'woman-outline' | 'man-outline' | 'people-outline' | 'ribbon-outline' | 'heart-outline' | 'school-outline' | 'shirt-outline' {
  const normalized = slugOrName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
  if (!normalized) return 'sparkles-outline';
  if (normalized.includes('nam') || normalized.includes('male')) return 'man-outline';
  if (normalized.includes('doi') || normalized.includes('cap') || normalized.includes('couple')) {
    return 'people-outline';
  }
  if (normalized.includes('cuoi') || normalized.includes('hy') || normalized.includes('wedding')) {
    return 'heart-outline';
  }
  if (normalized.includes('ky yeu') || normalized.includes('ky-yeu') || normalized.includes('hoc')) {
    return 'school-outline';
  }
  if (
    normalized.includes('co phuc') ||
    normalized.includes('co-phuc') ||
    normalized.includes('nhat binh') ||
    normalized.includes('nhat-binh') ||
    normalized.includes('ngu than') ||
    normalized.includes('ao tac')
  ) {
    return 'ribbon-outline';
  }
  if (normalized.includes('nu') || normalized.includes('female') || normalized.includes('truyen thong') || normalized.includes('cach tan')) {
    return 'woman-outline';
  }
  return 'shirt-outline';
}

/**
 * Resolves the ordered gallery image URLs for a product when a specific color is selected.
 * If `product.colorImages` contains photos for `selectedColor`, those photos appear first
 * (deduplicated), followed by the remaining general lookbook photos.
 */
export function resolveProductGalleryImages(
  product?: Pick<Product, 'images' | 'colorImages'> | null,
  selectedColor?: string | null,
): string[] {
  const baseImages = (product?.images ?? []).filter(Boolean);
  const normalizedColor = selectedColor?.trim().toUpperCase();
  if (!normalizedColor || !product?.colorImages?.length) {
    return baseImages;
  }

  const matchedEntry = product.colorImages.find(
    (entry) => entry.color?.trim().toUpperCase() === normalizedColor,
  );
  const colorPhotos = (matchedEntry?.images ?? []).filter(Boolean);
  if (colorPhotos.length === 0) {
    return baseImages;
  }

  const seen = new Set<string>(colorPhotos);
  const merged = [...colorPhotos];
  for (const img of baseImages) {
    if (!seen.has(img)) {
      seen.add(img);
      merged.push(img);
    }
  }
  return merged;
}
