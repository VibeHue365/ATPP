import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../../config/routes';
import { SectionHeader } from '../../../components/common/SectionHeader';
import { categoryService } from '../../categories/services/categoryService';
import type { Category } from '../../categories/types';
import { photographersApi } from '../../photographers/api/photographers.api';
import type { PhotographerPackageCategory } from '../../photographers/types/photographer.types';
import { httpClient } from '../../../services/httpClient';
import { getMediaUrl } from '../../../shared/media/mediaUrl';

interface DynamicServiceCard {
  key: string;
  title: string;
  subtitle: string;
  image: string;
  to: string;
  countLabel?: string;
}

interface ProductsFacetsSummary {
  categoryCounts?: Array<{ categoryId: string; count: number }>;
}

interface PublicComboSummary {
  _id?: string;
  productId?: unknown;
  photographyPackageId?: unknown;
}

const SLUG_VISUAL_FALLBACKS: Record<string, { image: string; subtitle: string }> = {
  'ao-dai-truyen-thong': {
    image: '/tuyet_mai.webp',
    subtitle: 'Nét duyên Cố đô',
  },
  'ao-dai-cach-tan': {
    image: '/hong_lien_hoa.webp',
    subtitle: 'Thanh lịch, trẻ trung',
  },
  'ao-dai-cuoi': {
    image: '/phuong_hoang.webp',
    subtitle: 'Trang trọng ngày hỷ',
  },
  'ao-dai-ky-yeu': {
    image: '/cuc_hoa_mi.webp',
    subtitle: 'Lưu giữ thanh xuân',
  },
  'ao-dai-bieu-dien': {
    image: '/nang_thuy_tien.webp',
    subtitle: 'Nổi bật trên sân khấu',
  },
  'goi-chup-anh': {
    image: '/images/campaign-chup-theo-concept.webp',
    subtitle: 'Đại Nội · Lăng tẩm',
  },
  'chup-anh-ao-dai': {
    image: '/images/campaign-chup-theo-concept.webp',
    subtitle: 'Ngoại cảnh Di sản Huế',
  },
  'chup-anh-du-lich': {
    image: '/images/location-hue-v2.webp',
    subtitle: 'Kinh thành · Sông Hương',
  },
  'chup-anh-cuoi': {
    image: '/images/hero-silk-stone-v2.webp',
    subtitle: 'Khoảnh khắc trọn đời',
  },
  'chup-anh-ky-yeu': {
    image: '/images/campaign-ao-dai-theo-dip.webp',
    subtitle: 'Lưu giữ thanh xuân',
  },
  'chup-anh-su-kien': {
    image: '/images/hero-gam-moi-v2.webp',
    subtitle: 'Sự kiện & Lễ hội',
  },
  combo: {
    image: '/images/hero-hue-heritage-v2.webp',
    subtitle: 'Áo dài & Nhiếp ảnh',
  },
};

const isGenericPhotoCategory = (category: Pick<PhotographerPackageCategory, 'slug' | 'name'>): boolean => {
  const slug = (category.slug || '').trim().toLowerCase();
  const name = (category.name || '').trim().toLowerCase();
  return slug === 'goi-chup-anh' || name === 'gói chụp ảnh';
};

const resolveGridClassName = (cardCount: number): string => {
  if (cardCount <= 4) {
    return 'grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-4 lume-reveal-grid';
  }
  if (cardCount === 5) {
    return 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 lume-reveal-grid';
  }
  if (cardCount === 6) {
    return 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 lume-reveal-grid';
  }
  if (cardCount === 7) {
    return 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-4 lume-reveal-grid';
  }
  return 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 lume-reveal-grid';
};

const FALLBACK_ENTRY_CARDS: DynamicServiceCard[] = [
  {
    key: 'fallback-rentals',
    title: 'Thuê áo dài',
    subtitle: 'Đa dạng kiểu dáng & size',
    image: '/tuyet_mai.webp',
    to: ROUTES.RENTALS,
  },
  {
    key: 'fallback-photographers',
    title: 'Gói chụp ảnh',
    subtitle: 'Đại Nội · Lăng tẩm',
    image: '/images/campaign-chup-theo-concept.webp',
    to: ROUTES.PHOTOGRAPHERS,
  },
  {
    key: 'fallback-combos',
    title: 'Combo trọn gói',
    subtitle: 'Áo dài & Nhiếp ảnh',
    image: '/images/hero-hue-heritage-v2.webp',
    to: ROUTES.COMBOS,
  },
];

export const ServiceCategorySection: React.FC = () => {
  const [categories, setCategories] = useState<Category[]>([]);
  const [productCounts, setProductCounts] = useState<Array<{ categoryId: string; count: number }>>([]);
  const [packageCategories, setPackageCategories] = useState<PhotographerPackageCategory[]>([]);
  const [comboCount, setComboCount] = useState<number>(0);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;

    const loadSectionData = async () => {
      try {
        setIsLoading(true);
        const [catsRes, facetsRes, pkgCatsRes, combosRes] = await Promise.allSettled([
          categoryService.getPublic({ status: 'ACTIVE', limit: 100 }),
          httpClient.get<ProductsFacetsSummary>('/products/facets'),
          photographersApi.getPackageCategories(),
          httpClient.get<PublicComboSummary[]>('/combo-promotions/public'),
        ]);

        if (!active) return;

        setCategories(
          catsRes.status === 'fulfilled' && Array.isArray(catsRes.value)
            ? catsRes.value
            : [],
        );
        setProductCounts(
          facetsRes.status === 'fulfilled' && Array.isArray(facetsRes.value?.categoryCounts)
            ? facetsRes.value.categoryCounts
            : [],
        );
        setPackageCategories(
          pkgCatsRes.status === 'fulfilled' && Array.isArray(pkgCatsRes.value?.data)
            ? pkgCatsRes.value.data
            : [],
        );
        if (combosRes.status === 'fulfilled' && Array.isArray(combosRes.value)) {
          const validCombos = combosRes.value.filter(
            (c) => Boolean(c && c.productId && c.photographyPackageId),
          );
          setComboCount(validCombos.length);
        } else {
          setComboCount(0);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadSectionData();
    return () => {
      active = false;
    };
  }, []);

  const cards = useMemo(() => {
    const builtCards: DynamicServiceCard[] = [];

    // 1. Live Ao Dai categories that actually have active products
    const productCountById = new Map<string, number>();
    for (const entry of productCounts) {
      if (entry?.categoryId) {
        productCountById.set(entry.categoryId, entry.count || 0);
      }
    }

    const activeAoDaiCategories = categories
      .filter(
        (cat) =>
          cat.type === 'AODAI_CATEGORY' && (productCountById.get(cat.id) ?? 0) > 0,
      )
      .sort((a, b) => {
        const orderDiff = (a.displayOrder ?? 999) - (b.displayOrder ?? 999);
        if (orderDiff !== 0) return orderDiff;
        return (productCountById.get(b.id) ?? 0) - (productCountById.get(a.id) ?? 0);
      });

    for (const cat of activeAoDaiCategories) {
      const slug = (cat.slug || '').toLowerCase();
      const visual = SLUG_VISUAL_FALLBACKS[slug];
      const count = productCountById.get(cat.id) ?? 0;
      const resolvedImage =
        getMediaUrl(cat.coverImageUrl) ||
        getMediaUrl(cat.iconUrl) ||
        visual?.image ||
        '/tuyet_mai.webp';

      builtCards.push({
        key: `cat-${cat.id}`,
        title: cat.name,
        subtitle: cat.description?.trim() || visual?.subtitle || 'Thuê áo dài tại Huế',
        image: resolvedImage,
        to: `${ROUTES.RENTALS}?categoryId=${encodeURIComponent(cat.id)}`,
        countLabel: `${count} mẫu`,
      });
    }

    // 2. Live Photography package categories that actually have packages
    const nonEmptyPhotoCats = packageCategories.filter((cat) => cat.packageCount > 0);
    const specificPhotoCats = nonEmptyPhotoCats.filter((cat) => !isGenericPhotoCategory(cat));
    const genericPhotoCats = nonEmptyPhotoCats.filter((cat) => isGenericPhotoCategory(cat));

    if (specificPhotoCats.length > 0) {
      for (const cat of specificPhotoCats) {
        const slug = (cat.slug || '').toLowerCase();
        const visual = SLUG_VISUAL_FALLBACKS[slug] || SLUG_VISUAL_FALLBACKS['goi-chup-anh'];
        const resolvedImage =
          getMediaUrl(cat.coverImageUrl) ||
          getMediaUrl(cat.iconUrl) ||
          visual.image;

        builtCards.push({
          key: `photo-${cat.id}`,
          title: cat.name,
          subtitle: cat.description?.trim() || visual.subtitle,
          image: resolvedImage,
          to: `${ROUTES.PHOTOGRAPHERS}?packageCategoryId=${encodeURIComponent(cat.id)}`,
          countLabel: `${cat.packageCount} gói`,
        });
      }
    } else if (genericPhotoCats.length > 0) {
      const rootCat = genericPhotoCats[0];
      const totalPackages = nonEmptyPhotoCats.reduce((sum, c) => sum + c.packageCount, 0);
      const visual = SLUG_VISUAL_FALLBACKS['goi-chup-anh'];
      const resolvedImage =
        getMediaUrl(rootCat.coverImageUrl) ||
        getMediaUrl(rootCat.iconUrl) ||
        visual.image;

      builtCards.push({
        key: `photo-${rootCat.id}`,
        title: rootCat.name,
        subtitle: rootCat.description?.trim() || visual.subtitle,
        image: resolvedImage,
        to: ROUTES.PHOTOGRAPHERS,
        countLabel: `${totalPackages} gói`,
      });
    }

    // 3. Combo deals card when active combos exist
    if (comboCount > 0) {
      builtCards.push({
        key: 'combo',
        title: 'Combo trọn gói',
        subtitle: SLUG_VISUAL_FALLBACKS.combo.subtitle,
        image: SLUG_VISUAL_FALLBACKS.combo.image,
        to: ROUTES.COMBOS,
        countLabel: `${comboCount} combo`,
      });
    }

    return builtCards.length > 0 ? builtCards : FALLBACK_ENTRY_CARDS;
  }, [categories, productCounts, packageCategories, comboCount]);

  return (
    <section className="w-full">
      <SectionHeader
        eyebrow="KHÁM PHÁ TRẢI NGHIỆM"
        title="Dịch vụ dành cho bạn"
        description="Hiển thị trực tiếp các danh mục áo dài, gói chụp và combo đang có dịch vụ sẵn sàng phục vụ."
        action={
          <Link
            to={ROUTES.RENTALS}
            className="text-xs font-semibold inline-flex items-center gap-1.5 hover:underline text-decoration-none"
            style={{ color: 'var(--landing-primary, #8E1B2E)' }}
          >
            <span>Xem tất cả</span>
            <ArrowRight size={14} />
          </Link>
        }
      />

      {isLoading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4" aria-label="Đang tải danh mục dịch vụ">
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="lume-service-skeleton aspect-[3/4] rounded-xl" aria-hidden="true" />
          ))}
        </div>
      ) : (
        <div className={resolveGridClassName(cards.length)}>
          {cards.map((card) => (
            <Link
              key={card.key}
              to={card.to}
              className="group flex flex-col text-decoration-none rounded-xl overflow-hidden bg-white border border-[#EAE2D8] transition-all duration-300 hover:-translate-y-1 hover:border-[#D6C3B8] hover:shadow-[0_10px_28px_-8px_rgba(44,24,20,0.14)]"
            >
              <div className="relative aspect-[3/4] w-full overflow-hidden bg-[#F5F0EA]">
                <img
                  src={card.image}
                  alt={card.title}
                  loading="lazy"
                  className="h-full w-full object-cover object-top transition-transform duration-700 ease-out group-hover:scale-105"
                />
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/45 via-black/15 to-transparent" />
                {card.countLabel && (
                  <span className="pointer-events-none absolute left-2.5 bottom-2.5 inline-flex items-center rounded-full bg-black/55 backdrop-blur-[2px] px-2.5 py-0.5 text-[10.5px] font-semibold text-white">
                    {card.countLabel}
                  </span>
                )}
              </div>

              <div className="px-3.5 py-3 flex flex-col gap-0.5 bg-white">
                <span className="text-[13.5px] font-bold leading-snug text-[#231F20] group-hover:text-[#8E1B2E] transition-colors truncate">
                  {card.title}
                </span>
                <span className="text-[11.5px] text-[#7D716C] truncate">
                  {card.subtitle}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
};
