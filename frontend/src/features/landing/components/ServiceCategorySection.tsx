import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ROUTES } from '../../../config/routes';
import { SectionHeader } from '../../../components/common/SectionHeader';
import { categoryService } from '../../categories/services/categoryService';
import type { Category } from '../../categories/types';
import { getMediaUrl } from '../../../shared/media/mediaUrl';

interface CuratedServiceItem {
  key: string;
  title: string;
  subtitle: string;
  fallbackImage: string;
  fallbackRoute: string;
  matchSlugs: string[];
  routeBuilder?: (category: Category) => string;
}

const CURATED_SERVICES: CuratedServiceItem[] = [
  {
    key: 'traditional',
    title: 'Áo dài truyền thống',
    subtitle: 'Nét duyên Cố đô',
    fallbackImage: '/tuyet_mai.webp',
    fallbackRoute: ROUTES.RENTALS,
    matchSlugs: ['ao-dai-truyen-thong'],
    routeBuilder: (cat) => `${ROUTES.RENTALS}?categoryId=${encodeURIComponent(cat.id)}`,
  },
  {
    key: 'modern',
    title: 'Áo dài cách tân',
    subtitle: 'Thanh lịch, trẻ trung',
    fallbackImage: '/hong_lien_hoa.webp',
    fallbackRoute: ROUTES.RENTALS,
    matchSlugs: ['ao-dai-cach-tan'],
    routeBuilder: (cat) => `${ROUTES.RENTALS}?categoryId=${encodeURIComponent(cat.id)}`,
  },
  {
    key: 'royal',
    title: 'Cổ phục & Nhật Bình',
    subtitle: 'Di sản triều Nguyễn',
    fallbackImage: '/phuong_hoang.webp',
    fallbackRoute: ROUTES.RENTALS,
    matchSlugs: ['ao-dai-cuoi', 'ao-dai-bieu-dien', 'concept-co-phuc'],
    routeBuilder: (cat) =>
      cat.type === 'AODAI_CATEGORY'
        ? `${ROUTES.RENTALS}?categoryId=${encodeURIComponent(cat.id)}`
        : `${ROUTES.PHOTOGRAPHERS}?conceptCategoryIds=${encodeURIComponent(cat.id)}`,
  },
  {
    key: 'graduation',
    title: 'Áo dài kỷ yếu',
    subtitle: 'Lưu giữ thanh xuân',
    fallbackImage: '/cuc_hoa_mi.webp',
    fallbackRoute: ROUTES.RENTALS,
    matchSlugs: ['ao-dai-ky-yeu', 'chup-anh-ky-yeu'],
    routeBuilder: (cat) =>
      cat.type === 'AODAI_CATEGORY'
        ? `${ROUTES.RENTALS}?categoryId=${encodeURIComponent(cat.id)}`
        : `${ROUTES.PHOTOGRAPHERS}?packageCategoryId=${encodeURIComponent(cat.id)}`,
  },
  {
    key: 'photography',
    title: 'Chụp ảnh ngoại cảnh',
    subtitle: 'Đại Nội · Lăng tẩm',
    fallbackImage: '/images/campaign-chup-theo-concept.webp',
    fallbackRoute: ROUTES.PHOTOGRAPHERS,
    matchSlugs: ['chup-anh-ao-dai', 'chup-anh-du-lich', 'concept-ngoai-canh'],
    routeBuilder: (cat) =>
      cat.type === 'PHOTOGRAPHY_CATEGORY'
        ? `${ROUTES.PHOTOGRAPHERS}?packageCategoryId=${encodeURIComponent(cat.id)}`
        : `${ROUTES.PHOTOGRAPHERS}?conceptCategoryIds=${encodeURIComponent(cat.id)}`,
  },
  {
    key: 'combo',
    title: 'Combo trọn gói',
    subtitle: 'Áo dài & Nhiếp ảnh',
    fallbackImage: '/images/hero-hue-heritage-v2.webp',
    fallbackRoute: ROUTES.COMBOS,
    matchSlugs: [],
  },
];

export const ServiceCategorySection: React.FC = () => {
  const [categories, setCategories] = useState<Category[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;

    const loadCategories = async () => {
      try {
        setIsLoading(true);
        const responses = await categoryService.getPublic({ status: 'ACTIVE', limit: 100 });
        if (active) {
          setCategories(Array.isArray(responses) ? responses : []);
        }
      } catch {
        if (active) {
          setCategories([]);
        }
      } finally {
        if (active) setIsLoading(false);
      }
    };

    void loadCategories();
    return () => {
      active = false;
    };
  }, []);

  const cards = useMemo(() => {
    const bySlug = new Map<string, Category>();
    categories.forEach((cat) => {
      if (cat.slug) bySlug.set(cat.slug.toLowerCase(), cat);
    });

    return CURATED_SERVICES.map((item) => {
      const matched = item.matchSlugs
        .map((slug) => bySlug.get(slug))
        .find((cat): cat is Category => Boolean(cat));
      const uploadedImage = matched?.coverImageUrl ? getMediaUrl(matched.coverImageUrl) : '';
      return {
        key: item.key,
        title: item.title,
        subtitle: item.subtitle,
        image: uploadedImage || item.fallbackImage,
        to: matched && item.routeBuilder ? item.routeBuilder(matched) : item.fallbackRoute,
      };
    });
  }, [categories]);

  return (
    <section className="w-full">
      <SectionHeader
        eyebrow="KHÁM PHÁ TRẢI NGHIỆM"
        title="Dịch vụ dành cho bạn"
        description="Tuyển chọn các dòng áo dài, cổ phục và gói chụp ngoại cảnh đặc trưng tại Huế."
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
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 lume-reveal-grid">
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
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/35 via-black/10 to-transparent" />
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
