import React, { useState, useEffect, useMemo, useRef } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Heart,
  ChevronDown,
  Sparkles,
  Check,
  Calendar,
  ArrowRight,
  MapPin,
  Tag,
  Layers,
  Search,
  Camera,
  Gift,
  RotateCcw,
  Scissors,
} from "lucide-react";
import { httpClient } from "../../services/httpClient";
import { API_BASE_URL } from "../../config/env";
import { getMediaUrl } from "../../shared/media/mediaUrl";
import { useAuth } from "../../features/auth/hooks/useAuth";
import { useToast } from "../../components/feedback/Toast";
import { ROUTES } from "../../config/routes";
import { ConfirmModal } from "../../utils/confirmModal";
import { ListingHero } from "../../components/common/ListingHero";
import { UnifiedSearchBar, type SearchFieldConfig } from "../../components/common/UnifiedSearchBar";
import { ListingCategoryTabs } from "../../components/common/ListingCategoryTabs";
import {
  ListingActiveFiltersBar,
  ListingEmptyState,
  type ActiveFilterChip,
  type SuggestedCategoryPill,
} from "../../components/common/ListingEmptyState";
import { ListingSkeletonGrid } from "../../components/common/ListingSkeletonGrid";
import { CustomSelect } from "../../components/common/CustomSelect";
import { ServiceDatePicker } from "../../components/common/ServiceDatePicker";
import {
  formatCampaignPercent,
  formatCampaignRange,
  isSurchargeCampaign,
  type PricingCampaign,
} from "../../shared/pricing/campaignPricing";

import { VisualSearchModal } from "../../features/rentals/visual-search/VisualSearchModal";
import { categoryService } from "../../features/categories/services/categoryService";
import type { Category } from "../../features/categories/types";
import "./AoDaiListingPage.css";

const DEFAULT_AODAI_IMAGE = "https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b?auto=format&fit=crop&w=600&q=80";

const getImageUrl = (url?: string) => {
  if (!url) {
    return DEFAULT_AODAI_IMAGE;
  }
  if (url.includes("/public-media/legacy/")) {
    const parts = url.split("/public-media/legacy/");
    const filename = parts[parts.length - 1];
    return `${API_BASE_URL}/uploads/${filename}`;
  }
  return getMediaUrl(url) || DEFAULT_AODAI_IMAGE;
};

interface ProductFromDb {
  _id: string;
  name: string;
  basePrice: number;
  depositAmount?: number;
  images: string[];
  sizes: string[];
  colors: string[];
  materials?: string[];
  status?: string;
  style?: string;
  rating?: {
    averageRating: number;
    totalReviews: number;
  };
  providerId?: string | {
    _id?: string;
    businessName?: string;
    brandName?: string;
    city?: string;
    address?: { city?: string };
  };
  badges?: Array<{ code: string; label: string; tone?: string }>;
  activeCampaign?: (PricingCampaign & { occasion: string }) | null;
  discountedPrice?: number;
  recommendation?: {
    score: number;
    matchPercent: number;
    reasons: string[];
  };
}

interface FavoriteEntry {
  targetType: string;
  targetId: string | { toString(): string };
}

interface ProductPageResponse {
  data: ProductFromDb[];
  meta: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    totalCandidates?: number;
    eligibleCandidates?: number;
    personalized?: boolean;
  };
}

interface AoDaiCatalogStats {
  productCount: number;
  storeCount: number;
  averageRating: number | null;
  ratedProductCount: number;
}

interface AodaiCategoryOption {
  id: string;
  name: string;
  slug: string;
  count: number;
  displayOrder?: number;
}

const COLOR_PALETTES = [
  { name: "Trắng", value: "WHITE", hex: "#FFFFFF" },
  { name: "Đỏ", value: "RED", hex: "#C43C4B" },
  { name: "Hồng", value: "PINK", hex: "#E7A1B3" },
  { name: "Xanh", value: "BLUE", hex: "#4E7FA8" },
  { name: "Nâu", value: "BROWN", hex: "#6A4132" },
  { name: "Đen", value: "BLACK", hex: "#232122" },
];

const SIZE_OPTIONS = ["S", "M", "L", "XL", "Free"];

const AODAI_CATEGORY_TABS = [
  { id: 'all', label: 'Tất cả mẫu' },
  { id: 'female', label: 'Áo dài Nữ' },
  { id: 'male', label: 'Áo dài Nam' },
  { id: 'couple', label: 'Cặp đôi' },
  { id: 'ancient', label: 'Cổ phục / Nhật Bình' },
  { id: 'yearbook', label: 'Kỷ yếu / Sự kiện' },
];

export const AoDaiListingPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const categoryId = searchParams.get("categoryId") || "";
  const toast = useToast();
  const { user, toggleFavorite: apiToggleFavorite } = useAuth();

  // Data states
  const [products, setProducts] = useState<ProductFromDb[]>([]);
  const [fallbackProducts, setFallbackProducts] = useState<ProductFromDb[]>([]);
  const [isFallbackLoading, setIsFallbackLoading] = useState<boolean>(false);
  const fallbackLoadedRef = useRef<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState<number>(0);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [catalogStats, setCatalogStats] = useState<AoDaiCatalogStats | null>(null);
  const [serverTotalPages, setServerTotalPages] = useState<number>(1);
  const [personalizedTotalCandidates, setPersonalizedTotalCandidates] = useState<number | null>(null);
  const [aodaiCategories, setAodaiCategories] = useState<AodaiCategoryOption[]>([]);

  useEffect(() => {
    let active = true;
    httpClient
      .get<AoDaiCatalogStats>('/products/aodai-stats')
      .then((data) => {
        if (active) setCatalogStats(data);
      })
      .catch(() => {
        // The product list remains usable when an older API is deployed. Do
        // not synthesize marketplace figures from only the visible page.
        if (active) setCatalogStats(null);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const loadCategoriesAndFacets = async () => {
      try {
        const [catsRes, facetsRes] = await Promise.allSettled([
          categoryService.getPublic({ type: 'AODAI_CATEGORY', status: 'ACTIVE', limit: 100 }),
          httpClient.get<{ categoryCounts?: Array<{ categoryId: string; count: number }> }>('/products/facets'),
        ]);
        if (!active) return;

        const cats =
          catsRes.status === 'fulfilled' && Array.isArray(catsRes.value)
            ? catsRes.value
            : [];
        const counts =
          facetsRes.status === 'fulfilled' && Array.isArray(facetsRes.value?.categoryCounts)
            ? facetsRes.value.categoryCounts
            : [];

        const countMap = new Map<string, number>();
        for (const item of counts) {
          if (item?.categoryId) {
            countMap.set(item.categoryId, item.count || 0);
          }
        }

        const mapped: AodaiCategoryOption[] = cats
          .map((cat: Category) => ({
            id: cat.id,
            name: cat.name,
            slug: (cat.slug || '').toLowerCase(),
            count: countMap.get(cat.id) ?? 0,
            displayOrder: cat.displayOrder,
          }))
          .sort((a, b) => {
            const orderDiff = (a.displayOrder ?? 999) - (b.displayOrder ?? 999);
            return orderDiff !== 0 ? orderDiff : b.count - a.count;
          });

        setAodaiCategories(mapped);
      } catch {
        if (active) setAodaiCategories([]);
      }
    };

    void loadCategoriesAndFacets();
    return () => {
      active = false;
    };
  }, []);

  // Map concept param from Landing Page to Category Tab
  const getInitialTab = (): string => {
    if (searchParams.get("categoryId")) return "all";
    const concept = searchParams.get("concept");
    if (concept === 'ky-yeu') return 'yearbook';
    if (concept === 'cap-doi') return 'couple';
    if (concept === 'cuoi') return 'ancient';
    const tab = searchParams.get("tab");
    if (tab === 'Nữ') return 'female';
    if (tab === 'Nam') return 'male';
    if (tab === 'Cặp đôi') return 'couple';
    if (tab === 'Cổ phục') return 'ancient';
    if (tab === 'Kỷ yếu') return 'yearbook';
    return tab || "all";
  };

  const initialLocation = searchParams.get("location") || searchParams.get("providerLocation") || "";
  const initialDate = searchParams.get("date") || "";

  // Quick category tab
  const [activeTab, setActiveTab] = useState<string>(getInitialTab);

  // Search Bar state
  const [searchTerm, setSearchTerm] = useState<string>(
    searchParams.get("q") || searchParams.get("search") || ""
  );
  const [debouncedSearchTerm, setDebouncedSearchTerm] = useState(searchTerm);
  const [searchLocation, setSearchLocation] = useState<string>(initialLocation === 'all' ? '' : initialLocation);
  const [rentalType, setRentalType] = useState<string>("Theo ngày");
  const [isVisualSearchOpen, setIsVisualSearchOpen] = useState(false);
  const [rentalDate, setRentalDate] = useState<string>(initialDate);
  const [selectedSearchSize, setSelectedSearchSize] = useState<string>("");

  // Debounce search term 300ms
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearchTerm(searchTerm);
    }, 300);
    return () => clearTimeout(handler);
  }, [searchTerm]);

  // Sync debounced search to URL params and reset page
  useEffect(() => {
    const currentQ = searchParams.get("q") || searchParams.get("search") || "";
    if (debouncedSearchTerm.trim() !== currentQ.trim()) {
      const params = new URLSearchParams(searchParams);
      if (debouncedSearchTerm.trim()) {
        params.set("q", debouncedSearchTerm.trim());
      } else {
        params.delete("q");
        params.delete("search");
      }
      setSearchParams(params, { replace: true });
      setCurrentPage(1);
    }
  }, [debouncedSearchTerm]);

  // Sync state when URL search params change
  useEffect(() => {
    const qParam = searchParams.get("q") || searchParams.get("search");
    if (qParam !== null && qParam !== undefined && qParam !== searchTerm) {
      setSearchTerm(qParam);
    }
    const loc = searchParams.get("location") || searchParams.get("providerLocation");
    if (loc !== null && loc !== undefined) {
      setSearchLocation(loc === 'all' ? '' : loc);
    }
    const d = searchParams.get("date");
    if (d) {
      setRentalDate(d);
    }
    const urlCategoryId = searchParams.get("categoryId");
    const concept = searchParams.get("concept");
    if (urlCategoryId) {
      setActiveTab('all');
    } else if (concept === 'ky-yeu') {
      const matchedKyYeu = aodaiCategories.find((c) => c.slug === 'ao-dai-ky-yeu');
      if (matchedKyYeu) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('categoryId', matchedKyYeu.id);
        nextParams.delete('concept');
        setSearchParams(nextParams, { replace: true });
        setActiveTab('all');
      } else {
        setActiveTab('yearbook');
      }
    } else if (concept === 'cap-doi') {
      setActiveTab('couple');
    } else if (concept === 'cuoi') {
      const matchedCuoi = aodaiCategories.find((c) => c.slug === 'ao-dai-cuoi');
      if (matchedCuoi) {
        const nextParams = new URLSearchParams(searchParams);
        nextParams.set('categoryId', matchedCuoi.id);
        nextParams.delete('concept');
        setSearchParams(nextParams, { replace: true });
        setActiveTab('all');
      } else {
        setActiveTab('ancient');
      }
    } else if (searchParams.get("tab")) {
      const tab = searchParams.get("tab")!;
      if (tab === 'Nữ') setActiveTab('female');
      else if (tab === 'Nam') setActiveTab('male');
      else if (tab === 'Cặp đôi') setActiveTab('couple');
      else if (tab === 'Cổ phục') setActiveTab('ancient');
      else if (tab === 'Kỷ yếu') setActiveTab('yearbook');
      else setActiveTab(tab);
    }
  }, [searchParams, aodaiCategories]);

  // Sidebar Filter states
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [selectedSizes, setSelectedSizes] = useState<string[]>([]);
  const [selectedColors, setSelectedColors] = useState<string[]>([]);
  const [maxPrice, setMaxPrice] = useState<number>(2000000);
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>([]);

  // Sorting and Pagination
  const [sortOption, setSortOption] = useState<string>("recommended");
  const [currentPage, setCurrentPage] = useState<number>(1);
  const ITEMS_PER_PAGE = 9;
  const [debouncedMaxPrice, setDebouncedMaxPrice] = useState(maxPrice);
  const [isPersonalizedFilterActive, setIsPersonalizedFilterActive] = useState<boolean>(true);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    type: true,
    size: true,
    color: true,
    price: true,
    amenities: false,
  });

  const toggleSection = (section: string) => {
    setOpenSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  // Onboarding user preferences extraction
  const userPreferences = user?.preferences;
  const userHasOnboarding = Boolean(user?.hasCompletedOnboarding && userPreferences);
  const userPrefSize = (userPreferences?.sizeInfo?.preferredSize || '').toUpperCase();
  const userPrefRawColor = userPreferences?.favoriteColors?.[0] || '';
  const userPrefRawStyle = userPreferences?.preferredAoDaiStyles?.[0] || '';
  const userPrefRawOccasion = userPreferences?.preferredOccasions?.[0] || '';

  const formatColorName = (val?: string) => {
    if (!val) return '';
    const map: Record<string, string> = {
      RED_GOLD: 'Đỏ · Vàng',
      PASTEL: 'Pastel nhẹ',
      DARK: 'Tông trầm',
      COLORFUL: 'Rực rỡ',
      WHITE: 'Trắng',
      RED: 'Đỏ',
      PINK: 'Hồng',
      BLUE: 'Xanh',
      BLACK: 'Đen',
    };
    return map[val.toUpperCase()] || val;
  };

  const formatStyleName = (val?: string) => {
    if (!val) return '';
    const map: Record<string, string> = {
      TRADITIONAL: 'Truyền thống',
      MODERN: 'Cách tân',
      EDGY: 'Phá cách',
    };
    return map[val.toUpperCase()] || val;
  };

  const formatOccasionName = (val?: string) => {
    if (!val) return '';
    const map: Record<string, string> = {
      GRADUATION: 'Kỷ yếu',
      WEDDING: 'Cưới hỏi',
      FESTIVAL: 'Lễ hội',
      EVENT: 'Sự kiện',
    };
    return map[val.toUpperCase()] || val;
  };

  const isPersonalizedRanking =
    isPersonalizedFilterActive &&
    sortOption === 'recommended' &&
    Boolean(user?.id) &&
    userHasOnboarding;

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedMaxPrice(maxPrice), 250);
    return () => window.clearTimeout(timer);
  }, [maxPrice]);

  // Favorites
  const [favorites, setFavorites] = useState<string[]>([]);

  // Sync favorites with user context
  useEffect(() => {
    if (user?.favorites) {
      const favIds = (user.favorites as FavoriteEntry[])
        .filter(
          (f) => f.targetType === "PRODUCT" || f.targetType === "Product"
        )
        .map((f) => f.targetId.toString());
      // Mirror favorites from the authenticated user context into editable UI state.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setFavorites(favIds);
    } else {
      setFavorites([]);
    }
  }, [user]);

  // Server-side listing request.
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const fetchPage = async () => {
      try {
        setLoading(true);
        setFetchError(null);
        const params = new URLSearchParams();
        if (debouncedMaxPrice < 2000000) {
          params.append('maxPrice', debouncedMaxPrice.toString());
        }
        if (selectedColors.length > 0) {
          params.append('colors', selectedColors.join(','));
        }
        const sizes = [...new Set([
          ...selectedSizes,
          ...(selectedSearchSize ? [selectedSearchSize] : []),
        ])];
        if (sizes.length > 0) {
          params.append('sizes', sizes.join(','));
        }
        if (categoryId) {
          params.append('categoryId', categoryId);
        }
        if (searchLocation) {
          params.append('providerLocation', searchLocation);
        }
        const sDate = searchParams.get('startDate') || rentalDate;
        const eDate = searchParams.get('endDate');
        const rType = searchParams.get('rentalType');
        if (sDate) params.append('startDate', sDate);
        if (eDate) params.append('endDate', eDate);
        if (rType) params.append('rentalType', rType);
        if (debouncedSearchTerm.trim()) {
          params.append('search', debouncedSearchTerm.trim());
        }
        const productTypes = selectedTypes.length > 0
          ? selectedTypes
          : activeTab !== 'all'
            ? [activeTab]
            : [];
        if (productTypes.length > 0) {
          params.append('types', productTypes.join(','));
        }
        params.append('page', currentPage.toString());
        params.append('limit', ITEMS_PER_PAGE.toString());
        const usePersonalizedRanking =
          isPersonalizedFilterActive &&
          sortOption === 'recommended' &&
          Boolean(user?.id) &&
          userHasOnboarding;
        if (!usePersonalizedRanking) {
          params.append(
            'sort',
            sortOption === 'price-asc'
              ? 'price_asc'
              : sortOption === 'price-desc'
                ? 'price_desc'
                : sortOption === 'rating'
                  ? 'rating_desc'
                  : 'newest',
          );
        }
        const response = await httpClient.get<ProductPageResponse>(
          `${usePersonalizedRanking ? '/products/personalized' : '/products'}?${params.toString()}`,
          { signal: controller.signal },
        );
        if (active) {
          const items = response?.data || [];
          setProducts(items);
          setTotalCount(response?.meta?.total || 0);
          setServerTotalPages(response?.meta?.totalPages || 1);
          setPersonalizedTotalCandidates(
            usePersonalizedRanking && typeof response?.meta?.totalCandidates === 'number'
              ? response.meta.totalCandidates
              : null,
          );
          const isUnfilteredQuery =
            activeTab === 'all'
            && !debouncedSearchTerm.trim()
            && !searchLocation
            && selectedTypes.length === 0
            && sizes.length === 0
            && selectedColors.length === 0
            && debouncedMaxPrice >= 2000000
            && !sDate
            && !categoryId;
          if (isUnfilteredQuery && items.length > 0) {
            setFallbackProducts(items.slice(0, 3));
            fallbackLoadedRef.current = true;
          }
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          console.error('Product page request failed:', err);
          if (active) {
            setFetchError(
              err instanceof Error ? err.message : 'Không thể kết nối máy chủ. Vui lòng thử lại.',
            );
          }
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void fetchPage();
    return () => {
      active = false;
      controller.abort();
    };
  }, [
    categoryId,
    debouncedMaxPrice,
    debouncedSearchTerm,
    selectedColors,
    selectedSizes,
    selectedSearchSize,
    searchLocation,
    selectedTypes,
    activeTab,
    currentPage,
    sortOption,
    user?.id,
    isPersonalizedFilterActive,
    userHasOnboarding,
    rentalDate,
    searchParams,
    retryTick,
  ]);

  // 1. Dynamic statistics computed directly from live product data
  const stats = useMemo(() => {
    let female = 0;
    let male = 0;
    let couple = 0;
    let yearbook = 0;
    let wedding = 0;

    for (const p of products) {
      const name = (p.name || "").toLowerCase();
      if (name.includes("nam")) {
        male++;
      } else if (name.includes("đôi") || name.includes("cặp")) {
        couple++;
      } else {
        female++;
      }

      if (name.includes("kỷ yếu") || name.includes("học sinh") || name.includes("sinh viên")) {
        yearbook++;
      }
      if (name.includes("cưới") || name.includes("hỷ") || name.includes("dâu") || name.includes("rể")) {
        wedding++;
      }
    }

    return {
      female,
      male,
      couple,
      yearbook,
      wedding,
    };
  }, [products]);


  // 3. Featured campaign for the promo strip — chỉ chiến dịch giảm giá; phụ thu hiện trên thẻ sản phẩm.
  const featuredCampaignProduct = useMemo(
    () => products.find((p) => p.activeCampaign && !isSurchargeCampaign(p.activeCampaign)) || null,
    [products],
  );
  const featuredCampaign = featuredCampaignProduct?.activeCampaign || null;
  // "Xem chi tiết" opens the store running the campaign (there is no /promotions page).
  const featuredCampaignStoreId = (() => {
    const pid = featuredCampaignProduct?.providerId;
    return typeof pid === "object" && pid ? pid._id : pid || null;
  })();

  // Products are already filtered, sorted, and paginated by the API.

  // Pagination calculation
  const totalPages = serverTotalPages;
  const paginatedProducts = products;

  // Handlers
  const handleToggleType = (type: string) => {
    setSelectedTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
    setCurrentPage(1);
  };

  const handleToggleSize = (size: string) => {
    setSelectedSizes((prev) =>
      prev.includes(size) ? prev.filter((s) => s !== size) : [...prev, size]
    );
    setCurrentPage(1);
  };

  const handleToggleColor = (color: string) => {
    setSelectedColors((prev) =>
      prev.includes(color) ? prev.filter((c) => c !== color) : [...prev, color]
    );
    setCurrentPage(1);
  };

  const handleToggleAmenity = (amenity: string) => {
    setSelectedAmenities((prev) =>
      prev.includes(amenity)
        ? prev.filter((a) => a !== amenity)
        : [...prev, amenity]
    );
  };

  const handleClearAll = () => {
    setActiveTab("all");
    setSelectedTypes([]);
    setSelectedSizes([]);
    setSelectedColors([]);
    setMaxPrice(2000000);
    setSelectedAmenities([]);
    setSearchLocation("");
    setSelectedSearchSize("");
    setRentalType("Theo ngày");
    setRentalDate("");
    setSearchTerm("");
    setDebouncedSearchTerm("");
    setCurrentPage(1);
    const params = new URLSearchParams(searchParams);
    [
      "q",
      "search",
      "categoryId",
      "location",
      "providerLocation",
      "date",
      "startDate",
      "endDate",
      "rentalType",
      "startTime",
      "endTime",
      "timeSlot",
      "concept",
      "tab",
    ].forEach((key) => params.delete(key));
    setSearchParams(params, { replace: true });
  };

  const hasActiveFilters = Boolean(
    activeTab !== "all"
      || debouncedSearchTerm.trim()
      || searchLocation
      || selectedTypes.length > 0
      || selectedSizes.length > 0
      || selectedSearchSize
      || selectedColors.length > 0
      || maxPrice < 2000000
      || selectedAmenities.length > 0
      || rentalType !== "Theo ngày"
      || rentalDate
      || searchParams.get("startDate")
      || categoryId,
  );

  // Fetch top 3 unfiltered products on demand when filters produce 0 results.
  useEffect(() => {
    if (loading || fetchError || products.length > 0 || !hasActiveFilters || fallbackLoadedRef.current) {
      return;
    }
    const controller = new AbortController();
    const loadFallback = async () => {
      setIsFallbackLoading(true);
      try {
        const res = await httpClient.get<ProductPageResponse>(
          "/products?page=1&limit=3&sort=rating_desc",
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) {
          setFallbackProducts((res?.data || []).slice(0, 3));
          fallbackLoadedRef.current = true;
        }
      } catch {
        // Fallback picks are optional; ignore errors cleanly.
      } finally {
        if (!controller.signal.aborted) {
          setIsFallbackLoading(false);
        }
      }
    };
    void loadFallback();
    return () => controller.abort();
  }, [loading, fetchError, products.length, hasActiveFilters]);

  const handleToggleFavorite = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) {
      const result = await ConfirmModal.requireAuth(
        "Yêu cầu đăng nhập",
        "Vui lòng đăng nhập để lưu sản phẩm Áo Dài yêu thích!",
        { confirmButtonText: "Đăng nhập ngay" }
      );
      if (result.isConfirmed) {
        navigate("/auth/login");
      }
      return;
    }
    try {
      const isAlready = favorites.includes(id);
      await apiToggleFavorite("PRODUCT", id);
      if (isAlready) {
        toast.success("Đã xóa khỏi danh sách yêu thích!");
      } else {
        toast.success("Đã thêm vào danh sách yêu thích!");
      }
    } catch {
      toast.error("Không thể cập nhật danh sách yêu thích.");
    }
  };

  // Helper for card badge - only status/highlight badges, not categories
  const getCardBadge = (product: ProductFromDb, index: number) => {
    if (product.activeCampaign) {
      return formatCampaignPercent(product.activeCampaign);
    }
    if (product.badges && product.badges.length > 0) {
      const label = product.badges[0].label;
      if (!["KỶ YẾU", "NAM", "CẶP ĐÔI", "ĐÔI"].includes(label.toUpperCase())) {
        return label;
      }
    }
    if (index === 0) return "Bán chạy";
    if (index === 1) return "Yêu thích";
    if (index === 2) return "Mới";
    return null;
  };

  const visibleAodaiCategories = useMemo(() => {
    const hasPositive = aodaiCategories.some((c) => c.count > 0);
    return hasPositive
      ? aodaiCategories.filter((c) => c.count > 0 || c.id === categoryId)
      : aodaiCategories;
  }, [aodaiCategories, categoryId]);

  const totalFacetCount = useMemo(
    () => aodaiCategories.reduce((sum, c) => sum + c.count, 0),
    [aodaiCategories],
  );

  const aodaiCategoryTabs = useMemo(() => {
    if (visibleAodaiCategories.length > 0) {
      return [
        {
          id: 'all',
          label: 'Tất cả mẫu',
          ...(totalFacetCount > 0 ? { count: totalFacetCount } : {}),
        },
        ...visibleAodaiCategories.map((cat) => ({
          id: `cat:${cat.id}`,
          label: cat.name,
          count: cat.count,
        })),
      ];
    }
    return AODAI_CATEGORY_TABS;
  }, [visibleAodaiCategories, totalFacetCount]);

  const resolvedActiveCategoryTab =
    visibleAodaiCategories.length > 0
      ? categoryId
        ? `cat:${categoryId}`
        : 'all'
      : activeTab;

  const activeFilterChips: ActiveFilterChip[] = (() => {
    const chips: ActiveFilterChip[] = [];
    const typeLabels: Record<string, string> = {
      female: 'Áo dài Nữ',
      male: 'Áo dài Nam',
      couple: 'Áo dài Cặp đôi',
      ancient: 'Cổ phục / Nhật Bình',
      yearbook: 'Kỷ yếu / Sự kiện',
    };

    if (debouncedSearchTerm.trim()) {
      chips.push({
        id: 'search',
        label: `Từ khóa: "${debouncedSearchTerm.trim()}"`,
        onRemove: () => {
          setSearchTerm('');
          setDebouncedSearchTerm('');
          const params = new URLSearchParams(searchParams);
          params.delete('q');
          params.delete('search');
          setSearchParams(params, { replace: true });
          setCurrentPage(1);
        },
      });
    }
    if (activeTab !== 'all') {
      chips.push({
        id: 'tab',
        label: typeLabels[activeTab] || activeTab,
        onRemove: () => {
          setActiveTab('all');
          const params = new URLSearchParams(searchParams);
          params.delete('tab');
          params.delete('concept');
          setSearchParams(params, { replace: true });
          setCurrentPage(1);
        },
      });
    }
    selectedTypes.forEach((t) => {
      chips.push({
        id: `type-${t}`,
        label: typeLabels[t] || t,
        onRemove: () => handleToggleType(t),
      });
    });
    if (searchLocation) {
      chips.push({
        id: 'location',
        label: `Khu vực: ${searchLocation}`,
        onRemove: () => {
          setSearchLocation('');
          const params = new URLSearchParams(searchParams);
          params.delete('location');
          params.delete('providerLocation');
          setSearchParams(params, { replace: true });
          setCurrentPage(1);
        },
      });
    }
    if (rentalType !== 'Theo ngày') {
      chips.push({
        id: 'rentalType',
        label: rentalType,
        onRemove: () => setRentalType('Theo ngày'),
      });
    }
    const activeStartDate = searchParams.get('startDate') || rentalDate;
    if (activeStartDate) {
      chips.push({
        id: 'date',
        label: `Ngày thuê: ${activeStartDate}`,
        onRemove: () => {
          setRentalDate('');
          const params = new URLSearchParams(searchParams);
          params.delete('date');
          params.delete('startDate');
          params.delete('endDate');
          params.delete('rentalType');
          setSearchParams(params, { replace: true });
          setCurrentPage(1);
        },
      });
    }
    if (selectedSearchSize) {
      chips.push({
        id: 'searchSize',
        label: `Size ${selectedSearchSize}`,
        onRemove: () => {
          setSelectedSearchSize('');
          setCurrentPage(1);
        },
      });
    }
    selectedSizes.forEach((s) => {
      if (s === selectedSearchSize) return;
      chips.push({
        id: `size-${s}`,
        label: `Size ${s}`,
        onRemove: () => handleToggleSize(s),
      });
    });
    selectedColors.forEach((c) => {
      chips.push({
        id: `color-${c}`,
        label: `Màu ${COLOR_PALETTES.find((cp) => cp.value === c)?.name || c}`,
        onRemove: () => handleToggleColor(c),
      });
    });
    if (maxPrice < 2000000) {
      chips.push({
        id: 'maxPrice',
        label: `Giá ≤ ${maxPrice.toLocaleString('vi-VN')}đ`,
        onRemove: () => {
          setMaxPrice(2000000);
          setCurrentPage(1);
        },
      });
    }
    selectedAmenities.forEach((a) => {
      chips.push({
        id: `amenity-${a}`,
        label: a,
        onRemove: () => handleToggleAmenity(a),
      });
    });
    if (categoryId) {
      const matchedCat = aodaiCategories.find((c) => c.id === categoryId);
      chips.push({
        id: 'categoryId',
        label: matchedCat ? `Danh mục: ${matchedCat.name}` : 'Danh mục đang chọn',
        onRemove: () => {
          const params = new URLSearchParams(searchParams);
          params.delete('categoryId');
          setSearchParams(params, { replace: true });
          setCurrentPage(1);
        },
      });
    }
    return chips;
  })();

  const suggestedAoDaiCategories: SuggestedCategoryPill[] =
    visibleAodaiCategories.length > 0
      ? visibleAodaiCategories
          .filter((c) => c.count > 0 && c.id !== categoryId)
          .slice(0, 4)
          .map((c) => ({
            id: c.id,
            label: c.name,
            count: c.count,
            onSelect: () => {
              setSelectedTypes([]);
              setSelectedSizes([]);
              setSelectedColors([]);
              setMaxPrice(2000000);
              setSelectedAmenities([]);
              setSearchLocation('');
              setSelectedSearchSize('');
              setRentalType('Theo ngày');
              setRentalDate('');
              setSearchTerm('');
              setDebouncedSearchTerm('');
              setActiveTab('all');
              setCurrentPage(1);
              setSearchParams({ categoryId: c.id }, { replace: true });
            },
          }))
      : AODAI_CATEGORY_TABS
          .filter((t) => t.id !== activeTab)
          .slice(0, 4)
          .map((t) => ({
            id: t.id,
            label: t.label,
            onSelect: () => {
              handleClearAll();
              setActiveTab(t.id);
            },
          }));

  const renderProductCard = (product: ProductFromDb, index: number) => {
    const isFavorited = favorites.includes(product._id);
    const badgeText = getCardBadge(product, index);
    const provider =
      typeof product.providerId === "object"
        ? product.providerId
        : undefined;
    const storeName =
      provider?.businessName ||
      provider?.brandName ||
      "TÀGO ÁO DÀI";
    const city =
      provider?.address?.city ||
      provider?.city ||
      "Huế";
    const providerId = provider?._id || (typeof product.providerId === "string" ? product.providerId : undefined);
    const currentPrice = product.basePrice;

    return (
      <article
        key={product._id}
        className="lume-product-card"
        onClick={() => navigate(`/rentals/${product._id}`)}
      >
        <div className="lume-card-image-wrap">
          {badgeText && (
            <span className="lume-card-badge">{badgeText}</span>
          )}

          <button
            type="button"
            className={`lume-fav-btn ${isFavorited ? "is-favorited" : ""}`}
            aria-label="Yêu thích"
            onClick={(e) => handleToggleFavorite(product._id, e)}
          >
            <Heart
              size={16}
              fill={isFavorited ? "#8E1B2E" : "none"}
              color="#8E1B2E"
            />
          </button>

          <div className="lume-card-arch">
            <img
              src={getImageUrl(product.images?.[0])}
              alt={product.name}
              className="lume-card-img"
              loading="lazy"
              onError={(e) => {
                e.currentTarget.onerror = null;
                e.currentTarget.src = DEFAULT_AODAI_IMAGE;
              }}
            />
          </div>
        </div>

        <div className="lume-card-body">
          <div className="lume-card-brand-bar">
            {providerId ? (
              <button
                type="button"
                className="lume-brand-link-btn group/brand"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/stores/${providerId}`);
                }}
                title={`Ghé thăm gian hàng ${storeName}`}
                style={{
                  background: 'transparent',
                  border: 'none',
                  padding: 0,
                  margin: 0,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  cursor: 'pointer',
                  textAlign: 'left',
                  maxWidth: '100%',
                }}
              >
                <span className="lume-brand-name group-hover/brand:underline group-hover/brand:text-[#8E1B2E] transition-colors" title={storeName}>
                  {storeName}
                </span>
                <span className="lume-verified-badge" title="Cửa hàng đã xác minh">
                  <Check size={10} /> Đã xác minh
                </span>
              </button>
            ) : (
              <>
                <span className="lume-brand-name" title={storeName}>
                  {storeName}
                </span>
                <span className="lume-verified-badge" title="Cửa hàng đã xác minh">
                  <Check size={10} /> Đã xác minh
                </span>
              </>
            )}
          </div>

          <h3 className="lume-card-title" title={product.name}>
            {product.name}
          </h3>

          <div className="lume-card-price-row">
            <span className="lume-price-amount">
              {currentPrice.toLocaleString("vi-VN")}đ
            </span>
            <span className="lume-price-unit">/ ngày</span>
            {product.activeCampaign && (
              <span className="lume-price-unit">
                · {formatCampaignPercent(product.activeCampaign)} ngày {formatCampaignRange(product.activeCampaign)}
              </span>
            )}
          </div>

          {product.recommendation && (
            <div
              className="lume-card-match-pill"
              title={product.recommendation.reasons?.join(' · ') || 'Gợi ý cho bạn'}
            >
              <Sparkles size={11} className="lume-match-sparkle" />
              <span>
                {product.recommendation.reasons?.[0]
                  ? product.recommendation.reasons[0]
                  : `Phù hợp ${product.recommendation.matchPercent}%`}
              </span>
            </div>
          )}

          <div className="lume-card-location-row">
            <MapPin size={12} className="lume-location-icon" />
            <span>{city}</span>
          </div>
        </div>
      </article>
    );
  };

  const aodaiSearchFields: SearchFieldConfig[] = [
    {
      label: 'Từ khóa',
      icon: <Search size={13} />,
      content: (
        <div className="unified-search-control">
          <input
            type="text"
            className="unified-search-input"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Tên áo, kiểu dáng..."
          />
          <button
            type="button"
            className="visual-search-trigger"
            onClick={() => setIsVisualSearchOpen(true)}
            title="Tìm bằng hình ảnh"
            aria-label="Tìm áo dài bằng hình ảnh"
          >
            <Camera size={15} />
          </button>
        </div>
      ),
    },
    {
      label: 'Khu vực',
      icon: <MapPin size={13} />,
      content: (
        <CustomSelect
          value={searchLocation}
          onChange={(val) => {
            setSearchLocation(val);
            setCurrentPage(1);
          }}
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
      label: 'Hình thức thuê',
      icon: <Tag size={13} />,
      content: (
        <CustomSelect
          value={rentalType}
          onChange={(val) => setRentalType(val)}
          options={[
            { value: 'Theo ngày', label: 'Theo ngày' },
            { value: 'Theo giờ', label: 'Theo giờ' },
            { value: 'Theo sự kiện', label: 'Theo sự kiện' },
          ]}
        />
      ),
    },
    {
      label: 'Ngày nhận - trả',
      icon: <Calendar size={13} />,
      content: (
        <ServiceDatePicker
          serviceType="aodai"
          value={{
            rentalType: searchParams.get('rentalType') === 'HOURLY' ? 'HOURLY' : 'DAILY',
            startDate: searchParams.get('startDate') || rentalDate,
            endDate: searchParams.get('endDate') || rentalDate,
            singleDate: searchParams.get('startDate') || rentalDate,
            startTime: searchParams.get('startTime') || '08:00',
            endTime: searchParams.get('endTime') || '11:00',
            timeSlot: searchParams.get('timeSlot') || '08:00 - 11:00',
          }}
          onChange={(val) => {
            const params = new URLSearchParams(searchParams);
            if (val.rentalType === 'DAILY') {
              if (val.startDate) {
                params.set('startDate', val.startDate);
                params.set('date', val.startDate);
                setRentalDate(val.startDate);
              }
              if (val.endDate) params.set('endDate', val.endDate);
              params.set('rentalType', 'DAILY');
            } else {
              const d = val.singleDate || val.startDate;
              if (d) {
                params.set('date', d);
                params.set('startDate', d);
                setRentalDate(d);
              }
              if (val.startTime) params.set('startTime', val.startTime);
              if (val.endTime) params.set('endTime', val.endTime);
              params.set('rentalType', 'HOURLY');
            }
            setSearchParams(params, { replace: true });
          }}
        />
      ),
    },
    {
      label: 'Size',
      icon: <Layers size={13} />,
      content: (
        <CustomSelect
          value={selectedSearchSize}
          onChange={(val) => {
            setSelectedSearchSize(val);
            setCurrentPage(1);
          }}
          options={[
            { value: '', label: 'Tất cả size' },
            { value: 'S', label: 'Size S' },
            { value: 'M', label: 'Size M' },
            { value: 'L', label: 'Size L' },
            { value: 'XL', label: 'Size XL' },
            { value: 'Free', label: 'Size Free' },
          ]}
        />
      ),
    },
  ];

  return (
    <div className="unified-listing-page">
      <div className="unified-listing-container">
        {/* 1. Unified Hero */}
        <ListingHero
          placement="AODAI"
          breadcrumbs={[
            { label: 'Trang chủ', href: '/' },
            { label: 'Thuê áo dài' },
          ]}
          eyebrow="MẪU ÁO DÀI ĐÃ XÁC MINH"
          title="Thuê áo dài tại miền Trung"
          description="Chọn mẫu, size, hình thức thuê và thời gian nhận trả phù hợp."
          stats={[
            { value: catalogStats ? `${catalogStats.productCount}` : '—', label: 'Mẫu áo dài' },
            { value: catalogStats ? `${catalogStats.storeCount}` : '—', label: 'Cửa hàng', href: '/stores' },
            { value: catalogStats?.averageRating != null ? `${catalogStats.averageRating.toFixed(1)}★` : 'Chưa có', label: 'Đánh giá TB' },
          ]}
        />

        {/* 2. Unified Search Bar */}
        <UnifiedSearchBar
          fields={aodaiSearchFields}
          analyticsKeyword={searchTerm}
          buttonText="Tìm áo dài"
          onSubmit={(e) => {
            e.preventDefault();
            setDebouncedSearchTerm(searchTerm);
            setCurrentPage(1);
          }}
        />

        {/* 3. Quick Category Tabs */}
        <ListingCategoryTabs
          tabs={aodaiCategoryTabs}
          activeTab={resolvedActiveCategoryTab}
          onSelectTab={(tabId) => {
            const params = new URLSearchParams(searchParams);
            params.delete('tab');
            params.delete('concept');
            if (tabId === 'all') {
              params.delete('categoryId');
              setSearchParams(params, { replace: true });
              setActiveTab('all');
              setCurrentPage(1);
              return;
            }
            if (tabId.startsWith('cat:')) {
              params.set('categoryId', tabId.slice(4));
              setSearchParams(params, { replace: true });
              setActiveTab('all');
              setCurrentPage(1);
              return;
            }
            params.delete('categoryId');
            setSearchParams(params, { replace: true });
            setActiveTab(tabId);
            setCurrentPage(1);
          }}
        />

        {/* 4. Main 2-Column Section (Sidebar + Grid) */}
        <div className="unified-main-layout">
          {/* Left Column: Sidebar Filter */}
          <aside className="lume-sidebar">
            <div className="lume-sidebar-header">
              <div className="lume-sidebar-title-row">
                <h2 className="lume-sidebar-title">Bộ lọc</h2>
                <button
                  type="button"
                  className="lume-reset-btn"
                  onClick={handleClearAll}
                >
                  Xóa tất cả
                </button>
              </div>
            </div>

            {/* Compact Onboarding Profile Strip */}
            {userHasOnboarding && (
              <div className="lume-profile-strip">
                <div className="lume-profile-strip-header">
                  <span className="lume-profile-strip-title">Gợi ý theo hồ sơ</span>
                  <div className="lume-profile-strip-actions">
                    <Link
                      to={ROUTES.ONBOARDING}
                      className="lume-profile-edit-link"
                      title="Chỉnh sửa số đo & sở thích"
                    >
                      Sửa
                    </Link>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={isPersonalizedFilterActive}
                      onClick={() => {
                        setIsPersonalizedFilterActive(!isPersonalizedFilterActive);
                        setCurrentPage(1);
                      }}
                      className={`lume-profile-switch ${isPersonalizedFilterActive ? "is-active" : ""}`}
                      title="Bật/Tắt gợi ý theo hồ sơ"
                    >
                      <span className="lume-profile-switch-thumb" />
                    </button>
                  </div>
                </div>

                {isPersonalizedFilterActive && (
                  <div className="lume-profile-chips">
                    {userPrefSize && (
                      <span className="lume-profile-chip" title="Đang ưu tiên và lọc sản phẩm có size này khi bật Gợi ý theo hồ sơ">
                        <span>Size hồ sơ: {userPrefSize}</span>
                      </span>
                    )}
                    {userPrefRawColor && (
                      <span className="lume-profile-chip">
                        <span>{formatColorName(userPrefRawColor)}</span>
                      </span>
                    )}
                    {userPrefRawStyle && (
                      <span className="lume-profile-chip">
                        <span>{formatStyleName(userPrefRawStyle)}</span>
                      </span>
                    )}
                    {userPrefRawOccasion && (
                      <span className="lume-profile-chip">
                        <span>{formatOccasionName(userPrefRawOccasion)}</span>
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Accordion Section 1: Loại áo dài */}
            <div className="lume-accordion-section">
              <button
                type="button"
                className="lume-accordion-trigger"
                onClick={() => toggleSection('type')}
              >
                <span className="lume-accordion-title">Loại áo dài</span>
                <ChevronDown
                  size={15}
                  className={`lume-accordion-chevron ${openSections.type ? "is-open" : ""}`}
                />
              </button>
              {openSections.type && (
                <div className="lume-accordion-content">
                  <div className="lume-checkbox-list">
                    <label className="lume-checkbox-label">
                      <div className="lume-checkbox-left">
                        <input
                          type="checkbox"
                          checked={selectedTypes.includes("female")}
                          onChange={() => handleToggleType("female")}
                        />
                        <div className="lume-custom-checkbox">
                          {selectedTypes.includes("female") && <Check size={12} color="#FFFFFF" />}
                        </div>
                        <span>
                          Áo dài nữ <span className="lume-item-count">({stats.female})</span>
                        </span>
                      </div>
                    </label>

                    <label className="lume-checkbox-label">
                      <div className="lume-checkbox-left">
                        <input
                          type="checkbox"
                          checked={selectedTypes.includes("male")}
                          onChange={() => handleToggleType("male")}
                        />
                        <div className="lume-custom-checkbox">
                          {selectedTypes.includes("male") && <Check size={12} color="#FFFFFF" />}
                        </div>
                        <span>
                          Áo dài nam <span className="lume-item-count">({stats.male})</span>
                        </span>
                      </div>
                    </label>

                    <label className="lume-checkbox-label">
                      <div className="lume-checkbox-left">
                        <input
                          type="checkbox"
                          checked={selectedTypes.includes("couple")}
                          onChange={() => handleToggleType("couple")}
                        />
                        <div className="lume-custom-checkbox">
                          {selectedTypes.includes("couple") && <Check size={12} color="#FFFFFF" />}
                        </div>
                        <span>
                          Áo dài đôi <span className="lume-item-count">({stats.couple})</span>
                        </span>
                      </div>
                    </label>
                  </div>
                </div>
              )}
            </div>

            {/* Accordion Section 2: Kích cỡ */}
            <div className="lume-accordion-section">
              <button
                type="button"
                className="lume-accordion-trigger"
                onClick={() => toggleSection('size')}
              >
                <span className="lume-accordion-title">Kích cỡ</span>
                <ChevronDown
                  size={15}
                  className={`lume-accordion-chevron ${openSections.size ? "is-open" : ""}`}
                />
              </button>
              {openSections.size && (
                <div className="lume-accordion-content">
                  <div className="lume-size-options">
                    {SIZE_OPTIONS.map((size) => {
                      const isSelected = selectedSizes.includes(size);
                      const isUserSize = userPrefSize === size.toUpperCase();
                      return (
                        <button
                          key={size}
                          type="button"
                          className={`lume-size-btn ${isSelected ? "is-selected" : ""} ${isUserSize ? "is-user-preferred" : ""}`}
                          onClick={() => handleToggleSize(size)}
                          title={isUserSize ? "Kích cỡ đề xuất của bạn" : undefined}
                        >
                          <span>{size}</span>
                          {isUserSize && (
                            <span className="lume-size-star" title="Size đề xuất của bạn">
                              ★
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion Section 3: Màu sắc */}
            <div className="lume-accordion-section">
              <button
                type="button"
                className="lume-accordion-trigger"
                onClick={() => toggleSection('color')}
              >
                <span className="lume-accordion-title">Màu sắc</span>
                <ChevronDown
                  size={15}
                  className={`lume-accordion-chevron ${openSections.color ? "is-open" : ""}`}
                />
              </button>
              {openSections.color && (
                <div className="lume-accordion-content">
                  <div className="lume-color-options">
                    {COLOR_PALETTES.map((color) => {
                      const isSelected = selectedColors.includes(color.value);
                      return (
                        <button
                          key={color.value}
                          type="button"
                          aria-pressed={isSelected}
                          className={`lume-color-pill ${isSelected ? "is-selected" : ""}`}
                          onClick={() => handleToggleColor(color.value)}
                        >
                          <span
                            className={`lume-color-dot ${color.value === "WHITE" ? "is-light" : ""}`}
                            style={{ backgroundColor: color.hex }}
                            aria-hidden="true"
                          />
                          <span>{color.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion Section 4: Khoảng giá */}
            <div className="lume-accordion-section">
              <button
                type="button"
                className="lume-accordion-trigger"
                onClick={() => toggleSection('price')}
              >
                <span className="lume-accordion-title">Khoảng giá</span>
                <ChevronDown
                  size={15}
                  className={`lume-accordion-chevron ${openSections.price ? "is-open" : ""}`}
                />
              </button>
              {openSections.price && (
                <div className="lume-accordion-content">
                  <div className="lume-range-wrap">
                    <input
                      type="range"
                      min={50000}
                      max={2000000}
                      step={50000}
                      value={maxPrice}
                      onChange={(e) => {
                        setMaxPrice(Number(e.target.value));
                        setCurrentPage(1);
                      }}
                      className="lume-range-slider"
                    />
                    <div className="lume-range-labels">
                      <span>50k</span>
                      <span>2 triệu</span>
                    </div>
                    {maxPrice < 2000000 && (
                      <div className="lume-current-price-badge">
                        Tối đa: {maxPrice.toLocaleString("vi-VN")}đ
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Accordion Section 5: Tiện ích dịch vụ */}
            <div className="lume-accordion-section">
              <button
                type="button"
                className="lume-accordion-trigger"
                onClick={() => toggleSection('amenities')}
              >
                <span className="lume-accordion-title">Tiện ích dịch vụ</span>
                <ChevronDown
                  size={15}
                  className={`lume-accordion-chevron ${openSections.amenities ? "is-open" : ""}`}
                />
              </button>
              {openSections.amenities && (
                <div className="lume-accordion-content">
                  <div className="lume-checkbox-list">
                    <label className="lume-checkbox-label">
                      <div className="lume-checkbox-left">
                        <input
                          type="checkbox"
                          checked={selectedAmenities.includes("accessories")}
                          onChange={() => handleToggleAmenity("accessories")}
                        />
                        <div className="lume-custom-checkbox">
                          {selectedAmenities.includes("accessories") && <Check size={12} color="#FFFFFF" />}
                        </div>
                        <span>Có phụ kiện</span>
                      </div>
                    </label>

                    <label className="lume-checkbox-label">
                      <div className="lume-checkbox-left">
                        <input
                          type="checkbox"
                          checked={selectedAmenities.includes("tryOn")}
                          onChange={() => handleToggleAmenity("tryOn")}
                        />
                        <div className="lume-custom-checkbox">
                          {selectedAmenities.includes("tryOn") && <Check size={12} color="#FFFFFF" />}
                        </div>
                        <span>Được thử trước</span>
                      </div>
                    </label>

                    <label className="lume-checkbox-label">
                      <div className="lume-checkbox-left">
                        <input
                          type="checkbox"
                          checked={selectedAmenities.includes("changingRoom")}
                          onChange={() => handleToggleAmenity("changingRoom")}
                        />
                        <div className="lume-custom-checkbox">
                          {selectedAmenities.includes("changingRoom") && <Check size={12} color="#FFFFFF" />}
                        </div>
                        <span>Có phòng thay đồ</span>
                      </div>
                    </label>
                  </div>
                </div>
              )}
            </div>
          </aside>

          {/* Right Column: Listing Results */}
          <main className="lume-listing-results">
            {/* Top Results Toolbar */}
            <div className="lume-results-toolbar">
              <div className="lume-toolbar-left">
                <h2 className="lume-toolbar-title">
                  {isPersonalizedRanking
                    ? "Mẫu áo dài gợi ý cho bạn"
                    : "Mẫu áo dài cho thuê"}
                </h2>
                <div className="lume-toolbar-subtitle-row">
                  <span className="lume-toolbar-count">
                    {isPersonalizedRanking &&
                    personalizedTotalCandidates != null &&
                    personalizedTotalCandidates > totalCount &&
                    userPrefSize
                      ? `${totalCount} / ${personalizedTotalCandidates} mẫu khớp Size ${userPrefSize}`
                      : `${totalCount} mẫu phù hợp với bạn`}
                  </span>
                  {userHasOnboarding && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsPersonalizedFilterActive(!isPersonalizedFilterActive);
                        setCurrentPage(1);
                      }}
                      className="lume-toolbar-toggle-btn"
                    >
                      {isPersonalizedFilterActive && sortOption === "recommended"
                        ? "Xem toàn bộ kho"
                        : "Bật lại lọc gợi ý"}
                    </button>
                  )}
                </div>
              </div>

              <div className="lume-sort-dropdown">
                <select
                  className="lume-sort-select"
                  value={sortOption}
                  onChange={(e) => {
                    setSortOption(e.target.value);
                    setCurrentPage(1);
                  }}
                >
                  <option value="recommended">Phù hợp nhất</option>
                  <option value="price-asc">Giá tăng dần</option>
                  <option value="price-desc">Giá giảm dần</option>
                  <option value="rating">Đánh giá cao nhất</option>
                  <option value="newest">Mới nhất</option>
                </select>
                <ChevronDown size={15} className="lume-sort-icon" />
              </div>
            </div>

            {/* Active Filter Chips (only shown above grid when results exist; empty state displays them inline) */}
            {!loading && !fetchError && paginatedProducts.length > 0 && (
              <ListingActiveFiltersBar filters={activeFilterChips} onClearAll={handleClearAll} />
            )}

            {/* Promotional Banner Strip: only for a real running shop campaign (no made-up fallback offer). */}
            {featuredCampaign && (
              <div className="lume-promo-banner">
                <div className="lume-promo-left">
                  <span className="lume-promo-tag">{`Ưu đãi ${featuredCampaign.occasion}`}</span>
                  <h4 className="lume-promo-headline">
                    {`Giảm ${featuredCampaign.discountPercent}% giá thuê cho ngày thuê ${formatCampaignRange(featuredCampaign)}`}
                  </h4>
                </div>
                {featuredCampaignStoreId && (
                  <Link to={ROUTES.PROVIDER_STORE.replace(":id", featuredCampaignStoreId)} className="lume-promo-link">
                    <span>Xem chi tiết</span>
                    <ArrowRight size={14} />
                  </Link>
                )}
              </div>
            )}

            {/* Product Grid */}
            {loading ? (
              <ListingSkeletonGrid
                count={6}
                variant="aodai"
                label="Đang tải danh sách áo dài..."
              />
            ) : fetchError ? (
              <ListingEmptyState
                variant="error"
                eyebrow="KHÔNG THỂ KẾT NỐI"
                title="Không thể tải danh sách áo dài"
                description={fetchError}
                primaryAction={{
                  label: "Thử lại",
                  onClick: () => setRetryTick((t) => t + 1),
                  icon: <RotateCcw size={14} />,
                }}
              />
            ) : paginatedProducts.length === 0 ? (
              <ListingEmptyState
                icon={<Scissors size={26} />}
                eyebrow={hasActiveFilters ? "KHÔNG KHỚP BỘ LỌC" : "ĐANG CẬP NHẬT"}
                title={
                  hasActiveFilters
                    ? "Chưa tìm thấy mẫu áo dài phù hợp"
                    : "Chưa có mẫu áo dài nào trong danh mục"
                }
                description={
                  isPersonalizedRanking &&
                  personalizedTotalCandidates != null &&
                  personalizedTotalCandidates > 0 &&
                  userPrefSize
                    ? `Có ${personalizedTotalCandidates} mẫu phù hợp danh mục/bộ lọc nhưng chưa có Size ${userPrefSize} trong hồ sơ. Bấm "Xem toàn bộ kho" bên dưới để xem tất cả.`
                    : hasActiveFilters
                    ? "Hãy thử gỡ bớt một vài bộ lọc bên dưới hoặc chuyển nhanh sang bộ sưu tập khác để xem thêm mẫu."
                    : "Các cửa hàng đối tác đang cập nhật thêm bộ sưu tập áo dài mới. Bạn có thể tham khảo trước gói chụp hoặc combo ưu đãi."
                }
                activeFilters={activeFilterChips}
                primaryAction={
                  hasActiveFilters
                    ? {
                        label: "Xóa tất cả bộ lọc",
                        onClick: handleClearAll,
                        icon: <RotateCcw size={14} />,
                      }
                    : {
                        label: "Khám phá Chụp ảnh",
                        onClick: () => navigate(ROUTES.PHOTOGRAPHERS),
                        icon: <Camera size={14} />,
                      }
                }
                secondaryActions={[
                  ...(isPersonalizedRanking
                    ? [
                        {
                          label: "Xem toàn bộ kho (tắt gợi ý)",
                          onClick: () => {
                            setIsPersonalizedFilterActive(false);
                            setCurrentPage(1);
                          },
                          icon: <Sparkles size={14} />,
                        },
                      ]
                    : []),
                  {
                    label: "Xem Combo tiết kiệm",
                    onClick: () => navigate(ROUTES.COMBOS),
                    icon: <Gift size={14} />,
                  },
                ]}
                suggestedCategories={suggestedAoDaiCategories}
                suggestedCategoriesLabel="Khám phá nhanh bộ sưu tập"
                fallbackSection={
                  hasActiveFilters && (isFallbackLoading || fallbackProducts.length > 0)
                    ? {
                        title: "Gợi ý mẫu áo dài được yêu thích",
                        subtitle: "Những thiết kế nổi bật nhất khi mở rộng bộ lọc hiện tại.",
                        actionLabel: "Xem tất cả áo dài",
                        onAction: handleClearAll,
                        loading: isFallbackLoading,
                        loadingSlot: <ListingSkeletonGrid count={3} variant="aodai" />,
                        children: (
                          <div className="lume-product-grid">
                            {fallbackProducts.map((product, index) => renderProductCard(product, index))}
                          </div>
                        ),
                      }
                    : undefined
                }
              />
            ) : (
              <div className="lume-product-grid">
                {paginatedProducts.map((product, index) => renderProductCard(product, index))}
              </div>
            )}

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="lume-pagination">
                <button
                  type="button"
                  className="lume-page-btn"
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                >
                  ‹
                </button>
                {Array.from({ length: totalPages }).map((_, i) => {
                  const pageNum = i + 1;
                  return (
                    <button
                      key={pageNum}
                      type="button"
                      className={`lume-page-btn ${currentPage === pageNum ? "is-active" : ""}`}
                      onClick={() => setCurrentPage(pageNum)}
                    >
                      {pageNum}
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="lume-page-btn"
                  disabled={currentPage === totalPages}
                  onClick={() =>
                    setCurrentPage((p) => Math.min(totalPages, p + 1))
                  }
                >
                  ›
                </button>
              </div>
            )}
          </main>
        </div>
      </div>
      <VisualSearchModal
        isOpen={isVisualSearchOpen}
        onClose={() => setIsVisualSearchOpen(false)}
      />
    </div>
  );
};
