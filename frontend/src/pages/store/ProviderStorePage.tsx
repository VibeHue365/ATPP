import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import {
  Store,
  Star,
  Camera,
  Package,
  MapPin,
  Phone,
  Mail,
  Search,
  Sparkles,
  ShieldCheck,
  RotateCcw,
  Tag,
  Clock,
  Shirt,
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  Ticket,
  Copy,
  Check,
} from 'lucide-react';
import { httpClient } from '../../services/httpClient';
import { contractService, type ProviderContractPolicyVersion } from '../../services/contractService';
import { API_BASE_URL } from '../../config/env';
import { ROUTES } from '../../config/routes';
import { SmartTagList } from '../../features/smart-tagging/components/SmartTagList';
import type { PublicSmartTagBadge } from '../../features/smart-tagging/types/smartTag.types';
import { useAuth } from '../../features/auth/hooks/useAuth';
import { includesVietnamese } from '../../utils/vietnameseUtils';
import { useToast } from '../../components/feedback/Toast';
import { chatService } from '../../services/chatService';
import {
  formatCampaignPercent,
  formatCampaignRange,
  isSurchargeCampaign,
  type PricingCampaign,
} from '../../shared/pricing/campaignPricing';

const getImageUrl = (url?: string | null) => {
  if (!url) return 'https://images.unsplash.com/photo-1583391733956-3750e0ff4e8b';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:') || url.startsWith('blob:')) return url;
  if (url.includes('/public-media/legacy/')) {
    const parts = url.split('/public-media/legacy/');
    const filename = parts[parts.length - 1];
    return `${API_BASE_URL}/uploads/${filename}`;
  }
  if (url.startsWith('/uploads/') || url.startsWith('uploads/')) {
    const normalized = url.startsWith('/') ? url : `/${url}`;
    return `${API_BASE_URL}${normalized}`;
  }
  return url.startsWith('/') ? url : `/${url}`;
};

interface ProductFromDb {
  _id: string;
  name: string;
  style?: string;
  basePrice: number;
  depositAmount: number;
  images: string[];
  sizes: string[];
  colors: string[];
  materials: string[];
  status: string;
  badges?: PublicSmartTagBadge[];
  rating?: {
    averageRating: number;
    totalReviews: number;
  };
  activeCampaign?: (PricingCampaign & { occasion: string }) | null;
  discountedPrice?: number;
}

interface StoreInfo {
  _id: string;
  userId?: string;
  businessName: string;
  capabilities?: string[];
  contact?: {
    email?: string;
    phone?: string;
    website?: string;
  };
  address?: {
    addressLine?: string;
    ward?: string;
    district?: string;
    city?: string;
  };
  media?: {
    logoUrl?: string;
    coverUrl?: string;
    images?: string[];
  };
  rating?: {
    averageRating?: number;
    reviewCount?: number;
  };
  policies?: {
    cancellationPolicy?: string;
    rentalPolicy?: string;
  };
  rentalSettings?: {
    pickupLocation?: {
      addressLine?: string;
      ward?: string;
      district?: string;
      city?: string;
    };
  };
  activeCampaign?: (PricingCampaign & { occasion: string }) | null;
}

interface StoreVoucher {
  _id: string;
  code: string;
  name: string;
  description?: string | null;
  discountType: 'PERCENTAGE' | 'FIXED_AMOUNT';
  discountValue: number;
  maxDiscountAmount?: number | null;
  minOrderValue?: number;
  remainingUses?: number | null;
  usageLimitPerUser?: number | null;
  isUsedUpByUser?: boolean;
  endDate?: string;
}

const ITEMS_PER_PAGE = 12;

export const ProviderStorePage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const productsGridRef = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  const toast = useToast();

  const [store, setStore] = useState<StoreInfo | null>(null);
  const [products, setProducts] = useState<ProductFromDb[]>([]);
  const [loadingStore, setLoadingStore] = useState<boolean>(true);
  const [loadingProducts, setLoadingProducts] = useState<boolean>(true);
  const [startingChat, setStartingChat] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const handleOpenChat = async () => {
    if (!user) {
      toast.error('Vui lòng đăng nhập để trò chuyện với Shop.');
      navigate(ROUTES.LOGIN, { state: { from: location } });
      return;
    }
    const targetUserId = store?.userId || store?._id;
    if (!targetUserId) {
      toast.error('Không tìm thấy thông tin liên hệ của Shop.');
      return;
    }
    try {
      setStartingChat(true);
      const room = await chatService.getOrCreateRoom(targetUserId);
      navigate(ROUTES.CHAT, { state: { activeRoomId: room.id } });
    } catch (err: any) {
      console.error('Lỗi khởi tạo chat:', err);
      toast.error(err?.message || 'Không thể kết nối trò chuyện với Shop.');
    } finally {
      setStartingChat(false);
    }
  };

  // Filters & Pagination state
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedSize, setSelectedSize] = useState<string>('ALL');
  const [selectedColor, setSelectedColor] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'featured' | 'price-asc' | 'price-desc' | 'rating'>('featured');
  const [activeTab, setActiveTab] = useState<'products' | 'packages' | 'combos' | 'info'>('products');
  // Photography packages, portfolio and combos of this shop (the page only listed áo dài before).
  const [storePackages, setStorePackages] = useState<any[]>([]);
  const [storePortfolio, setStorePortfolio] = useState<any[]>([]);
  const [storeCombos, setStoreCombos] = useState<any[]>([]);
  // Missing or broken logo -> plain white box (no alt text, no placeholder icon).
  const [logoBroken, setLogoBroken] = useState<boolean>(false);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [approvedContractPolicy, setApprovedContractPolicy] = useState<ProviderContractPolicyVersion | null>(null);
  const [shopVouchers, setShopVouchers] = useState<StoreVoucher[]>([]);
  const [copiedVoucherId, setCopiedVoucherId] = useState<string | null>(null);

  const handleCopyShopVoucher = (voucher: StoreVoucher) => {
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(voucher.code);
    }
    setCopiedVoucherId(voucher._id);
    toast.success(`Đã sao chép mã của cửa hàng: ${voucher.code}`);
    window.setTimeout(() => setCopiedVoucherId(null), 2200);
  };

  // Load Store Info
  useEffect(() => {
    if (!id) return;
    const fetchStoreInfo = async () => {
      try {
        setLoadingStore(true);
        const [data, contractPolicy, vouchersRes] = await Promise.all([
          httpClient.get<StoreInfo>(`/products/store-info/${id}`),
          contractService.getPublicProviderApprovedPolicy(id).catch(() => null),
          httpClient
            .get<StoreVoucher[]>(`/promotions/provider-promotions/${id}`)
            .catch(() => []),
        ]);
        setStore(data);
        setApprovedContractPolicy(contractPolicy);
        setShopVouchers(Array.isArray(vouchersRes) ? vouchersRes : []);
      } catch (err: any) {
        console.error('Lỗi khi tải thông tin cửa hàng:', err);
        setError('Không thể tải thông tin gian hàng.');
      } finally {
        setLoadingStore(false);
      }
    };
    fetchStoreInfo();
  }, [id]);

  // Load Store Products (Build proper query string for httpClient fetch)
  useEffect(() => {
    if (!id) return;
    const fetchProducts = async () => {
      try {
        setLoadingProducts(true);
        const queryParams = new URLSearchParams();
        queryParams.set('providerId', id);
        
        const data = await httpClient.get<ProductFromDb[]>(`/products?${queryParams.toString()}`);
        setProducts(Array.isArray(data) ? data : []);
      } catch (err: any) {
        console.error('Lỗi khi tải sản phẩm cửa hàng:', err);
      } finally {
        setLoadingProducts(false);
      }
    };
    fetchProducts();
  }, [id]);

  // Load the shop's photography packages / portfolio and its active combos (public APIs).
  useEffect(() => {
    if (!id) return;
    let active = true;
    setLogoBroken(false);
    Promise.allSettled([
      httpClient.get<any>(`/api/photographers/${id}`),
      httpClient.get<any[]>('/combo-promotions/public'),
    ]).then(([photoRes, comboRes]) => {
      if (!active) return;
      // The photographer page 404s for a studio with no package and no approved portfolio: show nothing.
      const photographer = photoRes.status === 'fulfilled' ? photoRes.value : null;
      setStorePackages(Array.isArray(photographer?.packages) ? photographer.packages : []);
      setStorePortfolio(Array.isArray(photographer?.portfolioItems) ? photographer.portfolioItems : []);
      const combos = comboRes.status === 'fulfilled' && Array.isArray(comboRes.value) ? comboRes.value : [];
      setStoreCombos(
        combos.filter((combo: any) => String(combo?.providerId?._id ?? combo?.providerId ?? '') === id),
      );
    });
    return () => {
      active = false;
    };
  }, [id]);

  // Reset page to 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, selectedSize, selectedColor, sortBy]);

  // Extract available sizes & colors from provider's products for filtering
  const availableSizes = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => p.sizes?.forEach((s) => set.add(s.trim().toUpperCase())));
    return Array.from(set).sort();
  }, [products]);

  const availableColors = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => p.colors?.forEach((c) => set.add(c.trim().toUpperCase())));
    return Array.from(set).sort();
  }, [products]);

  // Filter & Sort Products
  const filteredProducts = useMemo(() => {
    return products
      .filter((p) => {
        // Search
        if (searchTerm.trim()) {
          const q = searchTerm.trim();
          const matchesName = includesVietnamese(p.name, q);
          const matchesStyle = includesVietnamese(p.style, q);
          if (!matchesName && !matchesStyle) return false;
        }
        // Size
        if (selectedSize !== 'ALL') {
          const hasSize = p.sizes?.some((s) => s.trim().toUpperCase() === selectedSize);
          if (!hasSize) return false;
        }
        // Color
        if (selectedColor !== 'ALL') {
          const hasColor = p.colors?.some((c) => c.trim().toUpperCase() === selectedColor);
          if (!hasColor) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const priceA = a.basePrice;
        const priceB = b.basePrice;
        if (sortBy === 'price-asc') return priceA - priceB;
        if (sortBy === 'price-desc') return priceB - priceA;
        if (sortBy === 'rating') return (b.rating?.averageRating || 0) - (a.rating?.averageRating || 0);
        return 0;
      });
  }, [products, searchTerm, selectedSize, selectedColor, sortBy]);

  // Pagination calculation
  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / ITEMS_PER_PAGE));
  const paginatedProducts = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredProducts.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredProducts, currentPage]);

  const handlePageChange = (newPage: number) => {
    if (newPage >= 1 && newPage <= totalPages) {
      setCurrentPage(newPage);
      if (productsGridRef.current) {
        productsGridRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  };

  const addressString = useMemo(() => {
    if (!store?.address) return null;
    const parts = [store.address.addressLine, store.address.ward, store.address.district, store.address.city].filter(
      Boolean,
    );
    return parts.join(', ');
  }, [store]);

  const pickupAddressString = useMemo(() => {
    const loc = store?.rentalSettings?.pickupLocation;
    if (!loc) return null;
    const parts = [loc.addressLine, loc.ward, loc.district, loc.city].filter(Boolean);
    return parts.join(', ');
  }, [store]);

  if (loadingStore) {
    return (
      <div style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#FAF7F2' }}>
        <div style={{ textAlign: 'center' }}>
          <Sparkles className="animate-spin" style={{ width: 40, height: 40, color: '#8E1B2E', margin: '0 auto 16px' }} />
          <p style={{ color: '#666', fontWeight: 500 }}>Đang tải thông tin gian hàng...</p>
        </div>
      </div>
    );
  }

  if (error || !store) {
    return (
      <div style={{ minHeight: '70vh', padding: '60px 20px', textAlign: 'center', background: '#FAF7F2' }}>
        <Store style={{ width: 64, height: 64, color: '#ccc', margin: '0 auto 16px' }} />
        <h2 style={{ fontSize: 24, fontWeight: 700, color: '#333', marginBottom: 8 }}>Không tìm thấy gian hàng</h2>
        <p style={{ color: '#666', marginBottom: 24 }}>Gian hàng này không tồn tại hoặc đã tạm ngừng hoạt động.</p>
        <button
          onClick={() => navigate(ROUTES.RENTALS)}
          style={{
            padding: '12px 28px',
            borderRadius: 12,
            background: '#8E1B2E',
            color: '#fff',
            fontWeight: 600,
            border: 'none',
            cursor: 'pointer',
          }}
        >
          Khám phá danh sách Áo Dài
        </button>
      </div>
    );
  }

  return (
    <div style={{ background: '#FAF7F2', minHeight: '100vh', paddingBottom: 80 }}>
      {/* STORE HERO HEADER */}
      <div style={{ position: 'relative', width: '100%', background: '#1F1A18', color: '#fff' }}>
        {/* Banner Cover Background */}
        <div
          style={{
            height: 220,
            backgroundImage: store.media?.coverUrl
              ? `url(${getImageUrl(store.media.coverUrl)})`
              : 'linear-gradient(135deg, #2D141A 0%, #4A1E28 50%, #1A0B0E 100%)',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            opacity: 0.85,
          }}
        />

        <div
          style={{
            maxWidth: 1200,
            margin: '0 auto',
            padding: '0 24px 32px',
            position: 'relative',
            marginTop: -60,
          }}
        >
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'flex-end',
              gap: 24,
              background: 'rgba(255, 255, 255, 0.95)',
              backdropFilter: 'blur(12px)',
              borderRadius: 20,
              padding: 28,
              boxShadow: '0 20px 40px rgba(0,0,0,0.15)',
              border: '1px solid rgba(255,255,255,0.8)',
              color: '#333',
            }}
          >
            {/* Store Avatar Logo */}
            <div
              style={{
                width: 110,
                height: 110,
                borderRadius: 18,
                overflow: 'hidden',
                background: '#fff',
                border: '4px solid #fff',
                boxShadow: '0 8px 20px rgba(0,0,0,0.12)',
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {store.media?.logoUrl && !logoBroken ? (
                <img
                  src={getImageUrl(store.media.logoUrl)}
                  alt=""
                  onError={() => setLogoBroken(true)}
                  style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                />
              ) : null}
            </div>

            {/* Store Meta Details */}
            <div style={{ flex: 1, minWidth: 260 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
                <h1 style={{ fontSize: 28, fontWeight: 800, color: '#2B181C', margin: 0, letterSpacing: '-0.5px' }}>
                  {store.businessName || 'Gian hàng Áo Dài'}
                </h1>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '4px 10px',
                    borderRadius: 20,
                    background: '#FFF3D6',
                    color: '#855A00',
                    fontSize: 13,
                    fontWeight: 700,
                  }}
                >
                  <Star style={{ width: 14, height: 14, fill: store.rating?.averageRating ? '#FFB800' : 'none', color: '#FFB800' }} />
                  {store.rating?.averageRating
                    ? `${store.rating.averageRating.toFixed(1)}${store.rating?.reviewCount ? ` (${store.rating.reviewCount} đánh giá)` : ''}`
                    : 'Chưa có đánh giá'}
                </span>
              </div>

              {addressString && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#555', fontSize: 14, marginBottom: 8 }}>
                  <MapPin style={{ width: 16, height: 16, color: '#8E1B2E', flexShrink: 0 }} />
                  <span>{addressString}</span>
                </div>
              )}

              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13, color: '#666', marginTop: 10 }}>
                {store.contact?.phone && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Phone style={{ width: 14, height: 14, color: '#8E1B2E' }} />
                    <span>{store.contact.phone}</span>
                  </div>
                )}
                {store.contact?.email && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                    <Mail style={{ width: 14, height: 14, color: '#8E1B2E' }} />
                    <span>{store.contact.email}</span>
                  </div>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Shirt style={{ width: 14, height: 14, color: '#8E1B2E' }} />
                  <span>{products.length} mẫu thiết kế</span>
                </div>
              </div>
            </div>

            {/* Header Right Actions (Chat Button & Campaign Badge) */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-end', flexShrink: 0 }}>
              <button
                onClick={handleOpenChat}
                disabled={startingChat}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '12px 22px',
                  borderRadius: 14,
                  background: 'linear-gradient(135deg, #8E1B2E 0%, #741524 100%)',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: 15,
                  border: 'none',
                  cursor: startingChat ? 'wait' : 'pointer',
                  boxShadow: '0 6px 16px rgba(139, 38, 62, 0.25)',
                  transition: 'all 0.2s',
                  opacity: startingChat ? 0.7 : 1,
                }}
                onMouseEnter={(e) => {
                  if (!startingChat) {
                    e.currentTarget.style.transform = 'translateY(-2px)';
                    e.currentTarget.style.boxShadow = '0 8px 20px rgba(139, 38, 62, 0.35)';
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'none';
                  e.currentTarget.style.boxShadow = '0 6px 16px rgba(139, 38, 62, 0.25)';
                }}
              >
                <MessageSquare style={{ width: 18, height: 18 }} />
                {startingChat ? 'Đang kết nối...' : 'Chat với Shop'}
              </button>

              {/* Campaign Badge if active */}
              {store.activeCampaign && (
                <div
                  style={{
                    background: 'linear-gradient(135deg, #E52E71 0%, #FF8A00 100%)',
                    padding: '12px 18px',
                    borderRadius: 14,
                    color: '#fff',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    boxShadow: '0 6px 16px rgba(229,46,113,0.3)',
                  }}
                >
                  <Tag style={{ width: 22, height: 22 }} />
                  <div>
                    <div style={{ fontSize: 12, opacity: 0.9, textTransform: 'uppercase', fontWeight: 600 }}>
                      {store.activeCampaign.occasion || 'Khuyến mãi đặc biệt'}
                    </div>
                    <div style={{ fontSize: 18, fontWeight: 800 }}>
                      {isSurchargeCampaign(store.activeCampaign) ? 'Phụ thu' : 'Giảm'} {store.activeCampaign.discountPercent}% toàn gian hàng
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.9 }}>
                      Áp dụng cho ngày thuê {formatCampaignRange(store.activeCampaign)}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* MAIN CONTAINER */}
      <div style={{ maxWidth: 1200, margin: '24px auto 0', padding: '0 24px' }}>
        {/* SHOP VOUCHERS HORIZONTAL STRIP (only rendered when shop has active vouchers) */}
        {shopVouchers.length > 0 && (
          <section
            aria-label="Mã giảm giá của cửa hàng"
            style={{
              background: '#FFFFFF',
              border: '1px solid #EAE4DC',
              borderRadius: 16,
              padding: '16px 20px',
              marginBottom: 22,
              boxShadow: '0 4px 12px rgba(0,0,0,0.03)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                marginBottom: 12,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    background: '#FDF2F4',
                    color: '#8E1B2E',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ticket size={15} />
                </span>
                <h2
                  style={{
                    margin: 0,
                    fontSize: 15.5,
                    fontWeight: 800,
                    color: '#231F20',
                  }}
                >
                  Mã giảm giá của cửa hàng ({shopVouchers.length})
                </h2>
              </div>
              <span style={{ fontSize: 12, color: '#78716C' }}>
                Sao chép mã và áp dụng ngay trong Giỏ hàng khi thanh toán
              </span>
            </div>

            <div
              style={{
                display: 'flex',
                gap: 12,
                overflowX: 'auto',
                paddingBottom: 4,
              }}
            >
              {shopVouchers.map((voucher) => {
                const isCopied = copiedVoucherId === voucher._id;
                const isPercent = voucher.discountType === 'PERCENTAGE';
                const badgeText = isPercent
                  ? `Giảm ${voucher.discountValue}%`
                  : `Giảm ${Number(voucher.discountValue).toLocaleString('vi-VN')}đ`;
                const conditions: string[] = [];
                if (Number(voucher.minOrderValue || 0) > 0) {
                  conditions.push(`Đơn từ ${Number(voucher.minOrderValue).toLocaleString('vi-VN')}đ`);
                } else {
                  conditions.push('Đơn từ 0đ');
                }
                if (isPercent && voucher.maxDiscountAmount && voucher.maxDiscountAmount > 0) {
                  conditions.push(`Tối đa ${Number(voucher.maxDiscountAmount).toLocaleString('vi-VN')}đ`);
                }
                if (voucher.remainingUses !== null && voucher.remainingUses !== undefined) {
                  conditions.push(`Còn ${voucher.remainingUses} lượt`);
                }
                if (voucher.usageLimitPerUser) {
                  conditions.push(`Tối đa ${voucher.usageLimitPerUser} lượt/khách`);
                }
                const isUsedUp = Boolean(voucher.isUsedUpByUser);

                return (
                  <div
                    key={voucher._id}
                    style={{
                      minWidth: 285,
                      maxWidth: 320,
                      flexShrink: 0,
                      border: '1px solid #F0DFE3',
                      borderLeft: `4px solid ${isUsedUp ? '#8C7E79' : '#8E1B2E'}`,
                      borderRadius: 12,
                      padding: '12px 14px',
                      background: isUsedUp ? '#F6F1EA' : '#FFFCFD',
                      opacity: isUsedUp ? 0.72 : 1,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          marginBottom: 4,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 13,
                            fontWeight: 800,
                            color: '#8E1B2E',
                          }}
                        >
                          {badgeText}
                        </span>
                        {voucher.endDate && (
                          <span style={{ fontSize: 12, color: '#665B54' }}>
                            HSD: {new Date(voucher.endDate).toLocaleDateString('vi-VN')}
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 13.5,
                          fontWeight: 700,
                          color: '#231F20',
                          lineHeight: 1.35,
                        }}
                      >
                        {voucher.name}
                      </div>
                      <div
                        style={{
                          fontSize: 11.5,
                          color: '#6E5D55',
                          marginTop: 4,
                        }}
                      >
                        {conditions.join(' · ')}
                      </div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        paddingTop: 8,
                        borderTop: '1px dashed #EBDAD6',
                      }}
                    >
                      <span
                        style={{
                          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                          fontSize: 12,
                          fontWeight: 800,
                          color: '#8E1B2E',
                          background: '#FDF2F4',
                          padding: '3px 8px',
                          borderRadius: 6,
                          border: '1px dashed #E5A7B3',
                        }}
                      >
                        {voucher.code}
                      </span>
                      <button
                        type="button"
                        disabled={isUsedUp}
                        onClick={() => {
                          if (!isUsedUp) handleCopyShopVoucher(voucher);
                        }}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '5px 11px',
                          borderRadius: 8,
                          border: isUsedUp
                            ? '1px solid #D8CEC4'
                            : isCopied
                              ? '1px solid #047857'
                              : '1px solid #8E1B2E',
                          background: isUsedUp
                            ? '#EAE2D8'
                            : isCopied
                              ? '#ECFDF5'
                              : '#8E1B2E',
                          color: isUsedUp
                            ? '#665B54'
                            : isCopied
                              ? '#047857'
                              : '#FFFFFF',
                          fontSize: 12,
                          fontWeight: 700,
                          cursor: isUsedUp ? 'not-allowed' : 'pointer',
                        }}
                      >
                        {isUsedUp ? (
                          <span>Đã hết lượt</span>
                        ) : (
                          <>
                            {isCopied ? <Check size={12} /> : <Copy size={12} />}
                            <span>{isCopied ? 'Đã sao chép' : 'Sao chép'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Navigation Tabs */}
        <div style={{ display: 'flex', gap: 12, borderBottom: '2px solid #EAE4DC', marginBottom: 24 }}>
          <button
            onClick={() => setActiveTab('products')}
            style={{
              padding: '12px 20px',
              fontSize: 16,
              fontWeight: 700,
              color: activeTab === 'products' ? '#8E1B2E' : '#666',
              borderBottom: activeTab === 'products' ? '3px solid #8E1B2E' : '3px solid transparent',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              marginBottom: -2,
            }}
          >
            Tất cả sản phẩm ({products.length})
          </button>
          {storePackages.length > 0 && (
            <button
              onClick={() => setActiveTab('packages')}
              style={{
                padding: '12px 20px',
                fontSize: 16,
                fontWeight: 700,
                color: activeTab === 'packages' ? '#8E1B2E' : '#666',
                borderBottom: activeTab === 'packages' ? '3px solid #8E1B2E' : '3px solid transparent',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                marginBottom: -2,
              }}
            >
              Gói chụp ({storePackages.length})
            </button>
          )}
          {storeCombos.length > 0 && (
            <button
              onClick={() => setActiveTab('combos')}
              style={{
                padding: '12px 20px',
                fontSize: 16,
                fontWeight: 700,
                color: activeTab === 'combos' ? '#8E1B2E' : '#666',
                borderBottom: activeTab === 'combos' ? '3px solid #8E1B2E' : '3px solid transparent',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                marginBottom: -2,
              }}
            >
              Combo ({storeCombos.length})
            </button>
          )}
          <button
            onClick={() => setActiveTab('info')}
            style={{
              padding: '12px 20px',
              fontSize: 16,
              fontWeight: 700,
              color: activeTab === 'info' ? '#8E1B2E' : '#666',
              borderBottom: activeTab === 'info' ? '3px solid #8E1B2E' : '3px solid transparent',
              background: 'none',
              border: 'none',
              cursor: 'pointer',
              marginBottom: -2,
            }}
          >
            Thông tin & Chính sách cửa hàng
          </button>
        </div>

        {activeTab === 'products' ? (
          <>
            {/* SEARCH & FILTER CONTROLS BAR */}
            <div
              ref={productsGridRef}
              style={{
                background: '#fff',
                padding: 18,
                borderRadius: 16,
                marginBottom: 24,
                boxShadow: '0 4px 12px rgba(0,0,0,0.04)',
                border: '1px solid #EAE4DC',
                display: 'flex',
                flexWrap: 'wrap',
                gap: 14,
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              {/* Search Bar */}
              <div style={{ position: 'relative', flex: 1, minWidth: 240 }}>
                <Search
                  style={{
                    position: 'absolute',
                    left: 14,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    width: 18,
                    height: 18,
                    color: '#999',
                  }}
                />
                <input
                  type="text"
                  placeholder="Tìm mẫu áo dài trong gian hàng..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="placeholder:text-[#645B5E]"
                  style={{
                    width: '100%',
                    padding: '10px 14px 10px 42px',
                    borderRadius: 10,
                    border: '1px solid #DDD',
                    outline: 'none',
                    fontSize: 14,
                  }}
                />
              </div>

              {/* Filters & Sorting */}
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                {/* Size Filter */}
                {availableSizes.length > 0 && (
                  <select
                    value={selectedSize}
                    onChange={(e) => setSelectedSize(e.target.value)}
                    style={{
                      padding: '10px 14px',
                      borderRadius: 10,
                      border: '1px solid #DDD',
                      fontSize: 14,
                      background: '#fff',
                      color: '#444',
                      cursor: 'pointer',
                    }}
                  >
                    <option value="ALL">Kích cỡ: Tất cả</option>
                    {availableSizes.map((s) => (
                      <option key={s} value={s}>
                        Size {s}
                      </option>
                    ))}
                  </select>
                )}

                {/* Color Filter */}
                {availableColors.length > 0 && (
                  <select
                    value={selectedColor}
                    onChange={(e) => setSelectedColor(e.target.value)}
                    style={{
                      padding: '10px 14px',
                      borderRadius: 10,
                      border: '1px solid #DDD',
                      fontSize: 14,
                      background: '#fff',
                      color: '#444',
                      cursor: 'pointer',
                    }}
                  >
                    <option value="ALL">Màu sắc: Tất cả</option>
                    {availableColors.map((c) => (
                      <option key={c} value={c}>
                        Màu {c}
                      </option>
                    ))}
                  </select>
                )}

                {/* Sort By */}
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  style={{
                    padding: '10px 14px',
                    borderRadius: 10,
                    border: '1px solid #DDD',
                    fontSize: 14,
                    background: '#fff',
                    color: '#444',
                    cursor: 'pointer',
                  }}
                >
                  <option value="featured">Sắp xếp: Mặc định</option>
                  <option value="price-asc">Giá: Thấp đến Cao</option>
                  <option value="price-desc">Giá: Cao đến Thấp</option>
                  <option value="rating">Đánh giá cao nhất</option>
                </select>
              </div>
            </div>

            {/* PRODUCT GRID */}
            {loadingProducts ? (
              <div style={{ minHeight: 300, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <Sparkles className="animate-spin" style={{ width: 32, height: 32, color: '#8E1B2E' }} />
              </div>
            ) : filteredProducts.length === 0 ? (
              <div
                style={{
                  background: '#fff',
                  borderRadius: 16,
                  padding: '48px 24px',
                  textAlign: 'center',
                  border: '1px solid #EAE4DC',
                }}
              >
                <Shirt style={{ width: 56, height: 56, color: '#ccc', margin: '0 auto 12px' }} />
                <h2 style={{ fontSize: 18, fontWeight: 700, color: '#333', marginBottom: 6 }}>
                  Không tìm thấy sản phẩm nào
                </h2>
                <p style={{ color: '#666', fontSize: 14, marginBottom: 20 }}>
                  Thử thay đổi từ khóa tìm kiếm hoặc bỏ chọn các bộ lọc.
                </p>
                <button
                  onClick={() => {
                    setSearchTerm('');
                    setSelectedSize('ALL');
                    setSelectedColor('ALL');
                    setSortBy('featured');
                  }}
                  style={{
                    padding: '8px 20px',
                    borderRadius: 8,
                    border: '1px solid #8E1B2E',
                    color: '#8E1B2E',
                    background: '#fff',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Xóa tất cả bộ lọc
                </button>
              </div>
            ) : (
              <>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                    gap: 24,
                    marginBottom: 32,
                  }}
                >
                  {paginatedProducts.map((p) => {
                    // Giá áp chiến dịch phụ thuộc ngày thuê, nên thẻ hiện giá gốc kèm nhãn chiến dịch.
                    const finalPrice = p.basePrice;
                    const hasDiscount = p.activeCampaign && p.activeCampaign.discountPercent > 0;
                    return (
                      <div
                        key={p._id}
                        onClick={() => navigate(`/rentals/${p._id}`)}
                        style={{
                          background: '#fff',
                          borderRadius: 16,
                          overflow: 'hidden',
                          border: '1px solid #EAE4DC',
                          boxShadow: '0 4px 14px rgba(0,0,0,0.04)',
                          transition: 'transform 0.2s, box-shadow 0.2s',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.transform = 'translateY(-4px)';
                          e.currentTarget.style.boxShadow = '0 12px 24px rgba(0,0,0,0.1)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.transform = 'none';
                          e.currentTarget.style.boxShadow = '0 4px 14px rgba(0,0,0,0.04)';
                        }}
                      >
                        {/* Product Image Wrapper */}
                        <div style={{ position: 'relative', width: '100%', paddingTop: '133%', background: '#F5F5F5' }}>
                          <img
                            src={getImageUrl(p.images?.[0])}
                            alt={p.name}
                            style={{
                              position: 'absolute',
                              top: 0,
                              left: 0,
                              width: '100%',
                              height: '100%',
                              objectFit: 'cover',
                            }}
                          />

                          {/* Discount Badge */}
                          {hasDiscount && (
                            <div
                              style={{
                                position: 'absolute',
                                top: 12,
                                left: 12,
                                background: '#E52E71',
                                color: '#fff',
                                fontWeight: 800,
                                fontSize: 12,
                                padding: '4px 8px',
                                borderRadius: 6,
                                boxShadow: '0 2px 8px rgba(0,0,0,0.2)',
                              }}
                            >
                              {formatCampaignPercent(p.activeCampaign!)}
                            </div>
                          )}
                        </div>

                        {/* Product Details */}
                        <div style={{ padding: 16, display: 'flex', flexDirection: 'column', flex: 1 }}>
                          <h2
                            style={{
                              fontSize: 16,
                              fontWeight: 700,
                              color: '#2B181C',
                              margin: '0 0 8px',
                              lineHeight: '1.3',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {p.name}
                          </h2>

                          {/* Badges */}
                          {p.badges && p.badges.length > 0 && (
                            <div style={{ marginBottom: 10 }}>
                              <SmartTagList badges={p.badges} limit={2} />
                            </div>
                          )}

                          {/* Sizes & Colors Summary */}
                          <div style={{ fontSize: 12, color: '#5E5E5E', marginBottom: 12 }}>
                            {p.sizes?.length > 0 && <span>Size: {p.sizes.join(', ')}</span>}
                          </div>

                          {/* Price Row */}
                          <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'baseline', gap: 8 }}>
                            <span style={{ fontSize: 18, fontWeight: 800, color: '#8E1B2E' }}>
                              {finalPrice.toLocaleString('vi-VN')}đ
                            </span>
                            {hasDiscount && (
                              <span style={{ fontSize: 12, color: '#5E5E5E' }}>
                                {formatCampaignPercent(p.activeCampaign!)} ngày {formatCampaignRange(p.activeCampaign!)}
                              </span>
                            )}
                            <span style={{ fontSize: 12, color: '#5E5E5E', marginLeft: 'auto' }}>/ ngày</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* PAGINATION CONTROLS */}
                {totalPages > 1 && (
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 16,
                      background: '#fff',
                      padding: '16px 24px',
                      borderRadius: 16,
                      border: '1px solid #EAE4DC',
                      boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                    }}
                  >
                    <div style={{ fontSize: 14, color: '#666' }}>
                      Hiển thị <strong>{(currentPage - 1) * ITEMS_PER_PAGE + 1}</strong> -{' '}
                      <strong>{Math.min(currentPage * ITEMS_PER_PAGE, filteredProducts.length)}</strong> trong tổng số{' '}
                      <strong>{filteredProducts.length}</strong> thiết kế
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {/* Previous Page */}
                      <button
                        onClick={() => handlePageChange(currentPage - 1)}
                        disabled={currentPage === 1}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '8px 14px',
                          borderRadius: 8,
                          border: '1px solid #DDD',
                          background: currentPage === 1 ? '#F5F5F5' : '#fff',
                          color: currentPage === 1 ? '#AAA' : '#333',
                          fontWeight: 600,
                          fontSize: 14,
                          cursor: currentPage === 1 ? 'not-allowed' : 'pointer',
                        }}
                      >
                        <ChevronLeft style={{ width: 16, height: 16 }} />
                        Trước
                      </button>

                      {/* Numeric Page Buttons */}
                      {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                        <button
                          key={pageNum}
                          onClick={() => handlePageChange(pageNum)}
                          style={{
                            width: 36,
                            height: 36,
                            borderRadius: 8,
                            border: pageNum === currentPage ? 'none' : '1px solid #DDD',
                            background: pageNum === currentPage ? '#8E1B2E' : '#fff',
                            color: pageNum === currentPage ? '#fff' : '#333',
                            fontWeight: pageNum === currentPage ? 700 : 500,
                            fontSize: 14,
                            cursor: 'pointer',
                            transition: 'all 0.2s',
                          }}
                        >
                          {pageNum}
                        </button>
                      ))}

                      {/* Next Page */}
                      <button
                        onClick={() => handlePageChange(currentPage + 1)}
                        disabled={currentPage === totalPages}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '8px 14px',
                          borderRadius: 8,
                          border: '1px solid #DDD',
                          background: currentPage === totalPages ? '#F5F5F5' : '#fff',
                          color: currentPage === totalPages ? '#AAA' : '#333',
                          fontWeight: 600,
                          fontSize: 14,
                          cursor: currentPage === totalPages ? 'not-allowed' : 'pointer',
                        }}
                      >
                        Sau
                        <ChevronRight style={{ width: 16, height: 16 }} />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        ) : activeTab === 'packages' ? (
          /* PHOTOGRAPHY PACKAGES TAB */
          <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 20 }}>
              {storePackages.map((pkg: any) => (
                <div
                  key={pkg._id || pkg.id || pkg.name}
                  onClick={() => navigate(ROUTES.PHOTOGRAPHER_DETAIL.replace(':id', id || ''))}
                  style={{ background: '#fff', borderRadius: 16, border: '1px solid #EAE4DC', overflow: 'hidden', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.04)' }}
                >
                  <div style={{ height: 180, background: '#F5F2ED' }}>
                    {pkg.images?.[0] && (
                      <img
                        src={getImageUrl(pkg.images[0])}
                        alt=""
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                      />
                    )}
                  </div>
                  <div style={{ padding: 16 }}>
                    <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: '#2B181C' }}>{pkg.name}</h2>
                    {pkg.durationHours ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#666', marginBottom: 10 }}>
                        <Clock style={{ width: 14, height: 14 }} /> {pkg.durationHours} giờ chụp
                      </div>
                    ) : null}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 17, fontWeight: 800, color: '#8E1B2E' }}>
                        {Number(pkg.price || 0).toLocaleString('vi-VN')}đ
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, fontWeight: 600, color: '#8E1B2E' }}>
                        <Camera style={{ width: 14, height: 14 }} /> Xem &amp; đặt lịch
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {storePortfolio.length > 0 && (
              <div>
                <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 14px', color: '#2B181C' }}>Tác phẩm của studio</h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 14 }}>
                  {storePortfolio.flatMap((item: any) =>
                    (item.images || []).slice(0, 4).map((img: string, index: number) => (
                      <div key={`${item._id || item.title}-${index}`} style={{ borderRadius: 12, overflow: 'hidden', background: '#F5F2ED', aspectRatio: '4 / 5' }}>
                        <img
                          src={getImageUrl(img)}
                          alt={item.title || ''}
                          title={item.title || ''}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                        />
                      </div>
                    )),
                  )}
                </div>
              </div>
            )}
          </div>
        ) : activeTab === 'combos' ? (
          /* COMBOS TAB */
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 20 }}>
            {storeCombos.map((combo: any) => {
              const cover = combo.image || combo.images?.[0] || combo.productId?.images?.[0] || combo.photographyPackageId?.images?.[0];
              return (
                <div
                  key={combo._id}
                  onClick={() => navigate(ROUTES.COMBO_DETAIL.replace(':id', combo._id))}
                  style={{ background: '#fff', borderRadius: 16, border: '1px solid #EAE4DC', overflow: 'hidden', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,0.04)' }}
                >
                  <div style={{ height: 180, background: '#F5F2ED' }}>
                    {cover && (
                      <img
                        src={getImageUrl(cover)}
                        alt=""
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                      />
                    )}
                  </div>
                  <div style={{ padding: 16 }}>
                    <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 700, color: '#2B181C' }}>{combo.name}</h2>
                    {combo.discountPercent ? (
                      <div style={{ fontSize: 13, color: '#B45309', fontWeight: 600, marginBottom: 10 }}>
                        Tiết kiệm {combo.discountPercent}% so với đặt riêng
                      </div>
                    ) : null}
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 17, fontWeight: 800, color: '#8E1B2E' }}>
                        {Number(combo.comboPrice || 0).toLocaleString('vi-VN')}đ
                      </span>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13, fontWeight: 600, color: '#8E1B2E' }}>
                        <Package style={{ width: 14, height: 14 }} /> Xem combo
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* STORE INFO & POLICIES TAB */
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 24 }}>
            {/* Pickup Location & Address */}
            <div style={{ background: '#fff', borderRadius: 16, padding: 24, border: '1px solid #EAE4DC' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
                <MapPin style={{ width: 22, height: 22, color: '#8E1B2E' }} />
                <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: '#2B181C' }}>Địa điểm nhận & thử áo</h2>
              </div>
              <p style={{ color: '#444', fontSize: 14, lineHeight: 1.6, marginBottom: 12 }}>
                {pickupAddressString || addressString || 'Vui lòng liên hệ shop để biết địa chỉ thử đồ chính xác.'}
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#666', fontSize: 13 }}>
                <Clock style={{ width: 16, height: 16, color: '#8E1B2E' }} />
                <span>Giờ mở cửa: 08:00 - 21:00 (Hàng ngày)</span>
              </div>
            </div>

            {/* Cancellation & Rental Policies */}
            <div style={{ background: '#fff', borderRadius: 16, padding: 24, border: '1px solid #EAE4DC' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
                <ShieldCheck style={{ width: 22, height: 22, color: '#8E1B2E' }} />
                <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: '#2B181C' }}>Chính sách cho thuê</h2>
              </div>
              {(() => {
                // Shops upgraded through the capability modal store the policy as a JSON string
                // ({ limitDays, delayFeePerDay, description }); show it as text instead of raw JSON.
                const raw = (store.policies?.rentalPolicy || '').trim();
                let parsed: { description?: string; limitDays?: number; delayFeePerDay?: number } | null = null;
                if (raw.startsWith('{')) {
                  try { parsed = JSON.parse(raw); } catch { parsed = null; }
                }
                const text = parsed
                  ? parsed.description || ''
                  : raw || 'Khách hàng kiểm tra áo dài kỹ lưỡng khi nhận đồ. Đặt cọc tiền hoặc giấy tờ tùy thân theo yêu cầu của shop.';
                return (
                  <>
                    {text && (
                      <p style={{ color: '#444', fontSize: 14, lineHeight: 1.6, marginBottom: 12, whiteSpace: 'pre-line' }}>{text}</p>
                    )}
                    {parsed && (parsed.limitDays != null || parsed.delayFeePerDay != null) && (
                      <ul style={{ margin: '0 0 12px', paddingLeft: 18, color: '#444', fontSize: 14, lineHeight: 1.7 }}>
                        {parsed.limitDays != null && <li>Thời hạn thuê tối đa: {parsed.limitDays} ngày</li>}
                        {parsed.delayFeePerDay != null && (
                          <li>Phí trả trễ: {Number(parsed.delayFeePerDay).toLocaleString('vi-VN')}đ / ngày</li>
                        )}
                      </ul>
                    )}
                  </>
                );
              })()}
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 16, paddingTop: 16, borderTop: '1px solid #EEE' }}>
                <RotateCcw style={{ width: 20, height: 20, color: '#8B263E', marginTop: 2, flexShrink: 0 }} />
                <div style={{ fontSize: 13, color: '#555', flex: 1 }}>
                  {approvedContractPolicy?.cancellationPolicy?.refundRules?.length ? (
                    <div>
                      <strong style={{ color: '#2B181C', display: 'block', marginBottom: 4 }}>
                        Chính sách hủy đơn thuê (Theo Hợp đồng điện tử v{approvedContractPolicy.versionNumber}):
                      </strong>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 4 }}>
                        {approvedContractPolicy.cancellationPolicy.refundRules.map((rule, idx) => (
                          <span key={idx} style={{ fontSize: 12, color: '#555' }}>
                            • Hủy trước thời điểm nhận đồ ≥ {rule.daysBeforeRental} ngày: Hoàn trả <strong>{rule.refundPercentage}%</strong> tiền thuê.
                          </span>
                        ))}
                      </div>
                      {approvedContractPolicy.cancellationPolicy.cancellationNotes && (
                        <p style={{ marginTop: 6, fontSize: 12, color: '#5E5E5E', fontStyle: 'italic', margin: 0 }}>
                          Lưu ý từ Shop: {approvedContractPolicy.cancellationPolicy.cancellationNotes}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div>
                      <strong>Chính sách hủy đơn:</strong> {store.policies?.cancellationPolicy || 'Cửa hàng chưa cập nhật chính sách hủy.'}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ProviderStorePage;
