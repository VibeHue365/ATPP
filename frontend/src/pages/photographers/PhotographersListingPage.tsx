import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CalendarDays, Camera, Check, ChevronDown, Gift, Map, MapPin, RotateCcw, Scissors, Search, Sparkles, Users } from 'lucide-react';
import { ConfirmModal } from '../../utils/confirmModal';
import { useToast } from '../../components/feedback/Toast';
import { useCart } from '../../context/CartContext';
import { useAuth } from '../../features/auth/hooks/useAuth';
import { photographersApi } from '../../features/photographers/api/photographers.api';
import { toPhotographerSummary } from '../../features/photographers/mappers/photographer.mapper';
import { categoryService } from '../../features/categories/services/categoryService';
import type { Category } from '../../features/categories/types';
import { PhotographerCard } from '../../features/photographers/components/PhotographerCard';
import { usePhotographers } from '../../features/photographers/hooks/usePhotographers';
import type { LocationSelection, PhotographerDiscoverySort, PhotographerPackageCategory, PhotographerSummary } from '../../features/photographers/types/photographer.types';
import { ROUTES } from '../../config/routes';
import { ListingHero } from '../../components/common/ListingHero';
import { UnifiedSearchBar, type SearchFieldConfig } from '../../components/common/UnifiedSearchBar';
import { ListingCategoryTabs } from '../../components/common/ListingCategoryTabs';
import {
  ListingActiveFiltersBar,
  ListingEmptyState,
  type ActiveFilterChip,
  type SuggestedCategoryPill,
} from '../../components/common/ListingEmptyState';
import { ListingSkeletonGrid } from '../../components/common/ListingSkeletonGrid';
import { CustomSelect } from '../../components/common/CustomSelect';
import { ServiceDatePicker } from '../../components/common/ServiceDatePicker';
import './PhotographersListingPage.css';

const sortOptions: Array<{ value: PhotographerDiscoverySort; label: string }> = [
  { value: 'rating_desc', label: 'Đánh giá cao nhất' },
  { value: 'reviews_desc', label: 'Nhiều đánh giá nhất' },
  { value: 'price_asc', label: 'Giá thấp đến cao' },
  { value: 'price_desc', label: 'Giá cao đến thấp' },
];

const readCategoryIds = (value: string | null): string[] | undefined => {
  const ids = (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  return ids.length ? ids : undefined;
};

const readNumber = (value: string | null): number | undefined => {
  if (!value) return undefined;
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : undefined;
};

interface PhotographyListingFilters {
  packageCategoryCards: PhotographerPackageCategory[];
  styleCategories: Category[];
  eventCategories: Category[];
}

let photographyFiltersCache: { value: PhotographyListingFilters; expiresAt: number } | null = null;
let photographyFiltersRequest: Promise<PhotographyListingFilters> | null = null;

const loadPhotographyFilters = (): Promise<PhotographyListingFilters> => {
  if (photographyFiltersCache && photographyFiltersCache.expiresAt > Date.now()) {
    return Promise.resolve(photographyFiltersCache.value);
  }
  if (photographyFiltersRequest) return photographyFiltersRequest;

  photographyFiltersRequest = Promise.all([
    photographersApi.getPackageCategories(),
    categoryService.getPublic({ type: 'STYLE' }),
    categoryService.getPublic({ type: 'EVENT' }),
  ])
    .then(([packageCategoryResponse, styleCategories, eventCategories]) => {
      const value = {
        packageCategoryCards: packageCategoryResponse.data,
        styleCategories,
        eventCategories,
      };
      photographyFiltersCache = { value, expiresAt: Date.now() + 5 * 60 * 1000 };
      return value;
    })
    .finally(() => {
      photographyFiltersRequest = null;
    });

  return photographyFiltersRequest;
};
export const PhotographersListingPage: React.FC = () => {
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { cart } = useCart();
  const { user, toggleFavorite: apiToggleFavorite } = useAuth();
  const [favorites, setFavorites] = useState<string[]>([]);
  const [filtersError, setFiltersError] = useState<string | null>(null);
  const [packageCategories, setPackageCategories] = useState<Category[]>([]);
  const [packageCategoryCards, setPackageCategoryCards] = useState<PhotographerPackageCategory[]>([]);
  const [styleCategories, setStyleCategories] = useState<Category[]>([]);
  const [eventCategories, setEventCategories] = useState<Category[]>([]);
  const [searchInput, setSearchInput] = useState(searchParams.get('q') ?? '');
  const [compareList, setCompareList] = useState<string[]>([]);
  const [customerLocation, setCustomerLocation] = useState<LocationSelection | null>(null);
  const [searchRadiusKm, setSearchRadiusKm] = useState(15);
  const [shootDate, setShootDate] = useState(searchParams.get('date') ?? '');
  const [groupSize, setGroupSize] = useState(searchParams.get('people') ?? searchParams.get('groupSize') ?? '');
  const [isLocating, setIsLocating] = useState(false);
  const hasAoDaiInCart = cart.some((item) => item.itemType === 'PRODUCT');
  const queryString = searchParams.toString();

  // Synchronize search params from URL when navigating
  useEffect(() => {
    const d = searchParams.get('date');
    if (d) setShootDate(d);
    const p = searchParams.get('people') || searchParams.get('groupSize');
    if (p) setGroupSize(p);
    const qVal = searchParams.get('q');
    if (qVal !== null) setSearchInput(qVal);
  }, [queryString]);

  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    type: true,
    team: true,
    location: true,
    style: true,
    event: true,
    price: true,
  });
  const toggleSection = (section: string) => {
    setOpenSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  const userPreferences = user?.preferences;
  const userHasOnboarding = Boolean(user?.hasCompletedOnboarding && userPreferences);
  const userPrefOccasion = userPreferences?.preferredOccasions?.[0] || '';
  const userPrefStyle = userPreferences?.preferredAoDaiStyles?.[0] || '';
  const [isPersonalizedFilterActive, setIsPersonalizedFilterActive] = useState(true);
  const [disabledProfilePrefs, setDisabledProfilePrefs] = useState<{
    occasion?: boolean;
    style?: boolean;
  }>({});

  const formatOccasionName = (val?: string): string => {
    if (!val) return '';
    const map: Record<string, string> = {
      GRADUATION: 'Kỷ yếu',
      WEDDING: 'Cưới hỏi',
      FESTIVAL: 'Lễ hội',
      EVENT: 'Sự kiện',
      TRAVEL: 'Du lịch',
      COUPLE: 'Cặp đôi',
      FAMILY: 'Gia đình',
      CONCEPT: 'Nghệ thuật',
    };
    return map[val.toUpperCase()] || val;
  };

  const formatStyleName = (val?: string): string => {
    if (!val) return '';
    const map: Record<string, string> = {
      TRADITIONAL: 'Truyền thống',
      MODERN: 'Cách tân',
      EDGY: 'Phá cách',
      VINTAGE: 'Cổ điển',
      INDIE: 'Indie',
      MINIMALIST: 'Tối giản',
    };
    return map[val.toUpperCase()] || val;
  };

  const discoveryParams = useMemo(() => {
    const params = new URLSearchParams(queryString);
    const sort = params.get('sort');
    return {
      q: params.get('q') || undefined,
      packageCategoryId: params.get('packageCategoryId') || undefined,
      conceptCategoryIds: readCategoryIds(params.get('conceptCategoryIds')),
      styleCategoryIds: readCategoryIds(params.get('styleCategoryIds')),
      eventCategoryIds: readCategoryIds(params.get('eventCategoryIds')),
      location: params.get('location') || undefined,
      date: params.get('date') || shootDate || undefined,
      groupSize: params.get('people') || params.get('groupSize') || groupSize || undefined,
      timeSlot: params.get('timeSlot') || undefined,
      minPrice: readNumber(params.get('minPrice')),
      maxPrice: readNumber(params.get('maxPrice')),
      minRating: readNumber(params.get('minRating')),
      latitude: customerLocation?.latitude,
      longitude: customerLocation?.longitude,
      searchRadiusKm: customerLocation ? searchRadiusKm : undefined,
      minPhotographers: readNumber(params.get('minPhotographers')),
      requiredSlots: readNumber(params.get('requiredSlots')),
      sort: (sortOptions.some((option) => option.value === sort)
        ? sort
        : 'rating_desc') as PhotographerDiscoverySort,
      page: readNumber(params.get('page')) ?? 1,
      limit: 12,
    };
  }, [queryString, customerLocation, searchRadiusKm]);

  const { photographers, meta, isLoading, error, reload } = usePhotographers(discoveryParams);
  const [fallbackPhotographers, setFallbackPhotographers] = useState<PhotographerSummary[]>([]);
  const [isFallbackLoading, setIsFallbackLoading] = useState(false);
  const fallbackLoadedRef = useRef(false);
  const selectedPackageCategory = discoveryParams.packageCategoryId ?? '';
  const selectedConceptCategory = discoveryParams.conceptCategoryIds?.[0] ?? '';
  const selectedStyleCategory = discoveryParams.styleCategoryIds?.[0] ?? '';
  const selectedEventCategory = discoveryParams.eventCategoryIds?.[0] ?? '';
  const selectedSort = discoveryParams.sort;
  const selectedPriceRange =
    discoveryParams.maxPrice === 1999999
      ? 'under2'
      : discoveryParams.minPrice === 2000000 && discoveryParams.maxPrice === 5000000
        ? '2to5'
        : discoveryParams.minPrice === 5000001
          ? 'over5'
          : '';

  useEffect(() => {
    const loadFilters = async () => {
      try {
        const filters = await loadPhotographyFilters();
        setPackageCategoryCards(filters.packageCategoryCards);
        setPackageCategories(filters.packageCategoryCards.map(({ packageCount, metadata, ...category }) => ({
          ...category,
          metadata: metadata ? {
            color: metadata.color ?? undefined,
            occasion: metadata.occasion ?? undefined,
            season: metadata.season ?? undefined,
          } : undefined,
        })));
        setStyleCategories(filters.styleCategories);
        setEventCategories(filters.eventCategories);
        setFiltersError(null);
      } catch (requestError) {
        setPackageCategoryCards([]);
        setPackageCategories([]);
        setFiltersError(requestError instanceof Error ? requestError.message : 'Không thể tải bộ lọc.');
      }
    };
    void loadFilters();
  }, []);

  useEffect(() => {
    const favoriteIds = user?.favorites
      ?.filter((favorite: { targetType?: string; targetId: unknown }) => favorite.targetType === 'PROVIDER' || favorite.targetType === 'Provider')
      .map((favorite: { targetId: unknown }) => String(favorite.targetId)) ?? [];
    setFavorites(favoriteIds);
  }, [user]);

  useEffect(() => {
    setSearchInput(searchParams.get('q') ?? '');
  }, [queryString, customerLocation, searchRadiusKm]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const currentValue = searchParams.get('q') ?? '';
      const nextValue = searchInput.trim();
      if (currentValue === nextValue) return;
      const next = new URLSearchParams(searchParams);
      if (nextValue) next.set('q', nextValue);
      else next.delete('q');
      next.set('page', '1');
      setSearchParams(next);
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [searchInput, searchParams, setSearchParams]);

  const updateQuery = useCallback((changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (!Object.prototype.hasOwnProperty.call(changes, 'page')) next.set('page', '1');
    setSearchParams(next);
  }, [searchParams, setSearchParams]);

  // Automatically map concept from Landing Page to packageCategoryId
  useEffect(() => {
    const concept = searchParams.get('concept');
    if (!concept || searchParams.get('packageCategoryId') || packageCategories.length === 0) return;

    const matched = packageCategories.find((cat) => {
      const lowerName = cat.name.toLowerCase();
      const lowerSlug = (cat.slug || '').toLowerCase();
      if (concept === 'ky-yeu' && (lowerName.includes('kỷ yếu') || lowerSlug.includes('ky-yeu'))) return true;
      if (concept === 'cuoi' && (lowerName.includes('cưới') || lowerSlug.includes('cuoi'))) return true;
      if (concept === 'ngoai-canh' && (lowerName.includes('ngoại cảnh') || lowerSlug.includes('ngoai-canh'))) return true;
      if (concept === 'studio' && (lowerName.includes('studio') || lowerSlug.includes('studio'))) return true;
      if (concept === 'cap-doi' && (lowerName.includes('đôi') || lowerName.includes('couple'))) return true;
      return false;
    });

    if (matched) {
      updateQuery({ packageCategoryId: matched.id });
    }
  }, [packageCategories, queryString]);

  const clearFilters = useCallback(() => {
    setSearchInput('');
    setShootDate('');
    setGroupSize('');
    setCustomerLocation(null);
    setSearchParams({ sort: 'rating_desc' });
  }, [setSearchParams]);

  const useCustomerLocation = () => {
    if (!navigator.geolocation) { toast.error('Trình duyệt không hỗ trợ lấy vị trí hiện tại.'); return; }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => { setCustomerLocation({ address: 'Vị trí hiện tại', latitude: position.coords.latitude, longitude: position.coords.longitude }); setIsLocating(false); },
      () => { setIsLocating(false); toast.error('Không thể lấy vị trí. Hãy cho phép quyền vị trí rồi thử lại.'); },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const handleToggleFavorite = async (id: string, event: React.MouseEvent) => {
    event.stopPropagation();
    if (!user) {
      const result = await ConfirmModal.requireAuth(
        'Yêu cầu đăng nhập',
        'Vui lòng đăng nhập để lưu nhiếp ảnh gia yêu thích.',
        { confirmButtonText: 'Đăng nhập ngay' }
      );
      if (result.isConfirmed) navigate('/login');
      return;
    }

    try {
      const isFavorite = favorites.includes(id);
      await apiToggleFavorite('PROVIDER', id);
      setFavorites((current) => isFavorite ? current.filter((favoriteId) => favoriteId !== id) : [...current, id]);
      toast.success(isFavorite ? 'Đã xóa khỏi danh sách yêu thích.' : 'Đã thêm vào danh sách yêu thích.');
    } catch (requestError) {
      toast.error(requestError instanceof Error ? requestError.message : 'Không thể cập nhật danh sách yêu thích.');
    }
  };

  const handleCompareToggle = (id: string, event: React.ChangeEvent<HTMLInputElement>) => {
    event.stopPropagation();
    if (event.target.checked) {
      if (compareList.length >= 3) {
        toast.error('Chỉ có thể chọn tối đa 3 nhiếp ảnh gia để so sánh.');
        return;
      }
      setCompareList((current) => [...current, id]);
      return;
    }
    setCompareList((current) => current.filter((item) => item !== id));
  };
  const totalPackageCount = packageCategoryCards.reduce((total, category) => total + category.packageCount, 0);
  const submitQuickSearch = (event: React.FormEvent) => {
    event.preventDefault();
    updateQuery({ q: searchInput.trim() || undefined });
  };
  const hasActiveFilters = Boolean(
    discoveryParams.q
      || selectedPackageCategory
      || selectedConceptCategory
      || selectedStyleCategory
      || selectedEventCategory
      || discoveryParams.location
      || discoveryParams.minPrice !== undefined
      || discoveryParams.maxPrice !== undefined
      || discoveryParams.minRating !== undefined
      || discoveryParams.minPhotographers !== undefined
      || discoveryParams.requiredSlots !== undefined
      || discoveryParams.date
      || discoveryParams.timeSlot
      || discoveryParams.groupSize
      || Boolean(customerLocation),
  );

  // Fetch top 3 unfiltered photographers on demand for empty-state fallback recommendations.
  useEffect(() => {
    if (isLoading || error || photographers.length > 0 || !hasActiveFilters || fallbackLoadedRef.current) {
      return;
    }
    const controller = new AbortController();
    const loadFallback = async () => {
      setIsFallbackLoading(true);
      try {
        const res = await photographersApi.getAll(
          { sort: 'rating_desc', page: 1, limit: 3 },
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setFallbackPhotographers(res.data.map(toPhotographerSummary).slice(0, 3));
          fallbackLoadedRef.current = true;
        }
      } catch {
        // Fallback suggestions are non-critical; ignore transient errors.
      } finally {
        if (!controller.signal.aborted) {
          setIsFallbackLoading(false);
        }
      }
    };
    void loadFallback();
    return () => controller.abort();
  }, [isLoading, error, photographers.length, hasActiveFilters]);

  const activeFilterChips: ActiveFilterChip[] = useMemo(() => {
    const chips: ActiveFilterChip[] = [];
    if (discoveryParams.q) {
      chips.push({
        id: 'q',
        label: `Từ khóa: "${discoveryParams.q}"`,
        onRemove: () => {
          setSearchInput('');
          updateQuery({ q: undefined });
        },
      });
    }
    if (selectedPackageCategory) {
      const catName =
        packageCategories.find((c) => c.id === selectedPackageCategory)?.name || 'Loại hình đã chọn';
      chips.push({
        id: 'packageCategory',
        label: catName,
        onRemove: () => updateQuery({ packageCategoryId: undefined }),
      });
    }
    if (discoveryParams.location) {
      chips.push({
        id: 'location',
        label: `Khu vực: ${discoveryParams.location}`,
        onRemove: () => updateQuery({ location: undefined }),
      });
    }
    if (customerLocation) {
      chips.push({
        id: 'nearby',
        label: `Gần bạn (${searchRadiusKm} km)`,
        onRemove: () => setCustomerLocation(null),
      });
    }
    if (selectedStyleCategory) {
      const styleName =
        styleCategories.find((c) => c.id === selectedStyleCategory)?.name || 'Phong cách';
      chips.push({
        id: 'style',
        label: `Phong cách: ${styleName}`,
        onRemove: () => updateQuery({ styleCategoryIds: undefined }),
      });
    }
    if (selectedEventCategory) {
      const eventName =
        eventCategories.find((c) => c.id === selectedEventCategory)?.name || 'Dịp / Sự kiện';
      chips.push({
        id: 'event',
        label: `Dịp: ${eventName}`,
        onRemove: () => updateQuery({ eventCategoryIds: undefined }),
      });
    }
    if (selectedPriceRange) {
      const priceLabel =
        selectedPriceRange === 'under2'
          ? 'Dưới 2 triệu'
          : selectedPriceRange === '2to5'
            ? '2 – 5 triệu'
            : 'Trên 5 triệu';
      chips.push({
        id: 'price',
        label: `Giá: ${priceLabel}`,
        onRemove: () => updateQuery({ minPrice: undefined, maxPrice: undefined }),
      });
    }
    if (discoveryParams.date) {
      chips.push({
        id: 'date',
        label: `Ngày: ${discoveryParams.date}`,
        onRemove: () => {
          setShootDate('');
          updateQuery({ date: undefined, timeSlot: undefined });
        },
      });
    }
    if (discoveryParams.groupSize) {
      chips.push({
        id: 'groupSize',
        label: `${discoveryParams.groupSize} người`,
        onRemove: () => {
          setGroupSize('');
          updateQuery({ groupSize: undefined, people: undefined });
        },
      });
    }
    if (discoveryParams.minPhotographers !== undefined) {
      chips.push({
        id: 'minPhotographers',
        label: `Từ ${discoveryParams.minPhotographers} thợ`,
        onRemove: () => updateQuery({ minPhotographers: undefined }),
      });
    }
    if (discoveryParams.requiredSlots !== undefined) {
      chips.push({
        id: 'requiredSlots',
        label: `${discoveryParams.requiredSlots} ca đồng thời`,
        onRemove: () => updateQuery({ requiredSlots: undefined }),
      });
    }
    return chips;
  }, [
    discoveryParams,
    selectedPackageCategory,
    packageCategories,
    customerLocation,
    searchRadiusKm,
    selectedStyleCategory,
    styleCategories,
    selectedEventCategory,
    eventCategories,
    selectedPriceRange,
    updateQuery,
  ]);

  const suggestedPhotoCategories: SuggestedCategoryPill[] = useMemo(() => {
    const items: SuggestedCategoryPill[] = packageCategoryCards
      .filter((c) => c.packageCount > 0 && c.id !== selectedPackageCategory)
      .slice(0, 4)
      .map((c) => ({
        id: c.id,
        label: c.name,
        count: c.packageCount,
        onSelect: () => {
          setSearchInput('');
          setShootDate('');
          setGroupSize('');
          setCustomerLocation(null);
          setSearchParams({ packageCategoryId: c.id, sort: selectedSort });
        },
      }));
    if (selectedPackageCategory && totalPackageCount > 0) {
      items.unshift({
        id: 'all-photo',
        label: 'Tất cả loại hình',
        count: totalPackageCount,
        onSelect: clearFilters,
      });
    }
    return items;
  }, [packageCategoryCards, selectedPackageCategory, totalPackageCount, selectedSort, clearFilters, setSearchParams]);

  const photoSearchFields: SearchFieldConfig[] = [
    {
      label: 'Từ khóa',
      icon: <Search size={13} />,
      content: (
        <input
          type="text"
          className="unified-search-input"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Tên thợ ảnh, studio..."
        />
      ),
    },
    {
      label: 'Khu vực',
      icon: <MapPin size={13} />,
      content: (
        <CustomSelect
          value={discoveryParams.location ?? ''}
          onChange={(val) => updateQuery({ location: val || undefined })}
          options={[
            { value: '', label: 'Tất cả khu vực' },
            { value: 'Huế', label: 'Huế' },
            { value: 'Đà Nẵng', label: 'Đà Nẵng' },
            { value: 'Hội An', label: 'Hội An' },
          ]}
        />
      ),
    },
    {
      label: 'Loại hình chụp',
      icon: <Camera size={13} />,
      content: (
        <CustomSelect
          value={selectedPackageCategory}
          onChange={(val) => updateQuery({ packageCategoryId: val || undefined })}
          options={[
            { value: '', label: 'Tất cả loại hình' },
            ...packageCategories.map((category) => ({
              value: category.id,
              label: category.name,
            })),
          ]}
        />
      ),
    },
    {
      label: 'Ngày & Ca chụp',
      icon: <CalendarDays size={13} />,
      content: (
        <ServiceDatePicker
          serviceType="photographer"
          value={{
            rentalType: 'HOURLY',
            startDate: shootDate,
            endDate: shootDate,
            singleDate: shootDate,
            startTime: '08:00',
            endTime: '10:30',
            timeSlot: searchParams.get('timeSlot') || '08:00 - 10:30',
          }}
          onChange={(val) => {
            const chosen = val.singleDate || val.startDate;
            setShootDate(chosen);
            const params = new URLSearchParams(searchParams);
            if (chosen) params.set('date', chosen);
            if (val.timeSlot) params.set('timeSlot', val.timeSlot);
            setSearchParams(params, { replace: true });
          }}
        />
      ),
    },
    {
      label: 'Số người',
      icon: <Users size={13} />,
      content: (
        <CustomSelect
          value={groupSize}
          onChange={(val) => {
            setGroupSize(val);
            updateQuery({ groupSize: val || undefined, people: undefined });
          }}
          options={[
            { value: '', label: 'Không giới hạn' },
            { value: '1', label: '1 người' },
            { value: '2', label: '2 người' },
            { value: '3-5', label: '3–5 người' },
            { value: '6+', label: 'Từ 6 người' },
          ]}
        />
      ),
    },
  ];

  const photoTabs = [
    {
      id: '',
      label: 'Tất cả loại hình',
      ...(packageCategoryCards.length > 0 ? { count: totalPackageCount } : {}),
    },
    ...packageCategoryCards.slice(0, 5).map((c) => ({
      id: c.id,
      label: c.name,
      count: c.packageCount,
    })),
  ];

  return (
    <div className="unified-listing-page photo-listing-page">
      <main className="unified-listing-container">
        {/* 1. Unified Hero */}
        <ListingHero
          placement="PHOTOGRAPHER"
          breadcrumbs={[
            { label: 'Trang chủ', href: '/' },
            { label: 'Chụp ảnh' },
          ]}
          eyebrow="GÓI CHỤP ẢNH ĐÃ XÁC MINH"
          title="Đặt lịch chụp ảnh theo cách của bạn"
          description="Khám phá photographer, studio và concept phù hợp cho khoảnh khắc đáng nhớ."
          stats={[
            { value: `${totalPackageCount > 0 ? totalPackageCount : 45}+`, label: 'Gói chụp' },
            { value: `${photographers.length > 0 ? photographers.length : 20}+`, label: 'Nhiếp ảnh gia' },
            { value: '4.9★', label: 'Hài lòng' },
          ]}
        />

        {/* 2. Unified Search Bar */}
        <UnifiedSearchBar
          fields={photoSearchFields}
          analyticsKeyword={searchInput}
          buttonText="Tìm gói chụp"
          onSubmit={submitQuickSearch}
        />

        {/* 3. Category Tabs Bar */}
        <ListingCategoryTabs
          tabs={photoTabs}
          activeTab={selectedPackageCategory || ''}
          onSelectTab={(tabId) => updateQuery({ packageCategoryId: tabId || undefined })}
        />

        <div className="unified-main-layout">
          <aside className="photo-filter-panel">
            <div className="photo-filter-panel__header">
              <div className="photo-filter-title-row">
                <h2>Bộ lọc</h2>
                {hasActiveFilters && (
                  <button type="button" className="photo-reset-btn" onClick={clearFilters}>
                    Xóa tất cả
                  </button>
                )}
              </div>
            </div>

            {/* Profile strip if user has preferences */}
            {userHasOnboarding && (
              <div className="photo-profile-strip">
                <div className="photo-profile-strip-header">
                  <div className="photo-profile-strip-title">
                    <Sparkles size={14} className="photo-sparkle-icon" />
                    <span>Hồ sơ gợi ý</span>
                  </div>
                  <Link
                    to={ROUTES.ONBOARDING}
                    className="photo-profile-edit-link"
                    title="Chỉnh sửa số đo & sở thích"
                  >
                    Đổi sở thích
                  </Link>
                </div>

                <div className="photo-profile-chips">
                  {userPrefOccasion && !disabledProfilePrefs.occasion && (
                    <span className="photo-profile-chip">
                      <span>Dịp {formatOccasionName(userPrefOccasion)}</span>
                      <button
                        type="button"
                        className="photo-profile-chip-remove"
                        onClick={() => setDisabledProfilePrefs((p) => ({ ...p, occasion: true }))}
                        title="Bỏ lọc dịp"
                      >
                        ✕
                      </button>
                    </span>
                  )}
                  {userPrefStyle && !disabledProfilePrefs.style && (
                    <span className="photo-profile-chip">
                      <span>Gu {formatStyleName(userPrefStyle)}</span>
                      <button
                        type="button"
                        className="photo-profile-chip-remove"
                        onClick={() => setDisabledProfilePrefs((p) => ({ ...p, style: true }))}
                        title="Bỏ lọc phong cách"
                      >
                        ✕
                      </button>
                    </span>
                  )}
                  {Object.values(disabledProfilePrefs).some(Boolean) && (
                    <button
                      type="button"
                      className="photo-profile-chip-reset"
                      onClick={() => setDisabledProfilePrefs({})}
                    >
                      Khôi phục
                    </button>
                  )}
                </div>

                <div className="photo-profile-toggle-row">
                  <span className="photo-toggle-text">
                    {isPersonalizedFilterActive ? "Gợi ý cá nhân hóa" : "Toàn bộ danh mục"}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isPersonalizedFilterActive}
                    onClick={() => setIsPersonalizedFilterActive(!isPersonalizedFilterActive)}
                    className={`photo-switch ${isPersonalizedFilterActive ? "is-active" : ""}`}
                    title="Bật/Tắt gợi ý cá nhân hóa"
                  >
                    <span className="photo-switch-thumb" />
                  </button>
                </div>
              </div>
            )}

            {/* Accordion 1: Loại hình */}
            <div className="photo-accordion-section">
              <button
                type="button"
                className="photo-accordion-trigger"
                onClick={() => toggleSection('type')}
              >
                <span className="photo-accordion-title">Loại hình chụp</span>
                <ChevronDown
                  size={15}
                  className={`photo-accordion-chevron ${openSections.type ? "is-open" : ""}`}
                />
              </button>
              {openSections.type && (
                <div className="photo-accordion-content">
                  <div className="photo-checkbox-list">
                    {packageCategories.slice(0, 6).map((category) => (
                      <label key={category.id} className="photo-checkbox-label">
                        <div className="photo-checkbox-left">
                          <input
                            type="checkbox"
                            checked={selectedPackageCategory === category.id}
                            onChange={() =>
                              updateQuery({
                                packageCategoryId:
                                  selectedPackageCategory === category.id
                                    ? undefined
                                    : category.id,
                              })
                            }
                          />
                          <div className="photo-custom-checkbox">
                            {selectedPackageCategory === category.id && <Check size={12} color="#FFFFFF" />}
                          </div>
                          <span>{category.name}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 1b: Quy mô đội ngũ & Slot chụp */}
            <div className="photo-accordion-section">
              <button
                type="button"
                className="photo-accordion-trigger"
                onClick={() => toggleSection('team')}
              >
                <span className="photo-accordion-title">Quy mô đội ngũ &amp; Slot</span>
                <ChevronDown
                  size={15}
                  className={`photo-accordion-chevron ${openSections.team ? "is-open" : ""}`}
                />
              </button>
              {openSections.team && (
                <div className="photo-accordion-content" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#4A3F35', marginBottom: '6px' }}>
                      Số thợ chụp của Studio
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {[
                        { value: undefined, label: 'Tất cả' },
                        { value: '2', label: 'Từ 2 thợ' },
                        { value: '3', label: 'Từ 3 thợ' },
                        { value: '5', label: 'Từ 5 thợ' },
                      ].map((opt) => {
                        const isActive =
                          (opt.value === undefined && discoveryParams.minPhotographers === undefined) ||
                          (opt.value !== undefined && String(discoveryParams.minPhotographers) === opt.value);
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => updateQuery({ minPhotographers: opt.value })}
                            style={{
                              borderRadius: '999px',
                              padding: '5px 11px',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              border: isActive ? '1px solid #8E1B2E' : '1px solid #D8CAB9',
                              background: isActive ? '#8E1B2E' : '#FFFFFF',
                              color: isActive ? '#FFFFFF' : '#3F362F',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#4A3F35', marginBottom: '6px' }}>
                      Số ca trống cùng lúc
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {[
                        { value: undefined, label: '1 ca' },
                        { value: '2', label: '2 ca đồng thời' },
                        { value: '3', label: '3 ca đồng thời' },
                      ].map((opt) => {
                        const isActive =
                          (opt.value === undefined && discoveryParams.requiredSlots === undefined) ||
                          (opt.value !== undefined && String(discoveryParams.requiredSlots) === opt.value);
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => updateQuery({ requiredSlots: opt.value })}
                            style={{
                              borderRadius: '999px',
                              padding: '5px 11px',
                              fontSize: '12px',
                              fontWeight: 600,
                              cursor: 'pointer',
                              border: isActive ? '1px solid #8E1B2E' : '1px solid #D8CAB9',
                              background: isActive ? '#8E1B2E' : '#FFFFFF',
                              color: isActive ? '#FFFFFF' : '#3F362F',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    {discoveryParams.requiredSlots && (!discoveryParams.date || !discoveryParams.timeSlot) && (
                      <p style={{ margin: '6px 0 0', fontSize: '11px', color: '#92400E', lineHeight: 1.4 }}>
                        Chọn thêm <strong>Ngày &amp; Ca chụp</strong> ở thanh tìm kiếm trên để lọc chính xác slot trống theo giờ.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 2: Khu vực */}
            <div className="photo-accordion-section">
              <button
                type="button"
                className="photo-accordion-trigger"
                onClick={() => toggleSection('location')}
              >
                <span className="photo-accordion-title">Khu vực</span>
                <ChevronDown
                  size={15}
                  className={`photo-accordion-chevron ${openSections.location ? "is-open" : ""}`}
                />
              </button>
              {openSections.location && (
                <div className="photo-accordion-content">
                  <div className="photo-checkbox-list">
                    {['Huế', 'Đà Nẵng', 'Hội An'].map((place) => (
                      <label key={place} className="photo-checkbox-label">
                        <div className="photo-checkbox-left">
                          <input
                            type="checkbox"
                            checked={discoveryParams.location === place}
                            onChange={() =>
                              updateQuery({
                                location:
                                  discoveryParams.location === place ? undefined : place,
                              })
                            }
                          />
                          <div className="photo-custom-checkbox">
                            {discoveryParams.location === place && <Check size={12} color="#FFFFFF" />}
                          </div>
                          <span>{place}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={`photo-nearby-button ${customerLocation ? 'is-active' : ''}`}
                    onClick={useCustomerLocation}
                    disabled={isLocating}
                  >
                    <Map size={14} />
                    {isLocating
                      ? 'Đang lấy vị trí...'
                      : customerLocation
                      ? 'Đang tìm gần bạn'
                      : 'Dùng vị trí của tôi'}
                  </button>
                  {customerLocation && (
                    <select
                      className="photo-radius-select"
                      value={searchRadiusKm}
                      onChange={(event) => setSearchRadiusKm(Number(event.target.value))}
                    >
                      <option value={5}>Bán kính 5 km</option>
                      <option value={10}>Bán kính 10 km</option>
                      <option value={15}>Bán kính 15 km</option>
                      <option value={25}>Bán kính 25 km</option>
                    </select>
                  )}
                </div>
              )}
            </div>

            {/* Accordion 3: Phong cách */}
            <div className="photo-accordion-section">
              <button
                type="button"
                className="photo-accordion-trigger"
                onClick={() => toggleSection('style')}
              >
                <span className="photo-accordion-title">Phong cách chụp</span>
                <ChevronDown
                  size={15}
                  className={`photo-accordion-chevron ${openSections.style ? "is-open" : ""}`}
                />
              </button>
              {openSections.style && (
                <div className="photo-accordion-content">
                  <div className="photo-checkbox-list">
                    {styleCategories.slice(0, 6).map((category) => (
                      <label key={category.id} className="photo-checkbox-label">
                        <div className="photo-checkbox-left">
                          <input
                            type="checkbox"
                            checked={selectedStyleCategory === category.id}
                            onChange={() =>
                              updateQuery({
                                styleCategoryIds:
                                  selectedStyleCategory === category.id
                                    ? undefined
                                    : category.id,
                              })
                            }
                          />
                          <div className="photo-custom-checkbox">
                            {selectedStyleCategory === category.id && <Check size={12} color="#FFFFFF" />}
                          </div>
                          <span>{category.name}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 4: Dịp / Sự kiện */}
            <div className="photo-accordion-section">
              <button
                type="button"
                className="photo-accordion-trigger"
                onClick={() => toggleSection('event')}
              >
                <span className="photo-accordion-title">Dịp / Sự kiện</span>
                <ChevronDown
                  size={15}
                  className={`photo-accordion-chevron ${openSections.event ? "is-open" : ""}`}
                />
              </button>
              {openSections.event && (
                <div className="photo-accordion-content">
                  <div className="photo-checkbox-list">
                    {eventCategories.slice(0, 6).map((category) => (
                      <label key={category.id} className="photo-checkbox-label">
                        <div className="photo-checkbox-left">
                          <input
                            type="checkbox"
                            checked={selectedEventCategory === category.id}
                            onChange={() =>
                              updateQuery({
                                eventCategoryIds:
                                  selectedEventCategory === category.id
                                    ? undefined
                                    : category.id,
                              })
                            }
                          />
                          <div className="photo-custom-checkbox">
                            {selectedEventCategory === category.id && <Check size={12} color="#FFFFFF" />}
                          </div>
                          <span>{category.name}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 5: Khoảng giá */}
            <div className="photo-accordion-section">
              <button
                type="button"
                className="photo-accordion-trigger"
                onClick={() => toggleSection('price')}
              >
                <span className="photo-accordion-title">Khoảng giá</span>
                <ChevronDown
                  size={15}
                  className={`photo-accordion-chevron ${openSections.price ? "is-open" : ""}`}
                />
              </button>
              {openSections.price && (
                <div className="photo-accordion-content">
                  <div className="photo-checkbox-list">
                    {[
                      ['under2', 'Dưới 2 triệu'],
                      ['2to5', 'Từ 2 đến 5 triệu'],
                      ['over5', 'Trên 5 triệu'],
                    ].map(([value, label]) => (
                      <label key={value} className="photo-checkbox-label">
                        <div className="photo-checkbox-left">
                          <input
                            type="checkbox"
                            checked={selectedPriceRange === value}
                            onChange={() => {
                              if (selectedPriceRange === value) {
                                updateQuery({ minPrice: undefined, maxPrice: undefined });
                              } else if (value === 'under2') {
                                updateQuery({ minPrice: undefined, maxPrice: '1999999' });
                              } else if (value === '2to5') {
                                updateQuery({ minPrice: '2000000', maxPrice: '5000000' });
                              } else {
                                updateQuery({ minPrice: '5000001', maxPrice: undefined });
                              }
                            }}
                          />
                          <div className="photo-custom-checkbox">
                            {selectedPriceRange === value && <Check size={12} color="#FFFFFF" />}
                          </div>
                          <span>{label}</span>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>
          <section className="photo-results" aria-label="Danh sách gói chụp">
            <div className="photo-results__top">
              <div className="photo-results__header-left">
                <h2 className="photo-results__title">
                  Gói chụp ảnh đề xuất
                </h2>
                <p className="photo-results__subtitle">
                  {isLoading
                    ? 'Đang tìm gói chụp...'
                    : `${meta.total} gói chụp phù hợp với bạn`}
                </p>
              </div>
              <div className="photo-sort-dropdown">
                <select
                  value={selectedSort}
                  onChange={(event) => updateQuery({ sort: event.target.value })}
                  className="photo-sort-select-input"
                >
                  {sortOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} className="photo-sort-arrow" />
              </div>
            </div>

            {/* The "early booking -15%" strip was removed: no such discount exists, and shop campaigns
                only discount áo dài rental prices, never photography packages. */}

            {filtersError && <p className="photo-results__notice">{filtersError}</p>}

            {!isLoading && !error && photographers.length > 0 && (
              <ListingActiveFiltersBar filters={activeFilterChips} onClearAll={clearFilters} />
            )}

            {isLoading ? (
              <ListingSkeletonGrid count={6} variant="photo" label="Đang tải các gói chụp..." />
            ) : error ? (
              <ListingEmptyState
                variant="error"
                eyebrow="KHÔNG THỂ KẾT NỐI"
                title="Không thể tải danh sách gói chụp"
                description={error}
                primaryAction={{
                  label: 'Thử lại',
                  onClick: () => void reload(),
                  icon: <RotateCcw size={14} />,
                }}
              />
            ) : photographers.length === 0 ? (
              <ListingEmptyState
                icon={<Camera size={26} />}
                eyebrow={hasActiveFilters ? 'KHÔNG KHỚP BỘ LỌC' : 'ĐANG CẬP NHẬT'}
                title={
                  hasActiveFilters
                    ? 'Chưa có gói chụp phù hợp với lựa chọn này'
                    : 'Chưa có gói chụp ảnh nào được đăng tải'
                }
                description={
                  hasActiveFilters
                    ? 'Hãy thử gỡ bớt một vài điều kiện lọc bên dưới hoặc chuyển sang các loại hình chụp đang mở lịch.'
                    : 'Các nhiếp ảnh gia và studio đang cập nhật gói dịch vụ mới. Bạn có thể tham khảo trước áo dài hoặc combo ưu đãi.'
                }
                activeFilters={activeFilterChips}
                primaryAction={
                  hasActiveFilters
                    ? {
                        label: 'Xóa tất cả bộ lọc',
                        onClick: clearFilters,
                        icon: <RotateCcw size={14} />,
                      }
                    : {
                        label: 'Khám phá Áo dài',
                        onClick: () => navigate(ROUTES.RENTALS),
                        icon: <Scissors size={14} />,
                      }
                }
                secondaryActions={
                  hasActiveFilters
                    ? [
                        {
                          label: 'Xem Combo tiết kiệm',
                          onClick: () => navigate(ROUTES.COMBOS),
                          icon: <Gift size={14} />,
                        },
                      ]
                    : [
                        {
                          label: 'Xem Combo tiết kiệm',
                          onClick: () => navigate(ROUTES.COMBOS),
                          icon: <Gift size={14} />,
                        },
                      ]
                }
                suggestedCategories={suggestedPhotoCategories}
                suggestedCategoriesLabel="Loại hình đang có sẵn gói chụp"
                fallbackSection={
                  hasActiveFilters && (isFallbackLoading || fallbackPhotographers.length > 0)
                    ? {
                        title: 'Gợi ý gói chụp nổi bật cho bạn',
                        subtitle: 'Các studio được đánh giá cao nhất khi nới rộng bộ lọc hiện tại.',
                        actionLabel: 'Xem tất cả gói chụp',
                        onAction: clearFilters,
                        loading: isFallbackLoading,
                        loadingSlot: <ListingSkeletonGrid count={3} variant="photo" />,
                        children: (
                          <div className="photo-package-grid">
                            {fallbackPhotographers.map((photographer) => (
                              <PhotographerCard
                                key={photographer.id}
                                photographer={photographer}
                                isFavorite={favorites.includes(photographer.id)}
                                isCompared={compareList.includes(photographer.id)}
                                hasAoDaiInCart={hasAoDaiInCart}
                                onOpen={(packageId) =>
                                  navigate(
                                    `/photographers/${photographer.providerId || photographer.id}${
                                      packageId ? `?packageId=${packageId}` : ''
                                    }`,
                                  )
                                }
                                onCompareChange={(event) =>
                                  handleCompareToggle(photographer.id, event)
                                }
                                onToggleFavorite={(event) =>
                                  handleToggleFavorite(photographer.id, event)
                                }
                                onViewPortfolio={(event) => {
                                  event.stopPropagation();
                                  navigate(`/photographers/${photographer.providerId || photographer.id}`);
                                }}
                              />
                            ))}
                          </div>
                        ),
                      }
                    : undefined
                }
              />
            ) : (
              <>
                <div className="photo-package-grid">
                  {photographers.map((photographer) => (
                    <PhotographerCard
                      key={photographer.id}
                      photographer={photographer}
                      isFavorite={favorites.includes(photographer.id)}
                      isCompared={compareList.includes(photographer.id)}
                      hasAoDaiInCart={hasAoDaiInCart}
                      onOpen={(packageId) =>
                        navigate(
                          `/photographers/${photographer.providerId || photographer.id}${
                            packageId ? `?packageId=${packageId}` : ''
                          }`,
                        )
                      }
                      onCompareChange={(event) =>
                        handleCompareToggle(photographer.id, event)
                      }
                      onToggleFavorite={(event) =>
                        handleToggleFavorite(photographer.id, event)
                      }
                      onViewPortfolio={(event) => {
                        event.stopPropagation();
                        navigate(`/photographers/${photographer.providerId || photographer.id}`);
                      }}
                    />
                  ))}
                </div>

                {meta.totalPages > 1 && (
                  <nav className="photo-pagination" aria-label="Phân trang">
                    <button
                      type="button"
                      disabled={meta.page === 1}
                      onClick={() => updateQuery({ page: String(meta.page - 1) })}
                    >
                      Trước
                    </button>
                    <span>
                      Trang {meta.page}/{meta.totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={meta.page === meta.totalPages}
                      onClick={() => updateQuery({ page: String(meta.page + 1) })}
                    >
                      Sau
                    </button>
                  </nav>
                )}
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};
