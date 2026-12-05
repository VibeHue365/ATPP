import { useState, useMemo, useEffect } from 'react';
import {
  Package,
  Layers,
  Star,
  Eye,
  Plus,
  Search,
  LayoutGrid,
  List,
  Heart,
  MoreHorizontal,
  ChevronLeft,
  ChevronRight,
  X,
  ExternalLink,
  Pencil,
  Copy,
  Trash2,
  EyeOff,
  ShoppingBag,
} from 'lucide-react';
import type { JSX } from 'react';
import type { useProviderNavigationState } from '../hooks/useProviderNavigationState';
import { getImageUrl } from '../shared/mediaHelpers';
import { productsApi } from '../api/providerDashboardApi';
import type { Product } from '../types';
import type { useProviderProductsState } from './useProviderProductsState';
import './productsServicesFigma.css';

type CollectionsPanelProps = Pick<ReturnType<typeof useProviderNavigationState>,
  'collectionTab' | 'setCollectionTab'
> &
  Pick<ReturnType<typeof useProviderProductsState>,
    'prodSearch' | 'setProdSearch' | 'setProdPage' | 'prodSizeFilter' | 'setProdSizeFilter' | 'prodColorFilter' | 'setProdColorFilter' | 'prodSortBy' | 'setProdSortBy' | 'loadingProducts' | 'products' | 'prodTotal' | 'prodSummary' | 'prodLimit' | 'prodPage'
  > &
{
  openAddModal: () => void;
  openEditModal: (p: Product) => void;
  handleDuplicateProduct: (p: Product) => void;
  handleDeleteProduct: (id: string, name: string) => Promise<boolean>;
  renderInventoryView: () => JSX.Element;
  categories?: any[];
  fetchProducts?: () => Promise<void>;
  inventorySummary?: any[];
  toast?: any;
  provider?: any;
};

export function CollectionsPanel({
  collectionTab,
  openAddModal,
  setCollectionTab,
  prodSearch,
  setProdSearch,
  setProdPage,
  prodSizeFilter,
  setProdSizeFilter,
  prodColorFilter,
  setProdColorFilter,
  prodSortBy,
  setProdSortBy,
  loadingProducts,
  products,
  openEditModal,
  handleDuplicateProduct,
  handleDeleteProduct,
  prodTotal,
  prodSummary,
  prodLimit,
  prodPage,
  renderInventoryView,
  categories = [],
  inventorySummary = [],
  toast,
  provider,
  fetchProducts,
}: CollectionsPanelProps) {
  // UI states
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [activeDrawerTab, setActiveDrawerTab] = useState<'info' | 'variants' | 'images' | 'tags'>('info');
  const [carouselIdx, setCarouselIdx] = useState<number>(0);
  const [isDescExpanded, setIsDescExpanded] = useState<boolean>(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [favorites, setFavorites] = useState<Record<string, boolean>>({});

  // Reset scroll to top on mount
  useEffect(() => {
    const parent = document.querySelector('.ps-wrapper')?.parentElement;
    if (parent) {
      parent.scrollTop = 0;
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  // Safe image resolver (returns empty string when missing — no stock image fallback)
  const resolveProductImg = (p: Product, index = 0): string => {
    if (p.images && p.images.length > index && p.images[index]) {
      return getImageUrl(p.images[index]);
    }
    if (p.images && p.images.length > 0 && p.images[0]) {
      return getImageUrl(p.images[0]);
    }
    return '';
  };

  // Status badge renderer respecting moderation and lifecycle status
  const renderProductStatusBadge = (p: Product, extraStyle?: React.CSSProperties) => {
    // If explicitly draft
    if (p.status === 'DRAFT') {
      return (
        <span className="ps-badge ps-badge-draft" style={extraStyle} title="Bản nháp">
          ● Dự thảo
        </span>
      );
    }

    // Moderation statuses take precedence
    if (p.moderationStatus === 'PENDING_REVIEW') {
      return (
        <span className="ps-badge ps-badge-pending" style={extraStyle} title="Sản phẩm đang chờ Admin phê duyệt">
          ⏳ Chờ duyệt
        </span>
      );
    }

    if (p.moderationStatus === 'CHANGES_REQUESTED') {
      return (
        <span
          className="ps-badge ps-badge-changes"
          style={extraStyle}
          title={p.moderationReason ? `Yêu cầu sửa đổi: ${p.moderationReason}` : 'Cần bổ sung/chỉnh sửa theo yêu cầu của Admin'}
        >
          ⚠ Cần sửa
        </span>
      );
    }

    if (p.moderationStatus === 'REJECTED') {
      return (
        <span
          className="ps-badge ps-badge-rejected"
          style={extraStyle}
          title={p.moderationReason ? `Bị từ chối: ${p.moderationReason}` : 'Sản phẩm đã bị từ chối'}
        >
          ✕ Từ chối
        </span>
      );
    }

    if (p.moderationStatus === 'HIDDEN' || p.status === 'INACTIVE') {
      return (
        <span className="ps-badge ps-badge-hidden" style={extraStyle} title="Sản phẩm tạm ẩn">
          👁 Ẩn
        </span>
      );
    }

    // Fully approved & active
    if (p.status === 'ACTIVE') {
      return (
        <span className="ps-badge ps-badge-active" style={extraStyle} title="Đang mở bán công khai">
          ✔ Đang bán
        </span>
      );
    }

    return (
      <span className="ps-badge ps-badge-hidden" style={extraStyle}>
        👁 Ẩn
      </span>
    );
  };

  // 4 Metric calculations
  const metrics = useMemo(() => {
    const totalProd = prodSummary.total;
    const active = prodSummary.active;
    const hidden = prodSummary.hidden;

    // Calculate total inventory items count from inventorySummary
    const totalStock = inventorySummary.reduce((acc, row: any) => {
      return acc + (Number(row.totalCount) || Number(row.quantity) || 1);
    }, 0);

    const activePercent = totalProd > 0 ? ((active / totalProd) * 100).toFixed(1) : '0.0';
    const hiddenPercent = totalProd > 0 ? ((hidden / totalProd) * 100).toFixed(1) : '0.0';

    return {
      totalProd,
      totalStock,
      activeProd: active,
      hiddenProd: hidden,
      pendingProd: prodSummary.pending,
      activePercent,
      hiddenPercent,
    };
  }, [prodSummary, inventorySummary]);

  // Filter products by category locally if selected
  const displayProducts = useMemo(() => {
    if (!categoryFilter) return products;
    return products.filter((p) => {
      const catId = typeof p.categoryId === 'object' ? p.categoryId?._id : p.categoryId;
      return catId === categoryFilter;
    });
  }, [products, categoryFilter]);

  // Hide / show a product for real (the button only showed a toast before). A draft is not published
  // from here: it opens the wizard, which requires a smart tag before publishing.
  const [visibilityBusyId, setVisibilityBusyId] = useState<string | null>(null);
  const handleToggleVisibility = async (p: Product) => {
    if (p.status === 'DRAFT') {
      openEditModal(p);
      return;
    }
    const nextStatus = p.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    setVisibilityBusyId(p._id);
    try {
      await productsApi.update(p._id, { status: nextStatus });
      toast?.success?.(
        nextStatus === 'INACTIVE' ? 'Đã chuyển áo dài sang trạng thái Ẩn.' : 'Đã kích hoạt hiển thị áo dài.'
      );
      await fetchProducts?.();
    } catch (err: any) {
      toast?.error?.(err?.message || 'Không đổi được trạng thái sản phẩm. Vui lòng thử lại.');
    } finally {
      setVisibilityBusyId(null);
    }
  };

  // Selected product object
  const selectedProduct = useMemo(() => {
    if (!selectedProductId) return displayProducts[0] || null;
    return displayProducts.find((p) => p._id === selectedProductId) || displayProducts[0] || null;
  }, [selectedProductId, displayProducts]);

  // Build gallery array for selected product (real uploaded images only)
  const productGallery = useMemo(() => {
    if (!selectedProduct) return [];
    const imgs: string[] = [];
    if (selectedProduct.images && selectedProduct.images.length > 0) {
      selectedProduct.images.forEach((img) => {
        if (img) imgs.push(getImageUrl(img));
      });
    }
    return imgs;
  }, [selectedProduct]);

  // Toggle favorite bookmark
  const toggleFavorite = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setFavorites((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // Safe navigation to public product page with status guards & noopener
  const handleOpenPublicProduct = (p: Product) => {
    if (!p?._id) {
      toast?.error?.('Không tìm thấy thông tin sản phẩm.');
      return;
    }

    if (p.status === 'DRAFT') {
      toast?.warning?.('Sản phẩm đang ở trạng thái Bản nháp, chưa được mở bán công khai trên sàn.');
      return;
    }

    if (p.moderationStatus === 'PENDING_REVIEW') {
      toast?.warning?.('Sản phẩm đang chờ Quản trị viên phê duyệt, chưa hiển thị công khai.');
      return;
    }

    if (p.moderationStatus === 'CHANGES_REQUESTED') {
      toast?.warning?.(
        p.moderationReason
          ? `Sản phẩm cần chỉnh sửa: ${p.moderationReason}`
          : 'Sản phẩm cần chỉnh sửa theo yêu cầu của Quản trị viên trước khi hiển thị công khai.'
      );
      return;
    }

    if (p.moderationStatus === 'REJECTED') {
      toast?.error?.(
        p.moderationReason
          ? `Sản phẩm đã bị từ chối: ${p.moderationReason}`
          : 'Sản phẩm đã bị từ chối duyệt, không thể xem công khai.'
      );
      return;
    }

    if (p.status === 'INACTIVE' || p.moderationStatus === 'HIDDEN') {
      toast?.warning?.('Sản phẩm đang tạm ẩn. Vui lòng chuyển sang "Hiện sản phẩm" để khách hàng có thể xem.');
      return;
    }

    // Sản phẩm hợp lệ & đang mở bán (ACTIVE): Mở trang ở tab mới an toàn chống reverse tabnabbing
    const publicUrl = `/rentals/${encodeURIComponent(p._id)}`;
    const newWindow = window.open(publicUrl, '_blank', 'noopener,noreferrer');
    if (newWindow) {
      newWindow.opener = null;
    }
  };

  const providerId = provider?._id || (typeof selectedProduct?.providerId === 'object' ? selectedProduct?.providerId?._id : selectedProduct?.providerId);
  const providerStoreUrl = providerId ? `/stores/${encodeURIComponent(providerId)}` : null;

  const totalPages = Math.max(1, Math.ceil(prodTotal / (prodLimit || 8)));

  return (
    <div className="ps-wrapper">
      {/* MAIN CONTENT AREA */}
      <main className="ps-main-content">
        {/* 1. Hero Banner */}
        <div className="ps-hero-banner">
          <div className="ps-hero-left">
            <h1 className="ps-hero-title">Sản phẩm &amp; Dịch vụ</h1>
            <p className="ps-hero-desc">
              Quản lý các mẫu áo dài, gói dịch vụ và tồn kho hiện vật của bạn.
            </p>
          </div>
          <div className="ps-hero-right">
            <div className="ps-hero-slogan">
              Lan tỏa nét đẹp Việt
            </div>
          </div>
        </div>

        {/* 2. Master Navigation Bar */}
        <div className="ps-nav-bar">
          <div className="ps-tabs-group">
            <button
              type="button"
              onClick={() => setCollectionTab('products')}
              className={`ps-tab-btn ${collectionTab === 'products' ? 'active' : ''}`}
            >
              <ShoppingBag size={18} />
              <span>Sản phẩm</span>
            </button>
            <button
              type="button"
              onClick={() => setCollectionTab('inventory')}
              className={`ps-tab-btn ${collectionTab === 'inventory' ? 'active' : ''}`}
            >
              <Package size={18} />
              <span>Tồn kho</span>
            </button>
          </div>

          <div className="ps-actions-group">
            <button
              type="button"
              onClick={openAddModal}
              className="ps-btn-add"
            >
              <Plus size={16} />
              <span>Thêm áo dài mới</span>
            </button>
          </div>
        </div>

        {collectionTab === 'inventory' ? (
          <div>{renderInventoryView()}</div>
        ) : (
          <>
            {/* 3. 4 Metric Summary Cards */}
            <div className="ps-metrics-grid">
              {/* Card 1: Tổng sản phẩm */}
              <div className="ps-metric-card">
                <div className="ps-metric-icon" style={{ backgroundColor: '#FEF2F2', color: '#881337' }}>
                  <Layers size={20} />
                </div>
                <div>
                  <div className="ps-metric-num">{metrics.totalProd}</div>
                  <div className="ps-metric-title">Tổng sản phẩm</div>
                  <div className="ps-metric-sub" style={{ color: '#64748B', fontWeight: 600 }}>
                    {metrics.activeProd} đang bán · {metrics.hiddenProd} đang ẩn
                    {metrics.pendingProd > 0 ? ` (${metrics.pendingProd} chờ duyệt)` : ''}
                  </div>
                </div>
              </div>

              {/* Card 2: Tổng hiện vật */}
              <div className="ps-metric-card">
                <div className="ps-metric-icon" style={{ backgroundColor: '#EFF6FF', color: '#2563EB' }}>
                  <Package size={20} />
                </div>
                <div>
                  <div className="ps-metric-num">{metrics.totalStock}</div>
                  <div className="ps-metric-title">Tổng hiện vật</div>
                  <div className="ps-metric-sub" style={{ color: '#64748B', fontWeight: 600 }}>
                    {metrics.totalProd > 0
                      ? `TB ${(metrics.totalStock / metrics.totalProd).toFixed(1)} chiếc/mẫu`
                      : 'Chưa có hiện vật trong kho'}
                  </div>
                </div>
              </div>

              {/* Card 3: Sản phẩm đang bán */}
              <div className="ps-metric-card">
                <div className="ps-metric-icon" style={{ backgroundColor: '#FFFBEB', color: '#D97706' }}>
                  <Star size={20} />
                </div>
                <div>
                  <div className="ps-metric-num">{metrics.activeProd}</div>
                  <div className="ps-metric-title">Sản phẩm đang bán</div>
                  <div className="ps-metric-sub">
                    {metrics.activePercent}% tổng sản phẩm
                  </div>
                </div>
              </div>

              {/* Card 4: Sản phẩm ẩn */}
              <div className="ps-metric-card">
                <div className="ps-metric-icon" style={{ backgroundColor: '#F3F4F6', color: '#4B5563' }}>
                  <Eye size={20} />
                </div>
                <div>
                  <div className="ps-metric-num">{metrics.hiddenProd}</div>
                  <div className="ps-metric-title">Sản phẩm ẩn</div>
                  <div className="ps-metric-sub">
                    {metrics.hiddenPercent}% tổng sản phẩm
                  </div>
                </div>
              </div>
            </div>

            {/* 4. Toolbar: Search & Advanced Filters */}
            <div className="ps-toolbar">
              <div className="ps-search-box">
                <Search size={16} className="ps-search-icon" />
                <input
                  type="text"
                  placeholder="Tìm kiếm tên áo dài, danh mục..."
                  value={prodSearch}
                  onChange={(e) => {
                    setProdSearch(e.target.value);
                    setProdPage(1);
                  }}
                  className="ps-search-input"
                />
              </div>

              {/* Category Filter */}
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="ps-select-filter"
              >
                <option value="">Tất cả danh mục</option>
                {categories.map((c: any) => (
                  <option key={c._id || c.id} value={c._id || c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              {/* Size Filter */}
              <select
                value={prodSizeFilter}
                onChange={(e) => {
                  setProdSizeFilter(e.target.value);
                  setProdPage(1);
                }}
                className="ps-select-filter"
              >
                <option value="">Tất cả size</option>
                <option value="S">Size S</option>
                <option value="M">Size M</option>
                <option value="L">Size L</option>
                <option value="XL">Size XL</option>
                <option value="XXL">Size XXL</option>
              </select>

              {/* Color Filter */}
              <select
                value={prodColorFilter}
                onChange={(e) => {
                  setProdColorFilter(e.target.value);
                  setProdPage(1);
                }}
                className="ps-select-filter"
              >
                <option value="">Tất cả màu</option>
                <option value="RED">Đỏ (Red)</option>
                <option value="WHITE">Trắng (White)</option>
                <option value="GOLD">Vàng (Gold)</option>
                <option value="PINK">Hồng (Pink)</option>
                <option value="BLUE">Xanh dương</option>
                <option value="GREEN">Xanh ngọc</option>
                <option value="BLACK">Đen (Black)</option>
              </select>

              {/* Sort Dropdown */}
              <select
                value={prodSortBy}
                onChange={(e) => {
                  setProdSortBy(e.target.value);
                  setProdPage(1);
                }}
                className="ps-select-filter"
              >
                <option value="newest">Sắp xếp: Mới nhất</option>
                <option value="price_asc">Giá thuê: Thấp - Cao</option>
                <option value="price_desc">Giá thuê: Cao - Thấp</option>
              </select>

              {/* View Mode Switcher */}
              <div className="ps-view-switch">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`ps-view-btn ${viewMode === 'grid' ? 'active' : ''}`}
                  title="Chế độ lưới"
                >
                  <LayoutGrid size={16} />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`ps-view-btn ${viewMode === 'list' ? 'active' : ''}`}
                  title="Chế độ danh sách"
                >
                  <List size={16} />
                </button>
              </div>
            </div>

            {/* 5. Products Content Area */}
            {loadingProducts ? (
              <div style={{ padding: '80px 0', textAlign: 'center', color: '#6B7280', fontWeight: 600 }}>
                Đang tải danh sách áo dài...
              </div>
            ) : displayProducts.length === 0 ? (
              <div style={{ padding: '80px 40px', textAlign: 'center', backgroundColor: '#FFFFFF', borderRadius: 14, border: '1px dashed #E5DFD5' }}>
                <Layers size={48} style={{ color: '#D1C7B7', marginBottom: 12, margin: '0 auto' }} />
                <h4 style={{ fontSize: '16px', fontWeight: 700, color: '#111827', margin: '0 0 6px 0' }}>
                  Chưa tìm thấy mẫu áo dài nào
                </h4>
                <p style={{ fontSize: '13px', color: '#6B7280', margin: '0 0 18px 0' }}>
                  Hãy thử thay đổi từ khóa tìm kiếm hoặc nhấn thêm mới áo dài.
                </p>
                <button onClick={openAddModal} className="ps-btn-add">
                  <Plus size={16} /> Thêm Áo Dài mới
                </button>
              </div>
            ) : viewMode === 'grid' ? (
              /* GRID VIEW */
              <div className="ps-products-grid">
                {displayProducts.map((p) => {
                  const isSelected = selectedProductId === p._id;
                  const isFav = Boolean(favorites[p._id]);
                  const catName = typeof p.categoryId === 'object' ? p.categoryId?.name : 'Áo dài cổ phục';
                  const primaryImg = resolveProductImg(p);

                  return (
                    <div
                      key={p._id}
                      onClick={() => {
                        setSelectedProductId(p._id);
                        setCarouselIdx(0);
                        setIsDescExpanded(false);
                        setIsDrawerOpen(true);
                      }}
                      className={`ps-card ${isSelected ? 'selected' : ''}`}
                    >
                      {/* Thumbnail with Badge & Fav */}
                      <div className="ps-card-img-wrap" style={{ backgroundColor: '#F3EFE8' }}>
                        {primaryImg && (
                          <img
                            src={primaryImg}
                            alt={p.name}
                            className="ps-card-img"
                            onError={(e) => {
                              (e.currentTarget as HTMLImageElement).style.display = 'none';
                            }}
                          />
                        )}

                        {/* Status Badge */}
                        {renderProductStatusBadge(p)}

                        {/* Heart Favorite Button */}
                        <button
                          type="button"
                          onClick={(e) => toggleFavorite(e, p._id)}
                          className="ps-card-fav"
                          title="Lưu yêu thích"
                        >
                          <Heart
                            size={16}
                            fill={isFav ? '#DC2626' : 'none'}
                            color={isFav ? '#DC2626' : '#6B7280'}
                          />
                        </button>
                      </div>

                      {/* Card Body */}
                      <div className="ps-card-body">
                        <h4 className="ps-card-title" title={p.name}>
                          {p.name}
                        </h4>
                        <div className="ps-card-cat">{catName}</div>

                        {/* Color Swatches */}
                        <div className="ps-card-swatches">
                          {(p.colors && p.colors.length > 0 ? p.colors : ['#DC2626', '#E11D48', '#E5E7EB']).slice(0, 4).map((c, i) => (
                            <span
                              key={i}
                              className="ps-swatch"
                              style={{
                                backgroundColor:
                                  c.toLowerCase() === 'red' || c === 'Đỏ' ? '#DC2626' :
                                  c.toLowerCase() === 'gold' || c === 'Vàng' ? '#F59E0B' :
                                  c.toLowerCase() === 'pink' || c === 'Hồng' ? '#EC4899' :
                                  c.toLowerCase() === 'blue' || c === 'Xanh dương' ? '#2563EB' :
                                  c.toLowerCase() === 'white' || c === 'Trắng' ? '#FFFFFF' :
                                  c.toLowerCase() === 'black' || c === 'Đen' ? '#111827' : c,
                              }}
                            />
                          ))}
                        </div>

                        {/* Size Pills */}
                        <div className="ps-card-sizes">
                          {(p.sizes && p.sizes.length > 0 ? p.sizes : ['S', 'M', 'L', 'XL']).map((sz) => (
                            <span key={sz} className="ps-size-pill">
                              {sz}
                            </span>
                          ))}
                        </div>

                        {/* Card Footer: Price & More menu */}
                        <div className="ps-card-footer">
                          <div>
                            <div className="ps-card-price">
                              {(p.basePrice ?? (p as any).price ?? 500000).toLocaleString('vi-VN')}đ <span>/ ngày</span>
                            </div>
                            <div className="ps-card-deposit">
                              Cọc: {(p.depositAmount ?? 200000).toLocaleString('vi-VN')}đ
                            </div>
                            <div className="ps-card-deposit" style={{ color: p.replacementValue ? '#047857' : '#9CA3AF', fontSize: '11px', fontWeight: 600 }}>
                              Bồi hoàn HĐ: {p.replacementValue ? `${p.replacementValue.toLocaleString('vi-VN')}đ` : 'Chưa có'}
                            </div>
                            {p.rentalPriceSuggestion?.eligible && (
                              <button
                                type="button"
                                onClick={(event) => { event.stopPropagation(); openEditModal(p); }}
                                style={{ marginTop: 6, border: '1px solid #F59E0B', borderRadius: 6, background: '#FFFBEB', color: '#92400E', padding: '4px 7px', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                              >
                                Đề xuất giảm {p.rentalPriceSuggestion.discountPercent}% (TB {p.rentalPriceSuggestion.rentalCount} lượt/áo)
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedProductId(p._id);
                              setCarouselIdx(0);
                              setIsDrawerOpen(true);
                            }}
                            className="ps-card-menu-btn"
                            title="Tùy chọn"
                          >
                            <MoreHorizontal size={16} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              /* LIST VIEW TABLE */
              <div className="ps-table-card">
                <table className="ps-table">
                  <thead>
                    <tr>
                      <th className="ps-th">SẢN PHẨM</th>
                      <th className="ps-th">DANH MỤC</th>
                      <th className="ps-th">KÍCH CỠ</th>
                      <th className="ps-th">GIÁ THUÊ</th>
                      <th className="ps-th">TIỀN CỌC</th>
                      <th className="ps-th">BỒI HOÀN HĐ</th>
                      <th className="ps-th">TRẠNG THÁI</th>
                      <th className="ps-th" style={{ textAlign: 'right' }}>THAO TÁC</th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayProducts.map((p) => {
                      const isSelected = selectedProductId === p._id;
                      const catName = typeof p.categoryId === 'object' ? p.categoryId?.name : 'Áo dài cổ phục';
                      const primaryImg = resolveProductImg(p);

                      return (
                        <tr
                          key={p._id}
                          onClick={() => {
                            setSelectedProductId(p._id);
                            setCarouselIdx(0);
                            setIsDescExpanded(false);
                            setIsDrawerOpen(true);
                          }}
                          className={`ps-tr ${isSelected ? 'selected' : ''}`}
                        >
                          <td className="ps-td">
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                              {primaryImg ? (
                                <img
                                  src={primaryImg}
                                  alt={p.name}
                                  style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'cover', backgroundColor: '#F3EFE8' }}
                                  onError={(e) => {
                                    (e.currentTarget as HTMLImageElement).style.display = 'none';
                                  }}
                                />
                              ) : (
                                <div
                                  style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: '#F3EFE8', flexShrink: 0 }}
                                  aria-hidden="true"
                                />
                              )}
                              <div>
                                <strong style={{ fontSize: '13.5px', color: '#111827', display: 'block' }}>
                                  {p.name}
                                </strong>
                                <span style={{ fontSize: '11.5px', color: '#6B7280' }}>
                                  Mã: #{p._id.slice(-6).toUpperCase()}
                                </span>
                              </div>
                            </div>
                          </td>

                          <td className="ps-td" style={{ color: '#4B5563', fontWeight: 600 }}>
                            {catName}
                          </td>

                          <td className="ps-td">
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                              {(p.sizes || ['S', 'M', 'L']).map((s) => (
                                <span key={s} className="ps-size-pill">
                                  {s}
                                </span>
                              ))}
                            </div>
                          </td>

                          <td className="ps-td">
                            <strong style={{ color: '#111827', fontSize: '13.5px' }}>
                              {(p.basePrice ?? 500000).toLocaleString('vi-VN')}đ
                            </strong>
                          </td>

                          <td className="ps-td" style={{ color: '#6B7280' }}>
                            {(p.depositAmount ?? 200000).toLocaleString('vi-VN')}đ
                          </td>

                          <td className="ps-td">
                            <span style={{ color: p.replacementValue ? '#047857' : '#9CA3AF', fontWeight: p.replacementValue ? 700 : 500, fontSize: '13px' }}>
                              {p.replacementValue ? `${p.replacementValue.toLocaleString('vi-VN')}đ` : 'Chưa có'}
                            </span>
                          </td>

                          <td className="ps-td">
                            {renderProductStatusBadge(p, { position: 'static' })}
                          </td>

                          <td className="ps-td" style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditModal(p);
                              }}
                              style={{
                                padding: '6px 12px',
                                borderRadius: '6px',
                                border: '1px solid #D1D5DB',
                                background: '#FFFFFF',
                                fontSize: '12px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                color: '#374151',
                                marginRight: 6,
                              }}
                            >
                              Sửa
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedProductId(p._id);
                                setIsDrawerOpen(true);
                              }}
                              className="ps-card-menu-btn"
                              style={{ display: 'inline-flex' }}
                            >
                              <MoreHorizontal size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* 6. Pagination Footer */}
            <div className="ps-pagination">
              <span style={{ color: '#6B7280', fontWeight: 600 }}>
                Hiển thị {displayProducts.length} trên tổng số {prodTotal || displayProducts.length} sản phẩm
              </span>

              <div className="ps-pagination-controls">
                <button
                  type="button"
                  disabled={prodPage <= 1}
                  onClick={() => setProdPage((pg) => Math.max(1, pg - 1))}
                  className="ps-page-btn"
                >
                  <ChevronLeft size={16} />
                </button>

                {Array.from({ length: totalPages }, (_, i) => i + 1).map((pg) => (
                  <button
                    key={pg}
                    type="button"
                    onClick={() => setProdPage(pg)}
                    className={`ps-page-btn ${prodPage === pg ? 'active' : ''}`}
                  >
                    {pg}
                  </button>
                ))}

                <button
                  type="button"
                  disabled={prodPage >= totalPages}
                  onClick={() => setProdPage((pg) => Math.min(totalPages, pg + 1))}
                  className="ps-page-btn"
                >
                  <ChevronRight size={16} />
                </button>
              </div>

              <span style={{ color: '#6B7280', fontSize: '12px' }}>
                {prodLimit || 8} sản phẩm / trang
              </span>
            </div>
          </>
        )}
      </main>

      {/* 7. RIGHT DETAIL DRAWER (Chi tiết sản phẩm) */}
      {isDrawerOpen && selectedProduct && collectionTab === 'products' && (
        <>
          <div
            className="ps-drawer-overlay"
            onClick={() => setIsDrawerOpen(false)}
          />
          <aside className="ps-drawer">
            {/* Drawer Header */}
            <div className="ps-drawer-header">
              <h3 className="ps-drawer-title">Chi tiết sản phẩm</h3>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(false)}
                className="ps-drawer-close"
                title="Đóng chi tiết"
              >
                <X size={18} />
              </button>
            </div>

            {/* Scrollable Container holding carousel, meta, sticky tabs, and content */}
            <div className="ps-drawer-scrollable">
              {/* Gallery Carousel */}
              <div className="ps-carousel-wrap">
                <div className="ps-carousel-main" style={{ backgroundColor: '#F3EFE8' }}>
                  {(productGallery[carouselIdx] || resolveProductImg(selectedProduct)) && (
                    <img
                      src={productGallery[carouselIdx] || resolveProductImg(selectedProduct)}
                      alt={selectedProduct.name}
                      className="ps-carousel-main-img"
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  )}

                  {productGallery.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setCarouselIdx((i) => (i > 0 ? i - 1 : productGallery.length - 1))}
                        className="ps-carousel-arrow prev"
                        title="Ảnh trước"
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCarouselIdx((i) => (i < productGallery.length - 1 ? i + 1 : 0))}
                        className="ps-carousel-arrow next"
                        title="Ảnh kế tiếp"
                      >
                        <ChevronRight size={16} />
                      </button>
                    </>
                  )}
                </div>

                {/* Thumbnails Row (only when multiple images exist) */}
                {productGallery.length > 1 && (
                  <div className="ps-thumbnails-row">
                    {productGallery.slice(0, 4).map((imgUrl, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setCarouselIdx(idx)}
                        className={`ps-thumb-btn ${carouselIdx === idx ? 'active' : ''}`}
                      >
                        <img
                          src={imgUrl}
                          alt={`Thumb ${idx + 1}`}
                          className="ps-thumb-img"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).style.display = 'none';
                          }}
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Product Meta & Quick Action Buttons */}
              <div className="ps-drawer-info">
                <div className="ps-drawer-badge-row">
                  {renderProductStatusBadge(selectedProduct, { position: 'static' })}
                </div>

                <h3 className="ps-drawer-prod-title">{selectedProduct.name}</h3>
                <div className="ps-drawer-prod-cat">
                  {typeof selectedProduct.categoryId === 'object' ? selectedProduct.categoryId?.name : 'Áo dài cổ phục'}
                </div>

                {(() => {
                  const rawAvg = Number(
                    (selectedProduct as any)?.rating?.averageRating ??
                      (selectedProduct as any)?.rating?.average ??
                      (selectedProduct as any)?.averageRating ??
                      0,
                  );
                  const rawCount = Number(
                    (selectedProduct as any)?.rating?.totalReviews ??
                      (selectedProduct as any)?.rating?.count ??
                      (selectedProduct as any)?.reviewCount ??
                      0,
                  );
                  return (
                    <div className="ps-drawer-rating">
                      <Star
                        size={14}
                        fill={rawCount > 0 ? '#F59E0B' : 'none'}
                        color={rawCount > 0 ? '#F59E0B' : '#9CA3AF'}
                      />
                      {rawCount > 0 ? (
                        <>
                          <span>{rawAvg.toFixed(1)}</span>
                          <span style={{ color: '#6B7280', fontWeight: 500 }}>
                            ({rawCount} đánh giá)
                          </span>
                        </>
                      ) : (
                        <span style={{ color: '#6B7280', fontWeight: 500 }}>
                          Chưa có đánh giá
                        </span>
                      )}
                    </div>
                  );
                })()}

                <div className="ps-drawer-quick-actions">
                  <button
                    type="button"
                    onClick={() => handleOpenPublicProduct(selectedProduct)}
                    className="ps-btn-quick"
                    title={
                      selectedProduct.status !== 'ACTIVE'
                        ? 'Chỉ có thể xem khi sản phẩm đang mở bán công khai'
                        : 'Mở trang chi tiết sản phẩm trên web ở tab mới'
                    }
                  >
                    <ExternalLink size={13} />
                    <span>Xem trên cửa hàng</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(selectedProduct)}
                    className="ps-btn-quick"
                  >
                    <Pencil size={13} />
                    <span>Chỉnh sửa</span>
                  </button>
                </div>
              </div>

              {/* 4 Tabs (Sticky under header) */}
              <div className="ps-drawer-tabs">
                <button
                  type="button"
                  onClick={() => setActiveDrawerTab('info')}
                  className={`ps-drawer-tab-btn ${activeDrawerTab === 'info' ? 'active' : ''}`}
                >
                  Thông tin
                </button>
                <button
                  type="button"
                  onClick={() => setActiveDrawerTab('variants')}
                  className={`ps-drawer-tab-btn ${activeDrawerTab === 'variants' ? 'active' : ''}`}
                >
                  Biến thể &amp; Tồn kho
                </button>
                <button
                  type="button"
                  onClick={() => setActiveDrawerTab('images')}
                  className={`ps-drawer-tab-btn ${activeDrawerTab === 'images' ? 'active' : ''}`}
                >
                  Hình ảnh
                </button>
                <button
                  type="button"
                  onClick={() => setActiveDrawerTab('tags')}
                  className={`ps-drawer-tab-btn ${activeDrawerTab === 'tags' ? 'active' : ''}`}
                >
                  Thẻ thông minh
                </button>
              </div>

              {/* Tab Content Area */}
              <div className="ps-tab-content">
                {activeDrawerTab === 'info' && (
                  <>
                    {/* THÔNG TIN CƠ BẢN */}
                    <div className="ps-section-header-clean">THÔNG TIN CƠ BẢN</div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Tên sản phẩm</span>
                      <span className="ps-info-value" style={{ fontWeight: 650 }}>{selectedProduct.name}</span>
                    </div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Danh mục</span>
                      <span className="ps-info-value" style={{ color: '#2563EB', cursor: 'pointer', fontWeight: 500 }}>
                        {typeof selectedProduct.categoryId === 'object' ? selectedProduct.categoryId?.name : 'Áo dài cổ phục'}
                      </span>
                    </div>

                    {providerStoreUrl && (
                      <div className="ps-info-row">
                        <span className="ps-info-label">Cửa hàng</span>
                        <a
                          href={providerStoreUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ps-info-value"
                          style={{
                            color: '#531320',
                            fontWeight: 650,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            textDecoration: 'none',
                          }}
                          title="Xem trang gian hàng của bạn trên web"
                        >
                          <span>Xem toàn bộ gian hàng</span>
                          <ExternalLink size={12} />
                        </a>
                      </div>
                    )}

                    <div className="ps-info-row">
                      <span className="ps-info-label">Mô tả</span>
                      <div className="ps-info-value">
                        {(() => {
                          const desc = selectedProduct.description?.trim() || '';
                          if (!desc) {
                            return <span style={{ color: '#9CA3AF' }}>Chưa cập nhật mô tả</span>;
                          }
                          const shouldTruncate = desc.length > 95;
                          return (
                            <span style={{ color: '#4B5563', lineHeight: 1.5 }}>
                              {isDescExpanded || !shouldTruncate ? desc : `${desc.slice(0, 95)}...`}
                              {shouldTruncate && (
                                <button
                                  type="button"
                                  onClick={() => setIsDescExpanded(!isDescExpanded)}
                                  style={{
                                    border: 'none',
                                    background: 'none',
                                    color: '#2563EB',
                                    fontWeight: 650,
                                    fontSize: '12px',
                                    cursor: 'pointer',
                                    marginLeft: 6,
                                    padding: 0,
                                  }}
                                >
                                  {isDescExpanded ? 'Thu gọn' : 'Xem thêm'}
                                </button>
                              )}
                            </span>
                          );
                        })()}
                      </div>
                    </div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Giá thuê / ngày</span>
                      <span className="ps-info-value" style={{ fontWeight: 750, color: '#111827', fontSize: '13.5px' }}>
                        {typeof selectedProduct.basePrice === 'number'
                          ? `${selectedProduct.basePrice.toLocaleString('vi-VN')}đ`
                          : 'Chưa thiết lập'}
                      </span>
                    </div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Tiền đặt cọc</span>
                      <span className="ps-info-value" style={{ fontWeight: 750, color: '#111827', fontSize: '13.5px' }}>
                        {typeof selectedProduct.depositAmount === 'number'
                          ? `${selectedProduct.depositAmount.toLocaleString('vi-VN')}đ`
                          : 'Chưa thiết lập'}
                      </span>
                    </div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Giá trị bồi hoàn HĐ</span>
                      <span className="ps-info-value" style={{ fontWeight: 750, color: selectedProduct.replacementValue ? '#047857' : '#9CA3AF', fontSize: '13.5px' }}>
                        {selectedProduct.replacementValue ? `${selectedProduct.replacementValue.toLocaleString('vi-VN')}đ` : 'Chưa thiết lập'}
                      </span>
                    </div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Trạng thái</span>
                      <span className="ps-info-value">
                        {renderProductStatusBadge(selectedProduct, { position: 'static' })}
                      </span>
                    </div>

                    {selectedProduct.moderationReason && (
                      <div
                        style={{
                          margin: '8px 0',
                          padding: '10px 12px',
                          borderRadius: '8px',
                          backgroundColor:
                            selectedProduct.moderationStatus === 'REJECTED'
                              ? '#FEF2F2'
                              : selectedProduct.moderationStatus === 'CHANGES_REQUESTED'
                              ? '#FFF7ED'
                              : '#FFFBEB',
                          border: `1px solid ${
                            selectedProduct.moderationStatus === 'REJECTED'
                              ? '#FECACA'
                              : selectedProduct.moderationStatus === 'CHANGES_REQUESTED'
                              ? '#FFEDD5'
                              : '#FDE68A'
                          }`,
                          fontSize: '12px',
                          lineHeight: 1.5,
                        }}
                      >
                        <strong
                          style={{
                            color:
                              selectedProduct.moderationStatus === 'REJECTED'
                                ? '#991B1B'
                                : selectedProduct.moderationStatus === 'CHANGES_REQUESTED'
                                ? '#C2410C'
                                : '#B45309',
                            display: 'block',
                            marginBottom: '2px',
                          }}
                        >
                          Ghi chú từ quản trị viên:
                        </strong>
                        <span style={{ color: '#374151' }}>{selectedProduct.moderationReason}</span>
                      </div>
                    )}

                    <div className="ps-section-divider" />

                    {/* THUỘC TÍNH */}
                    <div className="ps-section-header-clean">THUỘC TÍNH</div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Kích cỡ</span>
                      <div className="ps-info-value" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {selectedProduct.sizes && selectedProduct.sizes.length > 0 ? (
                          selectedProduct.sizes.map((sz) => (
                            <span key={sz} className="ps-size-pill">
                              {sz}
                            </span>
                          ))
                        ) : (
                          <span style={{ color: '#9CA3AF', fontSize: '12.5px' }}>Chưa cập nhật</span>
                        )}
                      </div>
                    </div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Màu sắc</span>
                      <div className="ps-info-value" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        {selectedProduct.colors && selectedProduct.colors.length > 0 ? (
                          selectedProduct.colors.slice(0, 6).map((c, i) => (
                            <span
                              key={i}
                              className="ps-swatch"
                              title={c}
                              style={{
                                width: 16,
                                height: 16,
                                backgroundColor:
                                  c.toLowerCase() === 'red' || c === 'Đỏ' ? '#DC2626' :
                                  c.toLowerCase() === 'gold' || c === 'Vàng' ? '#F59E0B' :
                                  c.toLowerCase() === 'pink' || c === 'Hồng' ? '#EC4899' :
                                  c.toLowerCase() === 'blue' || c === 'Xanh dương' ? '#2563EB' :
                                  c.toLowerCase() === 'white' || c === 'Trắng' ? '#FFFFFF' :
                                  c.toLowerCase() === 'black' || c === 'Đen' ? '#111827' : c,
                              }}
                            />
                          ))
                        ) : (
                          <span style={{ color: '#9CA3AF', fontSize: '12.5px' }}>Chưa cập nhật</span>
                        )}
                      </div>
                    </div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Chất liệu</span>
                      <span className="ps-info-value" style={{ color: selectedProduct.materials?.length ? '#374151' : '#9CA3AF' }}>
                        {selectedProduct.materials && selectedProduct.materials.length > 0
                          ? selectedProduct.materials.join(', ')
                          : 'Chưa cập nhật'}
                      </span>
                    </div>

                    <div className="ps-info-row">
                      <span className="ps-info-label">Dịp sử dụng</span>
                      <div className="ps-info-value" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {selectedProduct.occasions && selectedProduct.occasions.length > 0 ? (
                          selectedProduct.occasions.map((oc) => (
                            <span key={oc} className="ps-attr-tag">
                              {oc}
                            </span>
                          ))
                        ) : (
                          <span style={{ color: '#9CA3AF', fontSize: '12.5px' }}>Chưa cập nhật</span>
                        )}
                      </div>
                    </div>

                    {Array.isArray((selectedProduct as any).styles) && (selectedProduct as any).styles.length > 0 && (
                      <div className="ps-info-row">
                        <span className="ps-info-label">Phong cách</span>
                        <div className="ps-info-value" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {(selectedProduct as any).styles.map((st: string) => (
                            <span key={st} className="ps-attr-tag">{st}</span>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}

                {activeDrawerTab === 'variants' && (() => {
                  const invRows = (Array.isArray(inventorySummary) ? inventorySummary : []).filter(
                    (row: any) => String(row?.productId?._id || row?.productId || row?._id || '') === String(selectedProduct._id),
                  );
                  const realVariants: any[] = Array.isArray((selectedProduct as any).variants)
                    ? (selectedProduct as any).variants
                    : [];
                  return (
                    <div>
                      <div className="ps-section-header-clean">BIẾN THỂ &amp; TỒN KHO THỰC TẾ</div>
                      {realVariants.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {realVariants.map((v: any, idx: number) => {
                            const qty = v.availableCount ?? v.availableQuantity ?? v.stock ?? v.quantity;
                            return (
                              <div
                                key={v._id || `${v.size}-${v.color}-${idx}`}
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  padding: '10px 12px',
                                  background: '#FAF8F5',
                                  border: '1px solid #E8E2D5',
                                  borderRadius: 8,
                                  fontSize: '12.5px',
                                }}
                              >
                                <div>
                                  <strong>{v.size ? `Size ${v.size}` : 'Mặc định'}</strong>
                                  {v.color ? ` · Màu ${v.color}` : ''}
                                  {v.sku && (
                                    <span style={{ display: 'block', fontSize: '11px', color: '#6B7280' }}>
                                      SKU: {v.sku}
                                    </span>
                                  )}
                                </div>
                                <div style={{ textAlign: 'right' }}>
                                  <span style={{ color: typeof qty === 'number' && qty > 0 ? '#059669' : '#6B7280', fontWeight: 700 }}>
                                    {typeof qty === 'number' ? `${qty} chiếc` : 'Xem tab Kho'}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : invRows.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {invRows.map((row: any, idx: number) => (
                            <div
                              key={idx}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '10px 12px',
                                background: '#FAF8F5',
                                border: '1px solid #E8E2D5',
                                borderRadius: 8,
                                fontSize: '12.5px',
                              }}
                            >
                              <div>
                                <strong>{row.size ? `Size ${row.size}` : 'Tổng kho sản phẩm'}</strong>
                                {row.color ? ` · Màu ${row.color}` : ''}
                              </div>
                              <div style={{ textAlign: 'right', color: '#059669', fontWeight: 700 }}>
                                {Number(row.available ?? row.availableCount ?? 0)} / {Number(row.total ?? row.totalCount ?? 0)} sẵn sàng
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div style={{ fontSize: '12.5px', color: '#6B7280', padding: '12px', background: '#F8FAFC', borderRadius: 8, border: '1px dashed #CBD5E1' }}>
                          Chưa có dữ liệu tồn kho theo biến thể. Vui lòng kiểm tra hoặc nhập hiện vật trong tab <strong>Kho hiện vật</strong>.
                        </div>
                      )}
                    </div>
                  );
                })()}

                {activeDrawerTab === 'images' && (
                  <div>
                    <div className="ps-section-header-clean">BỘ SƯU TẬP ẢNH HIỆN VẬT</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
                      {productGallery.map((img, i) => (
                        <img
                          key={i}
                          src={img}
                          alt="Gallery"
                          onClick={() => setCarouselIdx(i)}
                          style={{
                            width: '100%',
                            height: 110,
                            objectFit: 'cover',
                            borderRadius: 8,
                            border: carouselIdx === i ? '2px solid #881337' : '1px solid #E5E7EB',
                            cursor: 'pointer',
                          }}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {activeDrawerTab === 'tags' && (() => {
                  const realTags: string[] = Array.isArray((selectedProduct as any).tags)
                    ? (selectedProduct as any).tags.filter(Boolean)
                    : [];
                  return (
                    <div>
                      <div className="ps-section-header-clean">THẺ TỪ KHÓA SẢN PHẨM</div>
                      {realTags.length > 0 ? (
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {realTags.map((tg) => (
                            <span
                              key={tg}
                              style={{
                                padding: '4px 10px',
                                borderRadius: 999,
                                backgroundColor: '#FAF4EB',
                                color: '#4A0E17',
                                border: '1px solid #E5DFD5',
                                fontSize: '11.5px',
                                fontWeight: 650,
                              }}
                            >
                              #{tg}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <div style={{ fontSize: '12.5px', color: '#6B7280' }}>
                          Sản phẩm chưa gắn thẻ từ khóa nào.
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Sticky Bottom Action Bar */}
            <div className="ps-drawer-footer">
              <button
                type="button"
                onClick={() => handleDuplicateProduct(selectedProduct)}
                className="ps-btn-footer"
              >
                <Copy size={13} />
                <span>Nhân bản</span>
              </button>

              <button
                type="button"
                onClick={() => void handleToggleVisibility(selectedProduct)}
                disabled={visibilityBusyId === selectedProduct._id}
                className="ps-btn-footer"
              >
                {selectedProduct.status === 'ACTIVE' ? <EyeOff size={13} /> : <Eye size={13} />}
                <span>
                  {selectedProduct.status === 'DRAFT'
                    ? 'Hoàn tất & đăng bán'
                    : selectedProduct.status === 'ACTIVE'
                      ? 'Ẩn sản phẩm'
                      : 'Hiện sản phẩm'}
                </span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const deleted = await handleDeleteProduct(selectedProduct._id, selectedProduct.name);
                  if (deleted) {
                    setIsDrawerOpen(false);
                    setSelectedProductId(null);
                  }
                }}
                className="ps-btn-footer ps-btn-delete"
              >
                <Trash2 size={13} />
                <span>Xóa sản phẩm</span>
              </button>
            </div>
          </aside>
        </>
      )}
    </div>
  );
}
