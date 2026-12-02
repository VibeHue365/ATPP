import {
  DESTINATION_CITIES,
  findDestinationByCode,
  findDestinationByText,
} from '@/contexts/DestinationContext';
import type { Product, ProductCategory } from '@/types/product';
import {
  formatProductStyleLabel,
  getCategoryIconName,
  getProductCategoryId,
  getProductCategoryName,
  getProductPrimaryBadge,
  resolveDisplayCategories,
  resolveProductGalleryImages,
} from '@/utils/productLabels';

const baseProduct = (overrides: Partial<Product> = {}): Product => ({
  _id: 'prod-1',
  name: 'Áo dài Nhật Bình Hoàng Hậu',
  basePrice: 350000,
  images: ['/img.jpg'],
  sizes: ['S', 'M'],
  colors: ['RED'],
  ...overrides,
});

describe('DestinationContext helpers', () => {
  it('defines canonical backend filterValue for every destination city', () => {
    expect(DESTINATION_CITIES.length).toBeGreaterThanOrEqual(6);
    for (const city of DESTINATION_CITIES) {
      expect(city.filterValue.trim().length).toBeGreaterThan(0);
    }
    expect(findDestinationByCode('hue')?.filterValue).toBe('Huế');
    expect(findDestinationByCode('da-nang')?.filterValue).toBe('Đà Nẵng');
    expect(findDestinationByCode('hcm')?.filterValue).toBe('Hồ Chí Minh');
  });

  it('resolves destination cities from code, shortName, full name, or backend filter text', () => {
    expect(findDestinationByText('Đà Nẵng')?.code).toBe('da-nang');
    expect(findDestinationByText('Cố đô Huế')?.code).toBe('hue');
    expect(findDestinationByText('TP.HCM')?.filterValue).toBe('Hồ Chí Minh');
    expect(findDestinationByText('Hồ Chí Minh')?.code).toBe('hcm');
    expect(findDestinationByText('')).toBeUndefined();
  });
});

describe('productLabels helpers', () => {
  it('translates raw English/uppercase product style codes into Vietnamese', () => {
    expect(formatProductStyleLabel('traditional')).toBe('Truyền thống');
    expect(formatProductStyleLabel('TRADITIONAL')).toBe('Truyền thống');
    expect(formatProductStyleLabel('modern')).toBe('Cách tân');
    expect(formatProductStyleLabel('MODERN')).toBe('Cách tân');
    expect(formatProductStyleLabel('vintage')).toBe('Cổ điển');
    expect(formatProductStyleLabel('Cổ phục cung đình')).toBe('Cổ phục cung đình');
    expect(formatProductStyleLabel('')).toBeNull();
  });

  it('prefers live DB categories and deduplicates by id', () => {
    const apiCategories: ProductCategory[] = [
      { id: 'cat-1', name: 'Áo dài Truyền thống', slug: 'ao-dai-truyen-thong' },
      { id: 'cat-2', name: 'Cổ phục Nhật Bình', slug: 'co-phuc-nhat-binh' },
      { id: 'cat-1', name: 'Duplicate', slug: 'dup' },
    ];
    const products = [
      baseProduct({ style: 'modern', customTags: [{ label: 'Nhật Bình', normalizedLabel: 'nhat binh' }] }),
      baseProduct({ _id: 'prod-2', style: 'TRADITIONAL' }),
    ];

    const resolved = resolveDisplayCategories(apiCategories, products);
    expect(resolved).toEqual([
      { id: 'cat-1', name: 'Áo dài Truyền thống', slug: 'ao-dai-truyen-thong' },
      { id: 'cat-2', name: 'Cổ phục Nhật Bình', slug: 'co-phuc-nhat-binh' },
    ]);
  });

  it('falls back to populated product.categoryId when API categories are empty and never leaks raw style', () => {
    const products = [
      baseProduct({
        style: 'traditional',
        categoryId: { _id: 'cat-10', name: 'Áo dài Cách tân', slug: 'ao-dai-cach-tan' },
      }),
      baseProduct({
        _id: 'prod-2',
        style: 'TRADITIONAL',
        categoryId: { _id: 'cat-10', name: 'Áo dài Cách tân', slug: 'ao-dai-cach-tan' },
      }),
      baseProduct({
        _id: 'prod-3',
        style: 'modern',
        categoryId: null,
      }),
    ];

    const resolved = resolveDisplayCategories([], products);
    expect(resolved).toEqual([
      { id: 'cat-10', name: 'Áo dài Cách tân', slug: 'ao-dai-cach-tan' },
    ]);
  });

  it('extracts category id/name and formats product primary badge without exposing raw English codes', () => {
    const apiCategories: ProductCategory[] = [
      { id: 'cat-2', name: 'Áo dài Ngũ Thân', slug: 'ao-dai-ngu-than' },
    ];

    const populatedProd = baseProduct({
      style: 'modern',
      categoryId: { _id: 'cat-1', name: 'Áo dài Cách tân', slug: 'ao-dai-cach-tan' },
    });
    expect(getProductCategoryId(populatedProd)).toBe('cat-1');
    expect(getProductCategoryName(populatedProd)).toBe('Áo dài Cách tân');
    expect(getProductPrimaryBadge(populatedProd)).toBe('Áo dài Cách tân');

    const unpopulatedProd = baseProduct({ style: 'TRADITIONAL', categoryId: 'cat-2' });
    expect(getProductCategoryName(unpopulatedProd, apiCategories)).toBe('Áo dài Ngũ Thân');
    expect(getProductPrimaryBadge(unpopulatedProd, { categories: apiCategories })).toBe(
      'Áo dài Ngũ Thân',
    );

    const styleOnlyProd = baseProduct({ style: 'TRADITIONAL', categoryId: null });
    expect(getProductPrimaryBadge(styleOnlyProd)).toBe('Truyền thống');

    const campaignProd = baseProduct({ style: 'modern' });
    expect(getProductPrimaryBadge(campaignProd, { campaignLabel: 'Giảm 20%' })).toBe('Giảm 20%');
  });

  it('picks meaningful icons for category slugs/names', () => {
    expect(getCategoryIconName('ao-dai-nam')).toBe('man-outline');
    expect(getCategoryIconName('Áo dài đôi')).toBe('people-outline');
    expect(getCategoryIconName('Cổ phục Nhật Bình')).toBe('ribbon-outline');
    expect(getCategoryIconName('Áo dài cưới')).toBe('heart-outline');
  });
});

describe('resolveProductGalleryImages', () => {
  const sampleProduct = {
    images: ['/img/default-1.jpg', '/img/red-1.jpg', '/img/default-2.jpg'],
    colorImages: [
      { color: 'Đỏ', images: ['/img/red-1.jpg', '/img/red-2.jpg'] },
      { color: 'Xanh ngọc', images: ['/img/teal-1.jpg'] },
      { color: 'Trắng', images: [] },
    ],
  };

  it('puts color-matched photos first and deduplicates against product.images', () => {
    expect(resolveProductGalleryImages(sampleProduct, 'Đỏ')).toEqual([
      '/img/red-1.jpg',
      '/img/red-2.jpg',
      '/img/default-1.jpg',
      '/img/default-2.jpg',
    ]);
  });

  it('matches color names case-insensitively and trims whitespace', () => {
    expect(resolveProductGalleryImages(sampleProduct, '  xanh ngọc  ')).toEqual([
      '/img/teal-1.jpg',
      '/img/default-1.jpg',
      '/img/red-1.jpg',
      '/img/default-2.jpg',
    ]);
  });

  it('falls back to product.images when color has no entry, is empty, or product is missing', () => {
    expect(resolveProductGalleryImages(sampleProduct, 'Vàng')).toEqual(sampleProduct.images);
    expect(resolveProductGalleryImages(sampleProduct, 'Trắng')).toEqual(sampleProduct.images);
    expect(resolveProductGalleryImages(sampleProduct, null)).toEqual(sampleProduct.images);
    expect(resolveProductGalleryImages(undefined, 'Đỏ')).toEqual([]);
  });
});
