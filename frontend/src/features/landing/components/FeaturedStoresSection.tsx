import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Heart,
  MapPin,
  Star,
} from 'lucide-react';
import { ROUTES } from '../../../config/routes';
import { httpClient } from '../../../services/httpClient';
import { getMediaUrl, getMediaUrls } from '../../../shared/media/mediaUrl';
import { useAuth } from '../../auth/hooks/useAuth';
import { useToast } from '../../../components/feedback/Toast';
import { ConfirmModal } from '../../../utils/confirmModal';

interface FeaturedStore {
  _id: string;
  businessName: string;
  capabilities: string[];
  address?: {
    addressLine?: string;
    ward?: string;
    district?: string;
    city?: string | null;
  };
  media?: {
    logoUrl?: string | null;
    coverUrl?: string | null;
    images?: string[];
  };
  rating?: {
    averageRating?: number;
    totalReviews?: number;
  };
  productCount?: number;
  packageCount?: number;
  hasPublicPhotography?: boolean;
}

const formatAddress = (address?: FeaturedStore['address']): string => {
  if (!address) return 'Huế';
  const street = address.addressLine
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean)[0];
  const city = address.city
    ?.replace(/^(Thành phố|Tỉnh)\s+/i, '')
    .replace(/^Thừa Thiên\s+/i, '')
    .trim();
  return [street, city].filter(Boolean).join(', ') || 'Huế';
};

const getInitials = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'TG';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
};

const StoreAvatar: React.FC<{ store: FeaturedStore }> = ({ store }) => {
  const [hasError, setHasError] = useState(false);
  const avatarUrl = getMediaUrl(store.media?.logoUrl);

  if (avatarUrl && !hasError) {
    return (
      <img
        src={avatarUrl}
        alt={store.businessName}
        className="h-full w-full object-cover object-center"
        onError={() => setHasError(true)}
      />
    );
  }

  return (
    <div className="flex h-full w-full items-center justify-center bg-[#F6EFE8]">
      <span
        className="text-[14px] font-semibold tracking-wide text-[#7A1E2E]"
        style={{ fontFamily: 'var(--font-display)' }}
      >
        {getInitials(store.businessName)}
      </span>
    </div>
  );
};

export const FeaturedStoresSection: React.FC = () => {
  const navigate = useNavigate();
  const { isAuthenticated, user, toggleFavorite: apiToggleFavorite } = useAuth();
  const toast = useToast();

  const [stores, setStores] = useState<FeaturedStore[]>([]);
  const [totalStores, setTotalStores] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [pendingFavoriteId, setPendingFavoriteId] = useState<string | null>(null);
  const [imageIndices, setImageIndices] = useState<Record<string, number>>({});
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  const favoriteProviderIds = useMemo(() => {
    const ids = new Set<string>();
    const favorites = user?.favorites;
    if (!Array.isArray(favorites)) return ids;
    for (const fav of favorites) {
      if (fav?.targetType === 'PROVIDER' || fav?.targetType === 'Provider') {
        if (fav?.targetId) ids.add(String(fav.targetId));
      }
    }
    return ids;
  }, [user]);

  useEffect(() => {
    let isMounted = true;

    const fetchStores = async () => {
      try {
        const data = await httpClient.get<FeaturedStore[]>('/products/stores');
        if (!isMounted || !Array.isArray(data)) return;

        setTotalStores(data.length);

        const sorted = [...data]
          .sort((a, b) => {
            const score = (s: FeaturedStore) =>
              (s.productCount ?? 0) * 10 +
              (s.packageCount ?? 0) * 8 +
              (s.rating?.totalReviews ?? 0) * 2 +
              (s.rating?.averageRating ?? 0) * 5;
            return score(b) - score(a);
          })
          .slice(0, 3);

        setStores(sorted);
      } catch (error) {
        console.error('Lỗi khi tải danh sách đối tác nổi bật:', error);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchStores();
    return () => {
      isMounted = false;
    };
  }, []);

  const handleImageChange = (
    event: React.MouseEvent<HTMLButtonElement>,
    storeId: string,
    total: number,
    direction: 1 | -1,
  ) => {
    event.stopPropagation();
    if (total < 2) return;
    setImageIndices((prev) => ({
      ...prev,
      [storeId]: ((prev[storeId] ?? 0) + direction + total) % total,
    }));
  };

  const handleToggleFavorite = async (
    event: React.MouseEvent<HTMLButtonElement>,
    storeId: string,
  ) => {
    event.stopPropagation();
    if (pendingFavoriteId === storeId) return;

    if (!isAuthenticated) {
      const result = await ConfirmModal.requireAuth(
        'Yêu cầu đăng nhập',
        'Vui lòng đăng nhập để lưu cửa hàng yêu thích vào hồ sơ của bạn.',
        { confirmButtonText: 'Đăng nhập ngay' },
      );
      if (result.isConfirmed) {
        navigate('/auth/login');
      }
      return;
    }

    try {
      setPendingFavoriteId(storeId);
      const wasFavorite = favoriteProviderIds.has(storeId);
      await apiToggleFavorite('PROVIDER', storeId);
      toast.success(
        wasFavorite ? 'Đã bỏ khỏi danh sách yêu thích.' : 'Đã lưu vào danh sách yêu thích.',
      );
    } catch {
      toast.error('Không thể cập nhật danh sách yêu thích. Vui lòng thử lại.');
    } finally {
      setPendingFavoriteId(null);
    }
  };

  if (!loading && stores.length === 0) return null;

  return (
    <section id="featured-stores" className="w-full py-6 md:py-10">
      {/* Editorial Section Header */}
      <div className="mb-7 flex flex-col justify-between gap-4 md:flex-row md:items-end">
        <div>
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-[#8E1B2E]">
            Đối tác tiêu biểu
          </p>
          <h2
            className="text-[28px] font-semibold leading-[1.18] tracking-[-0.015em] text-[#292324] sm:text-[34px]"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Showroom &amp; Studio tuyển chọn tại Huế
          </h2>
          <p className="mt-2 max-w-2xl text-[14px] leading-relaxed text-[#6E6264]">
            Các nhà may áo dài, tiệm cổ phục và studio nhiếp ảnh được TàGo trực tiếp xác minh chất lượng.
          </p>
        </div>

        <Link
          to={ROUTES.STORES}
          className="group inline-flex shrink-0 items-center gap-1.5 self-start text-[13.5px] font-semibold text-[#8E1B2E] transition-colors hover:text-[#6B1322] md:self-auto"
        >
          <span>
            {totalStores > 3 ? `Xem tất cả ${totalStores} đối tác` : 'Xem tất cả đối tác'}
          </span>
          <ArrowRight
            size={15}
            strokeWidth={2}
            className="transition-transform duration-200 group-hover:translate-x-0.5"
            aria-hidden="true"
          />
        </Link>
      </div>

      {/* 3-Column Editorial Cards Grid */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        {loading
          ? Array.from({ length: 3 }, (_, index) => (
              <div
                key={index}
                className="animate-pulse overflow-hidden rounded-2xl border border-[#EAE2D8] bg-white p-4"
              >
                <div className="aspect-[16/10] rounded-xl bg-[#EFEAE2]" />
                <div className="mt-4 space-y-3">
                  <div className="h-5 w-2/3 rounded bg-[#EFEAE2]" />
                  <div className="h-4 w-1/2 rounded bg-[#EFEAE2]" />
                  <div className="h-10 w-full rounded-xl bg-[#EFEAE2]" />
                </div>
              </div>
            ))
          : stores.map((store) => {
              const capabilities = store.capabilities ?? [];
              const hasRental = capabilities.some((cap) =>
                ['AODAI_RENTAL', 'COSTUME_RENTAL', 'RENTAL'].includes(cap),
              );
              const hasPhoto = capabilities.includes('PHOTOGRAPHY');
              const isBundle = hasRental && hasPhoto;
              const photoPageReady = store.hasPublicPhotography !== false;

              const targetUrl = hasRental
                ? `/stores/${store._id}`
                : photoPageReady
                  ? `/photographers/${store._id}`
                  : `/stores/${store._id}`;

              const buttonLabel = isBundle
                ? 'Xem cửa hàng & dịch vụ'
                : hasRental
                  ? 'Xem gian hàng áo dài'
                  : 'Xem hồ sơ nhiếp ảnh';

              const allImages = getMediaUrls([store.media?.coverUrl, ...(store.media?.images ?? [])]);
              const workingImages = allImages.filter((url) => !failedUrls[url]);

              const activeIndex = workingImages.length
                ? (imageIndices[store._id] ?? 0) % workingImages.length
                : 0;
              const activeImage = workingImages[activeIndex] || '';
              const isFavorite = favoriteProviderIds.has(store._id);

              const hasRealRating =
                Boolean(store.rating?.totalReviews && store.rating.totalReviews > 0) &&
                Boolean(store.rating?.averageRating && store.rating.averageRating > 0);

              const roleLabel = isBundle
                ? 'Áo dài & Chụp ảnh'
                : hasRental
                  ? 'Showroom áo dài'
                  : 'Studio nhiếp ảnh';

              const metaParts: string[] = [roleLabel];
              if ((store.productCount ?? 0) > 0) {
                metaParts.push(`${store.productCount} mẫu áo`);
              }
              if ((store.packageCount ?? 0) > 0) {
                metaParts.push(`${store.packageCount} gói chụp`);
              }

              return (
                <article
                  key={store._id}
                  onClick={() => navigate(targetUrl)}
                  className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-[#EAE2D8] bg-white p-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-[#D6C8B8] hover:shadow-[0_14px_32px_-12px_rgba(41,35,36,0.12)]"
                >
                  <div>
                    {/* Clean Photography Frame — No Cluttered Multi-Color Overlays */}
                    <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl bg-[#F2ECE4]">
                      {activeImage ? (
                        <img
                          src={activeImage}
                          alt={store.businessName}
                          loading="lazy"
                          className="h-full w-full object-cover object-center transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                          onError={() =>
                            setFailedUrls((prev) => ({ ...prev, [activeImage]: true }))
                          }
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#F7F2EB] to-[#ECE2D6] px-4 text-center">
                          <span
                            className="text-[28px] font-semibold text-[#8E1B2E]/50"
                            style={{ fontFamily: 'var(--font-display)' }}
                          >
                            {getInitials(store.businessName)}
                          </span>
                          <span className="mt-1 text-[11px] font-medium uppercase tracking-[0.14em] text-[#8E7D70]">
                            {roleLabel}
                          </span>
                        </div>
                      )}

                      {/* Subtle bottom vignette only when carousel counter is present */}
                      {workingImages.length > 1 && (
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/35 to-transparent" />
                      )}

                      {/* Single Minimal Favorite Action on Top Right */}
                      <button
                        type="button"
                        onClick={(e) => handleToggleFavorite(e, store._id)}
                        disabled={pendingFavoriteId === store._id}
                        className={`absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-sm transition-all ${
                          isFavorite
                            ? 'border-[#8E1B2E]/25 bg-white text-[#8E1B2E] shadow-xs'
                            : 'border-white/50 bg-white/85 text-[#5C5153] hover:bg-white hover:text-[#8E1B2E]'
                        }`}
                        aria-label={isFavorite ? 'Bỏ yêu thích' : 'Lưu yêu thích'}
                      >
                        <Heart
                          size={16}
                          strokeWidth={2}
                          className={isFavorite ? 'fill-current' : ''}
                          aria-hidden="true"
                        />
                      </button>

                      {/* Quiet Carousel Controls */}
                      {workingImages.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={(e) => handleImageChange(e, store._id, workingImages.length, -1)}
                            className="absolute left-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur-xs transition-opacity duration-200 hover:bg-black/65 group-hover:opacity-100"
                            aria-label="Ảnh trước"
                          >
                            <ChevronLeft size={15} strokeWidth={2.2} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleImageChange(e, store._id, workingImages.length, 1)}
                            className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/45 text-white opacity-0 backdrop-blur-xs transition-opacity duration-200 hover:bg-black/65 group-hover:opacity-100"
                            aria-label="Ảnh tiếp theo"
                          >
                            <ChevronRight size={15} strokeWidth={2.2} />
                          </button>
                          <span className="pointer-events-none absolute bottom-2.5 right-3 rounded-full bg-black/50 px-2.5 py-0.5 text-[11px] font-medium tracking-wide text-white/95 backdrop-blur-xs">
                            {activeIndex + 1} / {workingImages.length}
                          </span>
                        </>
                      )}
                    </div>

                    {/* Store Identity & Honest Rating */}
                    <div className="mt-4 flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#EAE2D8] bg-[#F6EFE8]">
                          <StoreAvatar store={store} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h3 className="truncate text-[16.5px] font-semibold leading-snug text-[#292324] transition-colors group-hover:text-[#8E1B2E]">
                              {store.businessName}
                            </h3>
                            <span
                              title="Đối tác đã xác minh"
                              className="inline-flex shrink-0 text-[#4A7C59]"
                            >
                              <BadgeCheck size={15} strokeWidth={2.1} aria-hidden="true" />
                            </span>
                          </div>
                          <p className="mt-0.5 flex items-center gap-1 text-[12.5px] text-[#7A6F71]">
                            <MapPin size={12.5} className="shrink-0 text-[#9B8D8F]" aria-hidden="true" />
                            <span className="truncate">{formatAddress(store.address)}</span>
                          </p>
                        </div>
                      </div>

                      {hasRealRating ? (
                        <div className="inline-flex shrink-0 items-center gap-1 pt-0.5 text-[13px] font-semibold text-[#292324]">
                          <Star
                            size={13.5}
                            className="fill-[#C88A2E] text-[#C88A2E]"
                            aria-hidden="true"
                          />
                          <span>{store.rating!.averageRating!.toFixed(1)}</span>
                          <span className="text-[12px] font-normal text-[#877B7D]">
                            ({store.rating!.totalReviews})
                          </span>
                        </div>
                      ) : (
                        <span className="shrink-0 pt-0.5 text-[11.5px] font-medium text-[#8E8183]">
                          Mới tham gia
                        </span>
                      )}
                    </div>

                    {/* Restrained Editorial Metadata Row */}
                    <div className="mt-3.5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[#F2ECE4] pt-3 text-[12.5px] text-[#5F5456]">
                      {metaParts.map((part, idx) => (
                        <React.Fragment key={part}>
                          {idx > 0 && (
                            <span className="text-[#CFC4B8]" aria-hidden="true">
                              ·
                            </span>
                          )}
                          <span className={idx === 0 ? 'font-medium text-[#3D3436]' : ''}>
                            {part}
                          </span>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>

                  {/* Refined Heritage CTA */}
                  <div className="mt-4">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(targetUrl);
                      }}
                      className="flex h-10.5 w-full items-center justify-center gap-2 rounded-xl border border-[#8E1B2E]/20 bg-[#FAF5F0] px-4 text-[13.5px] font-semibold text-[#8E1B2E] transition-colors duration-200 hover:border-[#8E1B2E] hover:bg-[#8E1B2E] hover:text-white"
                    >
                      <span>{buttonLabel}</span>
                      <ArrowRight size={14} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </div>
                </article>
              );
            })}
      </div>
    </section>
  );
};

export default FeaturedStoresSection;
