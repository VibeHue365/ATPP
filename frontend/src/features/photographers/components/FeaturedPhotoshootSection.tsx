import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { ROUTES } from '../../../config/routes';
import { SectionHeader } from '../../../components/common/SectionHeader';
import { photographersApi } from '../../photographers/api/photographers.api';
import { getMediaUrl } from '../../../shared/media/mediaUrl';
import type { PhotoshootPackageItem } from '../types/photographer.types';
import { PhotoshootPackageCard } from './PhotoshootPackageCard';
import { PhotoshootCardSkeleton } from './PhotoshootCardSkeleton';

export const FeaturedPhotoshootSection: React.FC = () => {
  const [items, setItems] = useState<PhotoshootPackageItem[]>([]);
  const [totalPackageCount, setTotalPackageCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    let active = true;
    const fetchLivePackages = async () => {
      try {
        setLoading(true);
        const [photographersRes, pkgCatsRes] = await Promise.allSettled([
          photographersApi.getAll({ limit: 12 }),
          photographersApi.getPackageCategories(),
        ]);
        if (!active) return;

        const providers =
          photographersRes.status === 'fulfilled' && Array.isArray(photographersRes.value?.data)
            ? photographersRes.value.data
            : [];

        const packageLists: Array<{ provider: any; pkgs: any[] }> = providers.map((p: any) => {
          const rawPackages = Array.isArray(p.packages) && p.packages.length > 0
            ? p.packages
            : p.defaultPackage
            ? [p.defaultPackage]
            : [{}];
          return { provider: p, pkgs: rawPackages };
        });

        const roundRobinCards: PhotoshootPackageItem[] = [];
        const seenIds = new Set<string>();
        const maxPerProvider = Math.max(0, ...packageLists.map((entry) => entry.pkgs.length));

        for (let round = 0; round < maxPerProvider && roundRobinCards.length < 8; round++) {
          for (let pIdx = 0; pIdx < packageLists.length && roundRobinCards.length < 8; pIdx++) {
            const { provider: p, pkgs } = packageLists[pIdx];
            const pkg = pkgs[round];
            if (!pkg) continue;

            const cardId = String(pkg?._id || p._id || p.id || `featured-photoshoot-${pIdx}-${round}`);
            if (seenIds.has(cardId)) continue;
            seenIds.add(cardId);

            const rawRating = p.rating;
            const parsedRating =
              typeof rawRating === 'number'
                ? rawRating
                : typeof rawRating === 'object' && rawRating !== null
                ? rawRating.averageRating ?? 0
                : 0;

            const parsedReviews =
              typeof p.reviewCount === 'number'
                ? p.reviewCount
                : typeof rawRating === 'object' && rawRating !== null
                ? rawRating.totalReviews ?? 0
                : 0;

            const pkgImg =
              getMediaUrl(pkg?.images?.[0]) ||
              getMediaUrl(p.coverImage) ||
              getMediaUrl(p.media?.coverUrl) ||
              '';

            roundRobinCards.push({
              id: cardId,
              name: pkg?.name || p.name || 'Gói chụp ảnh',
              photographerName: p.businessName || p.providerName || 'Nhiếp ảnh gia',
              price: pkg?.price ?? p.price ?? 0,
              rating: parsedRating,
              reviewCount: parsedReviews,
              durationMinutes: pkg?.includedDurationMinutes ?? p.durationMinutes ?? 60,
              image: pkgImg,
              badge: p.badge,
              category: pkg?.categoryName || p.categoryName || 'Chụp ảnh',
            });
          }
        }

        setItems(roundRobinCards);

        if (pkgCatsRes.status === 'fulfilled' && Array.isArray(pkgCatsRes.value?.data)) {
          const sumFromCats = pkgCatsRes.value.data.reduce(
            (sum, cat) => sum + (cat.packageCount || 0),
            0,
          );
          setTotalPackageCount(sumFromCats);
        } else {
          const sumFromProviders = providers.reduce(
            (sum: number, p: any) => sum + (Array.isArray(p.packages) ? p.packages.length : 1),
            0,
          );
          setTotalPackageCount(sumFromProviders);
        }
      } catch (err) {
        console.error('Lỗi khi tải gói chụp ảnh nổi bật:', err);
      } finally {
        if (active) setLoading(false);
      }
    };

    fetchLivePackages();
    return () => {
      active = false;
    };
  }, []);

  return (
    <section id="photographers" className="w-full">
      {/* Section Header */}
      <SectionHeader
        eyebrow="GÓI CHỤP ẢNH"
        title="Gói chụp ảnh nổi bật"
        action={
          <Link
            to={ROUTES.PHOTOGRAPHERS}
            className="text-xs font-bold inline-flex items-center gap-1 hover:underline text-decoration-none"
            style={{ color: 'var(--landing-primary)' }}
          >
            <span>
              {totalPackageCount > items.length ? `Xem tất cả (${totalPackageCount} gói)` : 'Xem tất cả'}
            </span>
            <ArrowRight size={14} />
          </Link>
        }
      />

      {/* Product Grid */}
      {loading && items.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6">
          {Array.from({ length: 4 }).map((_, idx) => (
            <PhotoshootCardSkeleton key={`photo-skel-${idx}`} />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-6 lume-reveal-grid">
          {items.map((item, index) => (
            <PhotoshootPackageCard key={item.id || `card-${index}`} item={item} />
          ))}
        </div>
      )}
    </section>
  );
};
