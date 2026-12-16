import React, { useState, useEffect, useRef } from 'react';
import type { ChangeEvent } from 'react';
import {
  X,
  Plus,
  Play,
  ChevronLeft,
  ChevronRight,
  Bold,
  Italic,
  Underline,
  List as ListIcon,
  Quote,
  Link2,
  Image as ImageIcon,
  Check,
  Sparkles,
  RefreshCw,
  Camera,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Clock,
} from 'lucide-react';
import { SmartTagEditor } from '../../smart-tagging/components/SmartTagEditor';
import { ProductDraftSuggestion } from './ProductDraftSuggestion';
import { SizeChartEditor } from '../size-chart/SizeChartEditor';
import { productsApi } from '../api/providerDashboardApi';
import {
  colorLabels,
  colorSwatches,
  materialLabels,
} from '../constants';
import type { useProviderInventoryState } from '../inventory/useProviderInventoryState';
import { getImageUrl } from '../shared/mediaHelpers';
import type { VariantRow } from '../types';
import type { useProductWizardState } from './useProductWizardState';
import type { useProviderProductsState } from './useProviderProductsState';
import './productWizardFigma.css';

const SMART_TAG_LABELS: Record<string, string> = {
  TRUYEN_THONG: 'Áo dài truyền thống',
  CACH_TAN: 'Áo dài cách tân',
  PHA_CACH: 'Phong cách phá cách',
  PHU_HOP_LE_CUOI: 'Lễ cưới & Đám hỏi',
  CHUP_ANH_KY_YEU: 'Chụp ảnh kỷ yếu',
  LE_HOI_TRUYEN_THONG: 'Lễ hội & Tết',
  BIEU_DIEN_SU_KIEN: 'Biểu diễn & Sự kiện',
  DAO_PHO: 'Dạo phố & Chụp ảnh',
};

interface ProductPriceHistoryItem {
  id: string;
  price: number;
  depositAmount: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  isCurrent: boolean;
  note: string | null;
}

type ProductWizardModalProps = Pick<
  ReturnType<typeof useProductWizardState>,
  | 'isModalOpen'
  | 'editingProduct'
  | 'wizardStep'
  | 'setWizardStep'
  | 'prodName'
  | 'setProdName'
  | 'prodCategoryId'
  | 'setProdCategoryId'
  | 'prodStatus'
  | 'setProdStatus'
  | 'prodBasePrice'
  | 'setProdBasePrice'
  | 'prodDepositAmount'
  | 'setProdDepositAmount'
  | 'prodReplacementValue'
  | 'setProdReplacementValue'
  | 'prodDescription'
  | 'setProdDescription'
  | 'uploadingImages'
  | 'prodImages'
  | 'uploadingVideos'
  | 'prodVideos'
  | 'editInvSummary'
  | 'prodSizes'
  | 'setProdSizes'
  | 'prodColors'
  | 'setProdColors'
  | 'prodMaterials'
  | 'setProdMaterials'
  | 'prodCustomTags'
  | 'setProdCustomTags'
  | 'customTagInput'
  | 'setCustomTagInput'
  | 'variants'
  | 'setVariants'
  | 'prodColorImages'
  | 'uploadingColor'
  | 'createdDraftId'
  | 'setActiveTagCodes'
  | 'savingDraft'
  | 'activeTagCodes'
> &
  Pick<ReturnType<typeof useProviderProductsState>, 'categories'> &
  Pick<
    ReturnType<typeof useProviderInventoryState>,
    | 'setAddInvProductId'
    | 'setIsAddInventoryOpen'
    | 'variantBusy'
    | 'setVariantEditRow'
    | 'setVariantEditQty'
  > & {
    handleWizardCancel: () => Promise<void>;
    handleImageChange: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
    removeImage: (index: number) => void;
    handleVideoChange: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
    removeVideo: (index: number) => void;
    handleRemoveVariant: (row: any) => Promise<void>;
    updateVariantRow: (idx: number, field: keyof VariantRow, value: string | number) => void;
    removeVariantRow: (idx: number) => void;
    addVariantRow: () => void;
    colorsNeedingImages: () => string[];
    handleColorImageChange: (color: string, e: ChangeEvent<HTMLInputElement>) => Promise<void>;
    removeColorImage: (color: string, index: number) => void;
    handleWizardFinish: () => Promise<void>;
    handleWizardBack: () => void;
    handleWizardNext: () => Promise<void>;
    /** Edit-mode stepper click; entering step 3 saves new name/description first (with a confirm). */
    handleWizardGoTo: (step: number) => Promise<void>;
    handlePrepareSizeChart: () => Promise<void>;
  };

export function ProductWizardModal({
  isModalOpen,
  handleWizardCancel,
  editingProduct,
  wizardStep,
  prodName,
  setProdName,
  prodCategoryId,
  setProdCategoryId,
  categories,
  prodStatus,
  setProdStatus,
  prodBasePrice,
  setProdBasePrice,
  prodDepositAmount,
  setProdDepositAmount,
  prodReplacementValue,
  setProdReplacementValue,
  prodDescription,
  setProdDescription,
  handleImageChange,
  uploadingImages,
  prodImages,
  removeImage,
  handleVideoChange,
  uploadingVideos,
  prodVideos,
  removeVideo,
  setAddInvProductId,
  setIsAddInventoryOpen,
  editInvSummary,
  prodSizes,
  setProdSizes,
  prodColors,
  setProdColors,
  prodMaterials,
  setProdMaterials,
  prodCustomTags,
  setProdCustomTags,
  customTagInput,
  setCustomTagInput,
  variantBusy,
  setVariantEditRow,
  setVariantEditQty,
  handleRemoveVariant,
  variants,
  setVariants,
  updateVariantRow,
  removeVariantRow,
  addVariantRow: _addVariantRow,
  colorsNeedingImages,
  prodColorImages,
  uploadingColor,
  handleColorImageChange,
  removeColorImage,
  createdDraftId,
  setActiveTagCodes,
  handleWizardFinish,
  handleWizardBack,
  handleWizardNext,
  handleWizardGoTo,
  handlePrepareSizeChart,
  savingDraft,
  activeTagCodes,
}: ProductWizardModalProps) {
  // Local state for live preview carousel & extra cultural fields from Figma
  const [previewIdx, setPreviewIdx] = useState<number>(0);
  const [designStory, setDesignStory] = useState<string>('');
  const [materialOrigin, setMaterialOrigin] = useState<string>('');
  const [fitTips, setFitTips] = useState<string>('');
  const [customTagError, setCustomTagError] = useState('');
  const [sizeChartPending, setSizeChartPending] = useState(false);
  const [priceHistory, setPriceHistory] = useState<ProductPriceHistoryItem[]>([]);
  const [priceHistoryOpen, setPriceHistoryOpen] = useState(false);
  const [priceHistoryLoading, setPriceHistoryLoading] = useState(false);
  const [priceHistoryError, setPriceHistoryError] = useState('');
  const [priceHistoryLoadedFor, setPriceHistoryLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    setPriceHistory([]);
    setPriceHistoryOpen(false);
    setPriceHistoryError('');
    setPriceHistoryLoadedFor(null);
  }, [editingProduct?._id]);

  const loadPriceHistory = async () => {
    if (!editingProduct) return;
    setPriceHistoryLoading(true);
    setPriceHistoryError('');
    try {
      const response = await productsApi.getPriceHistory<{
        data: ProductPriceHistoryItem[];
      }>(editingProduct._id, 1, 10);
      setPriceHistory(Array.isArray(response?.data) ? response.data : []);
      setPriceHistoryLoadedFor(editingProduct._id);
    } catch (error: any) {
      setPriceHistoryError(error?.message || 'Không thể tải lịch sử giá.');
    } finally {
      setPriceHistoryLoading(false);
    }
  };

  const togglePriceHistory = () => {
    if (!editingProduct) return;
    const nextOpen = !priceHistoryOpen;
    setPriceHistoryOpen(nextOpen);
    if (nextOpen && priceHistoryLoadedFor !== editingProduct._id) {
      void loadPriceHistory();
    }
  };

  const formatPriceDate = (value: string) =>
    new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(value));

  const addCustomTag = () => {
    const label = customTagInput.trim().replace(/\s+/g, ' ');
    if (label.length < 2 || label.length > 30) {
      setCustomTagError('Thẻ phải dài từ 2 đến 30 ký tự.');
      return;
    }
    if (prodCustomTags.length >= 3) {
      setCustomTagError('Mỗi sản phẩm chỉ được đề xuất tối đa 3 thẻ riêng.');
      return;
    }
    const duplicate = prodCustomTags.some(
      (tag) => tag.localeCompare(label, 'vi', { sensitivity: 'base' }) === 0,
    );
    if (duplicate) {
      setCustomTagError('Thẻ này đã được thêm.');
      return;
    }
    setProdCustomTags((tags) => [...tags, label]);
    setCustomTagInput('');
    setCustomTagError('');
  };

  const removeCustomTag = (label: string) => {
    setProdCustomTags((tags) => tags.filter((tag) => tag !== label));
    setCustomTagError('');
  };

  // Step 2: Variants & Inventory State
  const [selectedVariantIdx, setSelectedVariantIdx] = useState<number>(0);
  const [variantPreviewIdx, setVariantPreviewIdx] = useState<number>(0);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<number>>(new Set());
  const colorFileInputRef = useRef<HTMLInputElement>(null);
  // The native file chooser can return before React commits a state update.
  // Keep the target color in a ref so a row click always has its color when
  // the file input change event fires.
  const targetUploadColorRef = useRef<string | null>(null);

  // Figma 368:297 Attribute definitions
  const ALL_SIZES = ['S', 'M', 'L', 'XL', 'XXL'];

  const ALL_COLORS: { key: string; label: string; swatch: string }[] = [
    { key: 'RED', label: 'Đỏ', swatch: '#881337' },
    { key: 'PINK', label: 'Hồng', swatch: '#EC4899' },
    { key: 'WHITE', label: 'Trắng', swatch: '#FFFFFF' },
    { key: 'GOLD', label: 'Vàng', swatch: '#F59E0B' },
    { key: 'BLUE', label: 'Xanh dương', swatch: '#3B82F6' },
    { key: 'GREEN', label: 'Xanh lá', swatch: '#10B981' },
    { key: 'BLACK', label: 'Đen', swatch: '#231F20' },
  ];

  const ALL_MATERIALS: { key: string; label: string }[] = [
    { key: 'SILK', label: 'Lụa tơ tằm' },
    { key: 'BROCADE', label: 'Gấm' },
    { key: 'VELVET', label: 'Nhung' },
    { key: 'ORGANZA', label: 'Voan' },
    { key: 'KATE', label: 'Kate' },
    { key: 'OTHER', label: 'Khác' },
  ];

  const generateSku = (name: string, color: string, size: string): string => {
    const rawName = (name || '').trim();
    let cleaned = rawName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toUpperCase();
    cleaned = cleaned.replace(/^AO\s*DAI\s*/i, '').replace(/[^A-Z0-9]/g, '');
    const shortSlug = cleaned.slice(0, 8) || (rawName ? 'AD' : 'NEW');
    const colorCode = (color || 'MAU').toUpperCase();
    const sizeCode = (size || 'SZ').toUpperCase();
    return `AD-${shortSlug}-${colorCode}-${sizeCode}`;
  };

  const generateMatrixRows = (
    sizes: string[],
    colors: string[],
    materials: string[],
    existingList: VariantRow[]
  ): VariantRow[] => {
    if (sizes.length === 0 || colors.length === 0) {
      return [];
    }
    const sList = sizes;
    const cList = colors;
    const mList = materials.length > 0 ? materials : ['SILK'];

    // Map existing quantities by composite key `${size}_${color}_${material}`
    const existingQtyMap = new Map<string, number>();
    existingList.forEach((v) => {
      existingQtyMap.set(`${v.size}_${v.color}_${v.material}`, Number(v.quantity) || 1);
    });

    const rows: VariantRow[] = [];
    for (const c of cList) {
      for (const s of sList) {
        for (const m of mList) {
          const key = `${s}_${c}_${m}`;
          const existingQty = existingQtyMap.get(key);
          const qty = existingQty !== undefined ? existingQty : 1;
          rows.push({
            size: s,
            color: c,
            material: m,
            quantity: qty,
            condition: 'GOOD',
          });
        }
      }
    }
    return rows;
  };

  const handleToggleSize = (sz: string) => {
    const isRemoving = prodSizes.includes(sz);
    const updated = isRemoving
      ? prodSizes.filter((s) => s !== sz)
      : [...prodSizes, sz];
    setProdSizes(updated);

    if (isRemoving) {
      // Remove only variants that match the deselected size
      setVariants((prev) => prev.filter((v) => v.size !== sz));
    } else if (prodColors.length > 0) {
      // Add missing combinations for newly selected size
      const mats = prodMaterials.length > 0 ? prodMaterials : ['SILK'];
      const newRows: VariantRow[] = [];
      for (const c of prodColors) {
        for (const m of mats) {
          const exists = variants.some((v) => v.size === sz && v.color === c && v.material === m);
          if (!exists) {
            newRows.push({ size: sz, color: c, material: m, quantity: 1, condition: 'GOOD' });
          }
        }
      }
      if (newRows.length > 0) {
        setVariants((prev) => [...prev, ...newRows]);
      }
    }
  };

  // Add missing size × colour × material combinations for newly selected colours.
  const addVariantRowsForColors = (cols: string[]) => {
    if (prodSizes.length === 0) return;
    const mats = prodMaterials.length > 0 ? prodMaterials : ['SILK'];
    const newRows: VariantRow[] = [];
    for (const col of cols) {
      for (const s of prodSizes) {
        for (const m of mats) {
          const exists = variants.some((v) => v.size === s && v.color === col && v.material === m);
          if (!exists) {
            newRows.push({ size: s, color: col, material: m, quantity: 1, condition: 'GOOD' });
          }
        }
      }
    }
    if (newRows.length > 0) {
      setVariants((prev) => [...prev, ...newRows]);
    }
  };

  const handleToggleColor = (col: string) => {
    const isRemoving = prodColors.includes(col);
    const updated = isRemoving
      ? prodColors.filter((c) => c !== col)
      : [...prodColors, col];
    setProdColors(updated);

    if (isRemoving) {
      // Remove only variants that match the deselected color
      setVariants((prev) => prev.filter((v) => v.color !== col));
    } else {
      addVariantRowsForColors([col]);
    }
  };

  // UC-C10: select the colours suggested from the photos in a single update
  // (toggling them one by one would each read the same stale prodColors).
  const handleAddColors = (cols: string[]) => {
    const toAdd = cols.filter((col) => !prodColors.includes(col));
    if (toAdd.length === 0) return;
    setProdColors([...prodColors, ...toAdd]);
    addVariantRowsForColors(toAdd);
  };

  const handleToggleMaterial = (mat: string) => {
    const updated = prodMaterials.includes(mat)
      ? prodMaterials.filter((m) => m !== mat)
      : [...prodMaterials, mat];
    setProdMaterials(updated);
  };

  const handleRegenerateMatrix = () => {
    const newRows = generateMatrixRows(prodSizes, prodColors, prodMaterials, variants);
    setVariants(newRows);
  };

  const handleDeleteRow = (idx: number) => {
    removeVariantRow(idx);
    setSelectedRowIds((prev) => {
      const next = new Set<number>();
      prev.forEach((id) => {
        if (id < idx) next.add(id);
        else if (id > idx) next.add(id - 1);
      });
      return next;
    });
    if (selectedVariantIdx === idx) {
      setSelectedVariantIdx(0);
    } else if (selectedVariantIdx > idx) {
      setSelectedVariantIdx((prev) => Math.max(0, prev - 1));
    }
  };

  const handleBulkDelete = () => {
    if (selectedRowIds.size === 0) return;
    setVariants((prev) => prev.filter((_, idx) => !selectedRowIds.has(idx)));
    setSelectedRowIds(new Set());
    setSelectedVariantIdx(0);
  };

  const handleTriggerUploadColor = (color: string) => {
    targetUploadColorRef.current = color;
    if (colorFileInputRef.current) {
      colorFileInputRef.current.value = '';
      colorFileInputRef.current.click();
    }
  };

  const handleColorFileSelected = (e: ChangeEvent<HTMLInputElement>) => {
    const color = targetUploadColorRef.current;
    if (color && e.target.files && e.target.files.length > 0) {
      void handleColorImageChange(color, e).finally(() => {
        targetUploadColorRef.current = null;
      });
    }
  };

  // Lock background scroll when modal is open
  useEffect(() => {
    if (isModalOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isModalOpen]);

  // Reset preview carousel index if images change
  useEffect(() => {
    setPreviewIdx(0);
  }, [prodImages.length]);

  if (!isModalOpen) return null;

  // Build gallery array for Live Preview
  const previewGallery = prodImages.length > 0
    ? prodImages.map((img) => getImageUrl(img))
    : [];

  const currentPreviewImg = previewGallery[previewIdx] || previewGallery[0] || '';

  const selectedCategoryName =
    categories.find((c) => (c._id || c.id) === prodCategoryId)?.name || '';

  const previewBasePrice = prodBasePrice ? Number(prodBasePrice) : null;
  const previewDeposit = prodDepositAmount ? Number(prodDepositAmount) : null;

  const stepsList = [
    { n: 1, title: 'Thông tin cơ bản', sub: 'Tên, mô tả, hình ảnh' },
    { n: 2, title: 'Biến thể & Bảng size', sub: 'Kích cỡ, số đo, tồn kho' },
    { n: 3, title: 'Thẻ thông minh AI', sub: 'Kiểu dáng, phong cách, dịp sử dụng' },
  ];

  return (
    <div className="pwm-backdrop" onClick={handleWizardCancel}>
      <div className="pwm-container" onClick={(e) => e.stopPropagation()}>
        {/* 1. MODAL HEADER WITH FIGMA STEPPER */}
        <div className="pwm-header">
          {/* Header Left: Icon & Title */}
          <div className="pwm-header-left">
            <div className="pwm-icon-box">
              <ImageIcon size={22} />
            </div>
            <div className="pwm-title-wrap">
              <h3>{editingProduct ? 'Chỉnh sửa thông tin Áo Dài' : 'Thêm áo dài mới'}</h3>
              <p>Tạo một sản phẩm thật ấn tượng để thu hút khách hàng</p>
            </div>
          </div>

          {/* Stepper Bar */}
          <div className="pwm-stepper">
            {stepsList.map((step, idx) => {
              const active = wizardStep === step.n;
              const done = wizardStep > step.n;
              return (
                <React.Fragment key={step.n}>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingProduct) void handleWizardGoTo(step.n);
                    }}
                    className={`pwm-step-item ${active ? 'active' : ''} ${done ? 'done' : ''} ${
                      editingProduct ? 'clickable' : ''
                    }`}
                  >
                    <div className="pwm-step-circle">
                      {done ? <Check size={14} /> : step.n}
                    </div>
                    <div className="pwm-step-text">
                      <span className="pwm-step-title">{step.title}</span>
                      <span className="pwm-step-sub">{step.sub}</span>
                    </div>
                  </button>
                  {idx < stepsList.length - 1 && (
                    <div className={`pwm-step-line ${wizardStep > idx + 1 ? 'active' : ''}`} />
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* Close Button */}
          <button
            type="button"
            onClick={handleWizardCancel}
            className="pwm-close-btn"
            title="Đóng modal"
          >
            <X size={20} />
          </button>
        </div>

        {/* 2. MODAL BODY */}
        <div className="pwm-body">
          {wizardStep === 1 && (
            <div className="pwm-step1-grid">
              {/* LEFT COLUMN: FORM */}
              <div className="pwm-form-col">
                <h4 className="pwm-section-title">Thông tin chung</h4>

                {/* Name & Category Row */}
                <div className="pwm-form-row">
                  <div className="pwm-form-group">
                    <label className="pwm-label">
                      Tên thiết kế <span className="pwm-req">*</span>
                    </label>
                    <input
                      type="text"
                      value={prodName}
                      onChange={(e) => setProdName(e.target.value)}
                      placeholder="Ví dụ: Áo dài Ngũ Thân"
                      className="pwm-input"
                      required
                    />
                  </div>

                  <div className="pwm-form-group">
                    <label className="pwm-label">
                      Danh mục <span className="pwm-req">*</span>
                    </label>
                    <select
                      value={prodCategoryId}
                      onChange={(e) => setProdCategoryId(e.target.value)}
                      className="pwm-select"
                      required
                    >
                      <option value="" disabled>
                        -- Chọn danh mục --
                      </option>
                      {categories.map((c) => (
                        <option key={c._id || c.id} value={c._id || c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Price & Deposit Row */}
                <div className="pwm-form-row">
                  <div className="pwm-form-group">
                    <label className="pwm-label">
                      Giá thuê / ngày <span className="pwm-req">*</span>
                    </label>
                    <div className="pwm-input-unit-wrap">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={prodBasePrice}
                        onChange={(e) => setProdBasePrice(e.target.value)}
                        placeholder="500000"
                        className="pwm-input"
                        style={{ paddingRight: '50px' }}
                        required
                      />
                      <span className="pwm-input-unit">VND</span>
                    </div>
                    <small style={{ color: '#665B54', fontSize: '12px', display: 'block', marginTop: '4px' }}>
                      Thuê theo giờ mặc định 20%/giờ, trần tối đa bằng giá ngày.
                    </small>
                  </div>

                  <div className="pwm-form-group">
                    <label className="pwm-label">
                      Tiền đặt cọc <span className="pwm-req">*</span>
                    </label>
                    <div className="pwm-input-unit-wrap">
                      <input
                        type="number"
                        min={0}
                        max={5000000}
                        step={1000}
                        value={prodDepositAmount}
                        onChange={(e) => setProdDepositAmount(e.target.value)}
                        placeholder="200000"
                        className="pwm-input"
                        style={{ paddingRight: '50px' }}
                        required
                      />
                      <span className="pwm-input-unit">VND</span>
                    </div>
                    <small style={{ color: '#665B54', fontSize: '12px', display: 'block', marginTop: '4px' }}>
                      0đ hoặc 20.000đ – 5.000.000đ, và luôn nhỏ hơn giá thuê/ngày (bội số 1.000đ).
                    </small>
                  </div>
                </div>

                {editingProduct?.rentalPriceSuggestion?.eligible && editingProduct.rentalPriceSuggestion.suggestedPrice != null && (() => {
                  const suggestion = editingProduct.rentalPriceSuggestion;
                  const isSuggestedPriceApplied = Number(prodBasePrice) === suggestion.suggestedPrice;
                  return (
                    <div style={{ margin: '0 0 16px', padding: '12px 14px', borderRadius: 10, border: '1px solid #F59E0B', background: '#FFFBEB', color: '#78350F' }}>
                      <strong>Nhắc giá lần {suggestion.reminderNumber}/3 (TB {suggestion.rentalCount} lượt thuê/áo)</strong>
                      <p style={{ margin: '5px 0 10px', fontSize: 13 }}>
                        Tình trạng kho: {suggestion.condition}. Hệ thống đề xuất giảm {suggestion.discountPercent}% còn {suggestion.suggestedPrice!.toLocaleString('vi-VN')}đ/ngày. Đây chỉ là đề xuất, Shop có thể sửa lại giá trước khi lưu.
                      </p>
                      <button
                        type="button"
                        disabled={isSuggestedPriceApplied}
                        onClick={() => setProdBasePrice(String(suggestion.suggestedPrice))}
                        style={{
                          border: 0,
                          borderRadius: 7,
                          padding: '7px 11px',
                          background: isSuggestedPriceApplied ? '#047857' : '#92400E',
                          color: '#fff',
                          fontWeight: 700,
                          cursor: isSuggestedPriceApplied ? 'default' : 'pointer',
                        }}
                      >
                        {isSuggestedPriceApplied ? 'Đã điền giá đề xuất — bấm Lưu để xác nhận' : 'Áp dụng giá đề xuất'}
                      </button>
                    </div>
                  );
                })()}

                {/* Replacement Value Row */}
                <div className="pwm-form-row">
                  <div className="pwm-form-group" style={{ flex: '1 1 100%' }}>
                    <label className="pwm-label">
                      Giá trị bồi hoàn trang phục (VNĐ)
                    </label>
                    <div className="pwm-input-unit-wrap">
                      <input
                        type="number"
                        min={100000}
                        max={50000000}
                        step={1000}
                        value={prodReplacementValue}
                        onChange={(e) => setProdReplacementValue(e.target.value)}
                        placeholder="Ví dụ: 1500000"
                        className="pwm-input"
                        style={{ paddingRight: '50px' }}
                      />
                      <span className="pwm-input-unit">VND</span>
                    </div>
                    <div style={{ marginTop: '8px', padding: '10px 12px', background: '#F6F1EA', border: '1px solid #EAE2D8', borderRadius: '8px', fontSize: '12px', color: '#5C5052', lineHeight: 1.6 }}>
                      <p style={{ margin: '0 0 4px', fontWeight: 600, color: '#231F20' }}>
                        Lưu ý quan trọng về Giá trị bồi hoàn:
                      </p>
                      <ul style={{ margin: 0, paddingLeft: '18px' }}>
                        <li><strong>Căn cứ bồi thường:</strong> Là giá trị tài sản làm cơ sở tính tiền bồi thường theo tỷ lệ % khi xảy ra sự cố hư hỏng/mất mát trong Hợp đồng điện tử.</li>
                        <li><strong>Độc lập với Giá thuê và Tiền cọc:</strong> Đây không phải là giá thuê, cũng không phải tiền đặt cọc. Trường hợp hư hỏng nặng vượt quá tiền cọc, khách hàng có nghĩa vụ thanh toán bổ sung phần còn thiếu theo hợp đồng.</li>
                        <li><strong>Bắt buộc</strong> nếu Shop lựa chọn phương thức bồi thường <em>"% Giá trị tài sản"</em> trong Chính sách xử lý sự cố.</li>
                        <li><strong>Quy trình kiểm duyệt:</strong> Giá trị bồi hoàn sẽ được Quản trị viên sàn kiểm duyệt trước khi áp dụng chính thức cho khách thuê.</li>
                      </ul>
                    </div>
                  </div>
                </div>

                {editingProduct && (
                  <div className="pwm-price-history-card">
                    <button
                      type="button"
                      className="pwm-price-history-toggle"
                      onClick={togglePriceHistory}
                      aria-expanded={priceHistoryOpen}
                    >
                      <span className="pwm-price-history-toggle-label">
                        <span className="pwm-price-history-icon"><Clock size={15} /></span>
                        <span>
                          <strong>Lịch sử giá gần đây</strong>
                          <small>Đối chiếu các mức giá và tiền cọc đã áp dụng</small>
                        </span>
                      </span>
                      <ChevronRight className={priceHistoryOpen ? 'expanded' : ''} size={17} />
                    </button>

                    {priceHistoryOpen && (
                      <div className="pwm-price-history-content">
                        {priceHistoryLoading ? (
                          <div className="pwm-price-history-state">Đang tải lịch sử giá...</div>
                        ) : priceHistoryError ? (
                          <div className="pwm-price-history-state error">
                            <span>{priceHistoryError}</span>
                            <button type="button" onClick={() => void loadPriceHistory()}>Thử lại</button>
                          </div>
                        ) : priceHistory.length === 0 ? (
                          <div className="pwm-price-history-state">Chưa có phiên bản giá nào.</div>
                        ) : (
                          <div className="pwm-price-history-table-wrap">
                            <table className="pwm-price-history-table">
                              <thead>
                                <tr>
                                  <th>Thời điểm áp dụng</th>
                                  <th>Giá thuê/ngày</th>
                                  <th>Tiền cọc</th>
                                  <th>Trạng thái</th>
                                  <th>Ghi chú</th>
                                </tr>
                              </thead>
                              <tbody>
                                {priceHistory.map((version) => (
                                  <tr key={version.id}>
                                    <td>{formatPriceDate(version.effectiveFrom)}</td>
                                    <td className="numeric">{Number(version.price).toLocaleString('vi-VN')}đ</td>
                                    <td className="numeric">{Number(version.depositAmount).toLocaleString('vi-VN')}đ</td>
                                    <td>
                                      <span className={`pwm-price-version-status ${version.isCurrent ? 'current' : ''}`}>
                                        {version.isCurrent ? 'Hiện tại' : 'Đã kết thúc'}
                                      </span>
                                    </td>
                                    <td>{version.note || '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}

                        <p className="pwm-price-history-note">
                          Booking đã tạo luôn giữ mức giá tại thời điểm đặt. Giá mới chỉ áp dụng cho booking phát sinh sau khi cập nhật.
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Status Row */}
                <div className="pwm-form-group">
                  <label className="pwm-label">Trạng thái ban đầu</label>
                  <select
                    value={prodStatus}
                    onChange={(e) => setProdStatus(e.target.value as any)}
                    className="pwm-select"
                  >
                    <option value="DRAFT">Bản nháp (Lưu tạm - chưa gửi duyệt)</option>
                    <option value="ACTIVE">Đăng bán (Chờ duyệt sau khi hoàn tất)</option>
                    <option value="INACTIVE">Ngừng kinh doanh</option>
                  </select>
                </div>

                {/* Description Rich Text Editor */}
                <div className="pwm-form-group">
                  <label className="pwm-label">Mô tả chi tiết</label>
                  <div className="pwm-editor-card">
                    <div className="pwm-editor-toolbar">
                      <button type="button" className="pwm-tool-btn" title="In đậm">
                        <Bold size={13} />
                      </button>
                      <button type="button" className="pwm-tool-btn" title="In nghiêng">
                        <Italic size={13} />
                      </button>
                      <button type="button" className="pwm-tool-btn" title="Gạch chân">
                        <Underline size={13} />
                      </button>
                      <div className="pwm-tool-sep" />
                      <button type="button" className="pwm-tool-btn" title="Danh sách">
                        <ListIcon size={13} />
                      </button>
                      <button type="button" className="pwm-tool-btn" title="Trích dẫn">
                        <Quote size={13} />
                      </button>
                      <button type="button" className="pwm-tool-btn" title="Chèn liên kết">
                        <Link2 size={13} />
                      </button>
                      <button type="button" className="pwm-tool-btn" title="Chèn hình">
                        <ImageIcon size={13} />
                      </button>
                    </div>

                    <textarea
                      value={prodDescription}
                      onChange={(e) => setProdDescription(e.target.value)}
                      placeholder="Áo dài Ngũ Thân được lấy cảm hứng từ trang phục cung đình Huế, với form dáng truyền thống, tôn vinh nét đẹp thanh lịch và trang nhã của người phụ nữ Việt. Chất liệu lụa tơ tằm cao cấp, thêu họa tiết thủ công tinh xảo..."
                      rows={4}
                      maxLength={1000}
                      className="pwm-textarea"
                    />

                    <div className="pwm-counter-row">
                      <span>{(prodDescription || '').length}/1000</span>
                    </div>
                  </div>
                </div>

                {/* Cultural & Storytelling Fields from Figma */}
                <div className="pwm-form-row">
                  <div className="pwm-form-group">
                    <label className="pwm-label">Câu chuyện thiết kế</label>
                    <div className="pwm-input-counter-wrap">
                      <input
                        type="text"
                        value={designStory}
                        onChange={(e) => setDesignStory(e.target.value)}
                        placeholder="Lấy cảm hứng từ nét đẹp cung đình triều Nguyễn..."
                        maxLength={500}
                        className="pwm-input"
                        style={{ paddingRight: '54px' }}
                      />
                      <span className="pwm-input-counter">{designStory.length}/500</span>
                    </div>
                  </div>

                  <div className="pwm-form-group">
                    <label className="pwm-label">Chất liệu &amp; xuất xứ</label>
                    <div className="pwm-input-counter-wrap">
                      <input
                        type="text"
                        value={materialOrigin}
                        onChange={(e) => setMaterialOrigin(e.target.value)}
                        placeholder="Lụa tơ tằm cao cấp, được dệt thủ công tại làng lụa..."
                        maxLength={500}
                        className="pwm-input"
                        style={{ paddingRight: '54px' }}
                      />
                      <span className="pwm-input-counter">{materialOrigin.length}/500</span>
                    </div>
                  </div>
                </div>

                <div className="pwm-form-group">
                  <label className="pwm-label">Gợi ý dáng người phù hợp</label>
                  <div className="pwm-input-counter-wrap">
                    <input
                      type="text"
                      value={fitTips}
                      onChange={(e) => setFitTips(e.target.value)}
                      placeholder="Phù hợp với dáng người từ 1m55 - 1m70, tôn dáng..."
                      maxLength={300}
                      className="pwm-input"
                      style={{ paddingRight: '54px' }}
                    />
                    <span className="pwm-input-counter">{fitTips.length}/300</span>
                  </div>
                </div>

                {/* Hình ảnh & Video Section */}
                <div className="pwm-media-section">
                  <label className="pwm-label">
                    Hình ảnh &amp; Video <span className="pwm-req">*</span>
                  </label>
                  <span style={{ fontSize: '12px', color: '#665B54' }}>
                    Tải lên hình ảnh chất lượng cao và video ngắn để giới thiệu sản phẩm
                  </span>

                  {/* Hidden inputs */}
                  <input
                    id="pwm-img-input"
                    type="file"
                    multiple
                    accept="image/*"
                    onChange={handleImageChange}
                    style={{ display: 'none' }}
                  />
                  <input
                    id="pwm-vid-input"
                    type="file"
                    multiple
                    accept="video/mp4,video/webm,video/quicktime"
                    onChange={handleVideoChange}
                    style={{ display: 'none' }}
                  />

                  <div className="pwm-media-grid">
                    {/* Uploaded Images */}
                    {prodImages.map((imgUrl, index) => (
                      <div key={index} className="pwm-media-card">
                        <img
                          src={getImageUrl(imgUrl)}
                          alt={`Uploaded ${index + 1}`}
                          className="pwm-media-img"
                        />
                        {index === 0 && <span className="pwm-cover-badge">● Ảnh bìa</span>}
                        <button
                          type="button"
                          onClick={() => removeImage(index)}
                          className="pwm-media-del"
                          title="Xóa ảnh này"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}

                    {/* Add Image Box */}
                    <button
                      type="button"
                      onClick={() => document.getElementById('pwm-img-input')?.click()}
                      className="pwm-add-box"
                      disabled={uploadingImages}
                    >
                      <Plus size={18} style={{ color: '#881337' }} />
                      <span className="pwm-add-box-title">
                        {uploadingImages ? 'Đang tải...' : 'Thêm ảnh'}
                      </span>
                      <span className="pwm-add-box-sub">(Tối đa 10 ảnh)</span>
                    </button>

                    {/* Uploaded Videos */}
                    {prodVideos.map((vidUrl, index) => (
                      <div key={index} className="pwm-media-card" style={{ backgroundColor: '#000' }}>
                        <video
                          src={getImageUrl(vidUrl)}
                          style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        />
                        <span className="pwm-video-duration">00:30</span>
                        <button
                          type="button"
                          onClick={() => removeVideo(index)}
                          className="pwm-media-del"
                          title="Xóa video"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}

                    {/* Add Video Box (if < 1 video) */}
                    {prodVideos.length === 0 && (
                      <button
                        type="button"
                        onClick={() => document.getElementById('pwm-vid-input')?.click()}
                        className="pwm-add-box"
                        disabled={uploadingVideos}
                        style={{ position: 'relative' }}
                      >
                        <span className="pwm-video-duration">00:30</span>
                        <Play size={18} style={{ color: '#881337', marginTop: 10 }} />
                        <span className="pwm-add-box-title">
                          {uploadingVideos ? 'Đang tải...' : 'Thêm video'}
                        </span>
                        <span className="pwm-add-box-sub">(Tối đa 1 video)</span>
                      </button>
                    )}
                  </div>

                  <ProductDraftSuggestion
                    imageUrls={prodImages}
                    disabled={uploadingImages}
                    colorOptions={ALL_COLORS}
                    selectedColors={prodColors}
                    onApplyName={setProdName}
                    onApplyDescription={(text) => setProdDescription(text.slice(0, 1000))}
                    onSelectColors={handleAddColors}
                  />
                </div>
              </div>

              {/* RIGHT COLUMN: LIVE PREVIEW CARD */}
              <div className="pwm-preview-col">
                <div className="pwm-preview-header">
                  <h4>Xem trước sản phẩm</h4>
                  <p>Đây là cách sản phẩm sẽ hiển thị trên website</p>
                </div>

                <div className="pwm-preview-card">
                  {/* Big Image Carousel */}
                  {currentPreviewImg ? (
                    <div className="pwm-preview-main-img-wrap">
                      <img
                        src={currentPreviewImg}
                        alt="Xem trước áo dài"
                        className="pwm-preview-main-img"
                      />

                      {previewGallery.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewIdx((i) => (i > 0 ? i - 1 : previewGallery.length - 1))
                            }
                            className="pwm-preview-arrow prev"
                            title="Ảnh trước"
                          >
                            <ChevronLeft size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewIdx((i) => (i < previewGallery.length - 1 ? i + 1 : 0))
                            }
                            className="pwm-preview-arrow next"
                            title="Ảnh sau"
                          >
                            <ChevronRight size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="pwm-preview-empty-image">
                      <ImageIcon size={36} strokeWidth={1.5} color="#665B54" />
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#665B54' }}>Chưa có hình ảnh</span>
                      <span style={{ fontSize: '11px', color: '#665B54' }}>Tải ảnh lên ở form bên trái</span>
                    </div>
                  )}

                  {/* 4 Thumbnails */}
                  {previewGallery.length > 0 && (
                    <div className="pwm-preview-thumbs">
                      {previewGallery.slice(0, 4).map((thumbUrl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setPreviewIdx(idx)}
                          className={`pwm-preview-thumb-btn ${previewIdx === idx ? 'active' : ''}`}
                        >
                          <img
                            src={thumbUrl}
                            alt={`Thumbnail ${idx + 1}`}
                            className="pwm-preview-thumb-img"
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Meta: Title & Badge */}
                  <div className="pwm-preview-meta">
                    <div className="pwm-preview-title-row">
                      <h4 className="pwm-preview-prod-title">
                        {prodName.trim() ? (
                          prodName
                        ) : (
                          <span style={{ color: '#665B54', fontStyle: 'italic', fontWeight: 500 }}>
                            Chưa nhập tên sản phẩm
                          </span>
                        )}
                      </h4>
                      <span className={`pwm-preview-status-pill ${(prodStatus || 'DRAFT').toLowerCase()}`}>
                        {prodStatus === 'ACTIVE'
                          ? (editingProduct && editingProduct.moderationStatus === 'APPROVED' ? 'Đang bán' : 'Chờ duyệt')
                          : prodStatus === 'DRAFT'
                          ? 'Bản nháp'
                          : 'Tạm ngưng'}
                      </span>
                    </div>

                    <div style={{ fontSize: '12px', color: selectedCategoryName ? '#665B54' : '#665B54', marginTop: '-2px' }}>
                      {selectedCategoryName || 'Chưa chọn danh mục'}
                    </div>

                    {/* Pricing */}
                    <div className="pwm-preview-pricing">
                      {previewBasePrice !== null ? (
                        <>
                          <strong>{previewBasePrice.toLocaleString('vi-VN')}đ</strong> / ngày
                          {previewDeposit !== null && (
                            <> &nbsp;·&nbsp; Cọc: {previewDeposit.toLocaleString('vi-VN')}đ</>
                          )}
                        </>
                      ) : (
                        <span style={{ color: '#665B54', fontSize: '12px', fontWeight: 500 }}>
                          Chưa nhập giá thuê
                        </span>
                      )}
                    </div>

                    {/* Description snippet */}
                    <p className="pwm-preview-desc">
                      {prodDescription.trim() ? (
                        <>
                          {prodDescription.length > 120
                            ? `${prodDescription.slice(0, 120)}...`
                            : prodDescription}
                          {prodDescription.length > 120 && (
                            <span className="pwm-preview-see-more">Xem thêm</span>
                          )}
                        </>
                      ) : (
                        <span style={{ color: '#665B54', fontStyle: 'italic' }}>
                          Chưa có mô tả chi tiết.
                        </span>
                      )}
                    </p>

                    {/* Attributes */}
                    <div className="pwm-preview-attr-row">
                      <span className="pwm-preview-attr-label">Kích cỡ</span>
                      <div className="pwm-preview-pills">
                        {prodSizes && prodSizes.length > 0 ? (
                          prodSizes.map((sz) => (
                            <span key={sz} className="pwm-preview-pill">
                              {sz}
                            </span>
                          ))
                        ) : (
                          <span style={{ fontSize: '12px', color: '#665B54', fontStyle: 'italic' }}>
                            Chưa chọn
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="pwm-preview-attr-row">
                      <span className="pwm-preview-attr-label">Màu sắc</span>
                      {prodColors && prodColors.length > 0 ? (
                        <div className="pwm-preview-swatches">
                          {prodColors.map((c) => (
                            <span
                              key={c}
                              className="pwm-preview-swatch"
                              style={{ backgroundColor: colorSwatches[c] || '#881337' }}
                              title={colorLabels[c] || c}
                            />
                          ))}
                        </div>
                      ) : (
                        <span style={{ fontSize: '12px', color: '#665B54', fontStyle: 'italic' }}>
                          Chưa chọn
                        </span>
                      )}
                    </div>

                    <div className="pwm-preview-attr-row">
                      <span className="pwm-preview-attr-label">Chất liệu</span>
                      {prodMaterials && prodMaterials.length > 0 ? (
                        <span className="pwm-preview-pill">
                          {materialLabels[prodMaterials[0]] || prodMaterials[0]}
                        </span>
                      ) : (
                        <span style={{ fontSize: '12px', color: '#665B54', fontStyle: 'italic' }}>
                          Chưa chọn
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {wizardStep === 2 && editingProduct?._id && <SizeChartEditor
            key={editingProduct._id}
            productId={editingProduct._id}
            onPendingChange={setSizeChartPending}
          />}

          {wizardStep === 2 && (
            editingProduct ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ padding: '16px', border: '1px solid #EBE4D8', borderRadius: '12px', backgroundColor: '#FAF8F5', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <p style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#231F20' }}>
                      Biến thể &amp; tồn kho hiện có
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setAddInvProductId(editingProduct._id);
                        setIsAddInventoryOpen(true);
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '8px 16px',
                        border: 'none',
                        borderRadius: '8px',
                        fontSize: '13px',
                        fontWeight: 700,
                        backgroundColor: '#881337',
                        color: 'white',
                        cursor: 'pointer',
                      }}
                    >
                      <Plus size={14} /> Nhập thêm hàng
                    </button>
                  </div>

                  {editInvSummary.length === 0 ? (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {(prodSizes || []).map((sz) => (
                        <span key={'s' + sz} className="pwm-preview-pill">
                          {sz}
                        </span>
                      ))}
                      {(prodColors || []).map((c) => (
                        <span key={'c' + c} className="pwm-preview-pill">
                          {colorLabels[c] || c}
                        </span>
                      ))}
                      {(prodMaterials || []).map((m) => (
                        <span key={'m' + m} className="pwm-preview-pill">
                          {materialLabels[m] || m}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div style={{ overflowX: 'auto', borderRadius: '8px', border: '1px solid #EAE2D8', backgroundColor: 'white' }}>
                      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                        <thead>
                          <tr style={{ borderBottom: '1px solid #EAE2D8', backgroundColor: '#FAF8F5', color: '#665B54' }}>
                            <th style={{ padding: '10px 14px', textAlign: 'left', fontWeight: 700 }}>KÍCH CỠ</th>
                            <th style={{ padding: '10px 14px', textAlign: 'left', fontWeight: 700 }}>MÀU</th>
                            <th style={{ padding: '10px 14px', textAlign: 'left', fontWeight: 700 }}>CHẤT LIỆU</th>
                            <th style={{ padding: '10px 14px', textAlign: 'center', fontWeight: 700 }}>TỔNG</th>
                            <th style={{ padding: '10px 14px', textAlign: 'center', fontWeight: 700, color: '#059669' }}>KHẢ DỤNG</th>
                            <th style={{ padding: '10px 14px', textAlign: 'center', fontWeight: 700 }}>THAO TÁC</th>
                          </tr>
                        </thead>
                        <tbody>
                          {editInvSummary.map((row: any, idx: number) => (
                            <tr key={idx} style={{ borderBottom: '1px solid #F0ECE4' }}>
                              <td style={{ padding: '10px 14px', fontWeight: 600 }}>{row.size}</td>
                              <td style={{ padding: '10px 14px', fontWeight: 600 }}>{colorLabels[row.color] || row.color}</td>
                              <td style={{ padding: '10px 14px' }}>{materialLabels[row.material] || row.material || '—'}</td>
                              <td style={{ padding: '10px 14px', textAlign: 'center', fontWeight: 700 }}>{row.total}</td>
                              <td style={{ padding: '10px 14px', textAlign: 'center', fontWeight: 700, color: '#059669' }}>{row.available}</td>
                              <td style={{ padding: '10px 14px', textAlign: 'center' }}>
                                <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                                  <button
                                    type="button"
                                    disabled={variantBusy}
                                    onClick={() => {
                                      setVariantEditRow(row);
                                      setVariantEditQty(String(row.total));
                                    }}
                                    style={{
                                      padding: '5px 10px',
                                      border: '1px solid #D8CEC4',
                                      borderRadius: '6px',
                                      backgroundColor: 'white',
                                      cursor: variantBusy ? 'not-allowed' : 'pointer',
                                      fontWeight: 600,
                                      fontSize: '12px',
                                      color: '#881337',
                                    }}
                                  >
                                    Sửa số lượng
                                  </button>
                                  <button
                                    type="button"
                                    disabled={variantBusy}
                                    onClick={() => handleRemoveVariant(row)}
                                    style={{
                                      padding: '5px 10px',
                                      border: '1px solid #FECACA',
                                      borderRadius: '6px',
                                      backgroundColor: '#FEF2F2',
                                      cursor: variantBusy ? 'not-allowed' : 'pointer',
                                      fontWeight: 600,
                                      fontSize: '12px',
                                      color: '#DC2626',
                                    }}
                                  >
                                    Xóa
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p style={{ margin: 0, fontSize: '12px', color: '#665B54' }}>
                    Nhập thêm hàng và sửa/xóa biến thể là thao tác trên KHO — có hiệu lực ngay. Trạng thái giặt / bảo trì quản lý ở tab Tồn kho.
                  </p>
                </div>

                {/* Ảnh theo màu */}
                {colorsNeedingImages().length > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '12px',
                      padding: '18px',
                      border: '1px solid #EBE4D8',
                      borderRadius: '12px',
                      backgroundColor: '#FAF8F5',
                    }}
                  >
                    <div>
                      <h5 style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#231F20' }}>
                        ẢNH RIÊNG THEO MÀU SẮC
                      </h5>
                      <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#665B54' }}>
                        Ảnh được quản lý theo màu, không theo size: tải một lần sẽ tự dùng cho mọi size cùng màu. Màu nào bỏ trống sẽ dùng ảnh chung ở bước 1.
                      </p>
                    </div>

                    {colorsNeedingImages().map((color) => {
                      const shots = prodColorImages[color] || [];
                      const busy = uploadingColor === color;
                      return (
                        <div
                          key={`ci-${color}`}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '8px',
                            padding: '12px 14px',
                            borderRadius: '8px',
                            border: '1px solid #EAE2D8',
                            backgroundColor: 'white',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '12px',
                            }}
                          >
                            <span
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '8px',
                                fontSize: '13px',
                                fontWeight: 700,
                              }}
                            >
                              <span
                                style={{
                                  width: '16px',
                                  height: '16px',
                                  borderRadius: '50%',
                                  border: '1px solid rgba(0,0,0,0.15)',
                                  backgroundColor: colorSwatches[color] || '#D4D4D8',
                                }}
                              />
                              {colorLabels[color] || color}
                              <span style={{ fontSize: '11px', fontWeight: 500, color: '#665B54' }}>
                                — dùng chung mọi size
                              </span>
                              {shots.length === 0 && (
                                <span style={{ fontSize: '11px', fontWeight: 600, color: '#B45309' }}>
                                  — chưa có ảnh riêng
                                </span>
                              )}
                            </span>

                            <label
                              style={{
                                padding: '6px 14px',
                                border: '1px solid #D8CEC4',
                                borderRadius: '6px',
                                fontSize: '12px',
                                fontWeight: 700,
                                color: '#881337',
                                backgroundColor: 'white',
                                cursor: busy ? 'wait' : 'pointer',
                                opacity: busy ? 0.6 : 1,
                              }}
                            >
                              {busy ? 'Đang tải...' : '+ Thêm ảnh'}
                              <input
                                type="file"
                                accept="image/*"
                                multiple
                                hidden
                                disabled={busy}
                                onChange={(e) => handleColorImageChange(color, e)}
                              />
                            </label>
                          </div>

                          {shots.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: 4 }}>
                              {shots.map((url, idx) => (
                                <div
                                  key={`${color}-${url}-${idx}`}
                                  style={{
                                    position: 'relative',
                                    width: '64px',
                                    height: '64px',
                                    borderRadius: '6px',
                                    overflow: 'hidden',
                                    border: '1px solid #EAE2D8',
                                  }}
                                >
                                  <img
                                    src={getImageUrl(url)}
                                    alt={`${color} ${idx + 1}`}
                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => removeColorImage(color, idx)}
                                    style={{
                                      position: 'absolute',
                                      top: '2px',
                                      right: '2px',
                                      width: '18px',
                                      height: '18px',
                                      border: 'none',
                                      borderRadius: '50%',
                                      backgroundColor: 'rgba(0,0,0,0.65)',
                                      color: 'white',
                                      fontSize: '11px',
                                      cursor: 'pointer',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                    }}
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="pwm-step2-layout">
                {/* Hidden input for color photo upload */}
                <input
                  ref={colorFileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  style={{ display: 'none' }}
                  onChange={handleColorFileSelected}
                />
                {/* 1. MAIN COLUMN: Attributes & Variant Matrix */}
                <div className="pwm-step2-center">
                  <div className="pwm-step2-heading">
                    <h4>2. Thiết lập biến thể &amp; Tồn kho</h4>
                    <p>Tạo các biến thể (size, màu sắc, chất liệu) và khai báo số lượng hiện có trong kho.</p>
                    <p className="pwm-size-chart-step-hint">
                      Chọn size và màu, kiểm tra danh sách biến thể, rồi lưu nháp để nhập số đo hoặc tải ảnh bảng size ngay tại bước này.
                    </p>
                  </div>

                  {/* Attribute Selectors Card */}
                  {createdDraftId && <p className="pwm-size-chart-step-hint">
                    Biến thể đã lưu cho bản nháp. Hãy nhập và xác nhận bảng size bên dưới. Bạn có thể chỉnh tồn kho sau khi tạo sản phẩm.
                  </p>}
                  <div className="pwm-attr-card" inert={Boolean(createdDraftId)}>
                    <h5 className="pwm-attr-card-title">Chọn thuộc tính biến thể</h5>
                    <p className="pwm-attr-card-sub">Chọn các tùy chọn áp dụng cho sản phẩm này</p>

                    <div className="pwm-attr-grid">
                      {/* Column 1: Kích cỡ */}
                      <div>
                        <div className="pwm-attr-col-label">
                          Kích cỡ (Size) <span style={{ color: '#DC2626' }}>*</span>
                        </div>
                        <div className="pwm-attr-pills">
                          {ALL_SIZES.map((sz) => {
                            const isChecked = prodSizes.includes(sz);
                            return (
                              <button
                                key={sz}
                                type="button"
                                onClick={() => handleToggleSize(sz)}
                                className={`pwm-size-pill ${isChecked ? 'active' : ''}`}
                              >
                                {isChecked && <Check size={13} strokeWidth={3} />}
                                <span>{sz}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Column 2: Màu sắc */}
                      <div>
                        <div className="pwm-attr-col-label">
                          Màu sắc <span style={{ color: '#DC2626' }}>*</span>
                        </div>
                        <div className="pwm-attr-pills">
                          {ALL_COLORS.map((col) => {
                            const isChecked = prodColors.includes(col.key);
                            return (
                              <button
                                key={col.key}
                                type="button"
                                onClick={() => handleToggleColor(col.key)}
                                className={`pwm-color-pill ${isChecked ? 'active' : ''}`}
                              >
                                <span
                                  className="pwm-color-pill-dot"
                                  style={{ backgroundColor: col.swatch }}
                                />
                                <span>{col.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Column 3: Chất liệu */}
                      <div>
                        <div className="pwm-attr-col-label">Chất liệu</div>
                        <div className="pwm-material-grid">
                          {ALL_MATERIALS.map((mat) => {
                            const isChecked = prodMaterials.includes(mat.key);
                            return (
                              <label
                                key={mat.key}
                                onClick={() => handleToggleMaterial(mat.key)}
                                className="pwm-material-check-item"
                              >
                                <div className={`pwm-checkbox-box ${isChecked ? 'checked' : ''}`}>
                                  {isChecked && <Check size={12} strokeWidth={3} />}
                                </div>
                                <span>{mat.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>

                  {!createdDraftId ? (
                    <div className="pwm-size-chart-prepare">
                      <strong>Bảng số đo theo từng size</strong>
                      <p>Kiểm tra các biến thể và số lượng bên dưới trước khi lưu. Bản nháp này chưa hiển thị cho khách.</p>
                      <button type="button" onClick={() => void handlePrepareSizeChart()} disabled={savingDraft}>
                        {savingDraft ? 'Đang lưu biến thể...' : 'Lưu biến thể để nhập bảng size'}
                      </button>
                    </div>
                  ) : <SizeChartEditor
                    key={createdDraftId}
                    productId={createdDraftId}
                    onPendingChange={setSizeChartPending}
                  />}

                  {/* Variant Matrix Table Card */}
                  <div className="pwm-matrix-card" inert={Boolean(createdDraftId)}>
                    <div className="pwm-matrix-header">
                      <div className="pwm-matrix-header-info">
                        <h4>Danh sách biến thể ({variants.length})</h4>
                        <p>
                          {variants.length > 0
                            ? 'Bạn có thể trực tiếp đổi Màu, Kích cỡ, Chất liệu, chỉnh số lượng hoặc xóa bất kỳ biến thể nào.'
                            : 'Chưa có biến thể nào. Chọn kích cỡ và màu sắc ở trên để tạo tự động, hoặc bấm "Thêm biến thể thủ công".'}
                        </p>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        {selectedRowIds.size > 0 && (
                          <button
                            type="button"
                            onClick={handleBulkDelete}
                            className="pwm-matrix-bulk-delete-btn"
                            title="Xóa các biến thể đã chọn"
                          >
                            <Trash2 size={13} />
                            <span>Xóa {selectedRowIds.size} biến thể</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleRegenerateMatrix}
                          className="pwm-matrix-regen-btn"
                          title="Tạo lại đủ các tổ hợp size × màu × chất liệu đã chọn ở trên. Số lượng đã nhập được giữ nguyên."
                        >
                          <RefreshCw size={13} />
                          <span>Tạo lại bảng biến thể</span>
                        </button>
                      </div>
                    </div>

                    {/* Matrix Table */}
                    <div className="pwm-matrix-table-wrap">
                      <table className="pwm-matrix-table">
                        <thead>
                          <tr>
                            <th className="pwm-matrix-th" style={{ width: '32px', textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                checked={selectedRowIds.size > 0 && selectedRowIds.size === variants.length}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setSelectedRowIds(new Set(variants.map((_, i) => i)));
                                  } else {
                                    setSelectedRowIds(new Set());
                                  }
                                }}
                                style={{ accentColor: '#881337', cursor: 'pointer' }}
                              />
                            </th>
                            <th className="pwm-matrix-th" style={{ width: '34px', textAlign: 'center' }}>STT</th>
                            <th className="pwm-matrix-th" style={{ minWidth: '95px' }}>MÀU SẮC</th>
                            <th className="pwm-matrix-th" style={{ width: '58px' }}>KÍCH CỠ</th>
                            <th className="pwm-matrix-th" style={{ minWidth: '100px' }}>CHẤT LIỆU</th>
                            <th className="pwm-matrix-th" style={{ width: '42px', textAlign: 'center' }}>ẢNH</th>
                            <th className="pwm-matrix-th" style={{ minWidth: '105px' }}>MÃ SKU</th>
                            <th className="pwm-matrix-th" style={{ width: '70px', textAlign: 'center' }}>TỒN KHO</th>
                            <th className="pwm-matrix-th" style={{ width: '85px', textAlign: 'center' }}>HÀNH ĐỘNG</th>
                          </tr>
                        </thead>
                        <tbody>
                          {variants.length === 0 ? (
                            <tr>
                              <td colSpan={9} style={{ textAlign: 'center', padding: '36px 16px', color: '#665B54' }}>
                                <p style={{ margin: '0 0 6px', fontSize: '14px', fontWeight: 600, color: '#5C5052' }}>
                                  Chưa có biến thể nào
                                </p>
                                <p style={{ margin: 0, fontSize: '12px', color: '#665B54' }}>
                                  Vui lòng chọn Kích cỡ và Màu sắc ở phía trên để tự động tạo danh sách biến thể.
                                </p>
                              </td>
                            </tr>
                          ) : (
                            variants.map((row, idx) => {
                              const isSelected = selectedVariantIdx === idx;
                              const colorObj = ALL_COLORS.find((c) => c.key === row.color) || {
                                key: row.color,
                                label: colorLabels[row.color] || row.color,
                                swatch: colorSwatches[row.color] || '#881337',
                              };
                              const rowSku = generateSku(prodName, row.color, row.size);
                              const rowColorImg = (prodColorImages[row.color] && prodColorImages[row.color][0])
                                ? getImageUrl(prodColorImages[row.color][0])
                                : (prodImages[0] ? getImageUrl(prodImages[0]) : '');

                              return (
                                <tr
                                  key={idx}
                                  onClick={() => {
                                    setSelectedVariantIdx(idx);
                                    setVariantPreviewIdx(0);
                                  }}
                                  className={`pwm-matrix-tr ${isSelected ? 'active' : ''}`}
                                >
                                  <td className="pwm-matrix-td" style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                                    <input
                                      type="checkbox"
                                      checked={selectedRowIds.has(idx)}
                                      onChange={(e) => {
                                        const next = new Set(selectedRowIds);
                                        if (e.target.checked) next.add(idx);
                                        else next.delete(idx);
                                        setSelectedRowIds(next);
                                      }}
                                      style={{ accentColor: '#881337', cursor: 'pointer' }}
                                    />
                                  </td>
                                  <td className="pwm-matrix-td" style={{ color: '#665B54', fontWeight: 600, textAlign: 'center' }}>
                                    {idx + 1}
                                  </td>
                                  <td className="pwm-matrix-td" onClick={(e) => e.stopPropagation()}>
                                    <div className="pwm-matrix-select-wrap">
                                      <span
                                        className="pwm-matrix-color-dot"
                                        style={{ backgroundColor: colorObj.swatch }}
                                      />
                                      <select
                                        value={row.color}
                                        onChange={(e) => {
                                          const newColor = e.target.value;
                                          updateVariantRow(idx, 'color', newColor);
                                          if (!prodColors.includes(newColor)) {
                                            setProdColors((prev) => [...prev, newColor]);
                                          }
                                        }}
                                        className="pwm-matrix-select pwm-matrix-select-color"
                                        title="Chọn màu sắc cho biến thể"
                                      >
                                        {ALL_COLORS.map((c) => (
                                          <option key={c.key} value={c.key}>
                                            {c.label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </td>
                                  <td className="pwm-matrix-td" onClick={(e) => e.stopPropagation()}>
                                    <select
                                      value={row.size}
                                      onChange={(e) => {
                                        const newSize = e.target.value;
                                        updateVariantRow(idx, 'size', newSize);
                                        if (!prodSizes.includes(newSize)) {
                                          setProdSizes((prev) => [...prev, newSize]);
                                        }
                                      }}
                                      className="pwm-matrix-select pwm-matrix-select-size"
                                      title="Chọn kích cỡ cho biến thể"
                                    >
                                      {ALL_SIZES.map((sz) => (
                                        <option key={sz} value={sz}>
                                          {sz}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                  <td className="pwm-matrix-td" onClick={(e) => e.stopPropagation()}>
                                    <select
                                      value={row.material || 'SILK'}
                                      onChange={(e) => {
                                        const newMat = e.target.value;
                                        updateVariantRow(idx, 'material', newMat);
                                        if (!prodMaterials.includes(newMat)) {
                                          setProdMaterials((prev) => [...prev, newMat]);
                                        }
                                      }}
                                      className="pwm-matrix-select pwm-matrix-select-mat"
                                      title="Chọn chất liệu cho biến thể"
                                    >
                                      {ALL_MATERIALS.map((m) => (
                                        <option key={m.key} value={m.key}>
                                          {m.label}
                                        </option>
                                      ))}
                                    </select>
                                  </td>
                                  <td className="pwm-matrix-td" style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      onClick={() => handleTriggerUploadColor(row.color)}
                                      title={`Tải ảnh dùng chung cho mọi size màu ${colorObj.label}`}
                                      aria-label={`Tải ảnh cho màu ${colorObj.label}; ảnh sẽ dùng chung cho mọi size`}
                                      style={{
                                        padding: 0,
                                        border: 'none',
                                        background: 'transparent',
                                        cursor: 'pointer',
                                        position: 'relative',
                                      }}
                                    >
                                      {rowColorImg ? (
                                        <img
                                          src={rowColorImg}
                                          alt={`Ảnh màu ${row.color}, dùng chung cho size ${row.size}`}
                                          className="pwm-matrix-thumb"
                                        />
                                      ) : (
                                        <div
                                          className="pwm-matrix-thumb"
                                          style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            backgroundColor: '#FAF8F5',
                                            border: '1px dashed #D8CEC4',
                                            color: '#665B54',
                                          }}
                                        >
                                          <Camera size={13} />
                                        </div>
                                      )}
                                    </button>
                                  </td>
                                  <td className="pwm-matrix-td">
                                    <span className="pwm-matrix-sku">{rowSku}</span>
                                  </td>
                                  <td className="pwm-matrix-td" style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                                    <input
                                      type="number"
                                      min={1}
                                      value={row.quantity}
                                      onChange={(e) => updateVariantRow(idx, 'quantity', Math.max(1, Number(e.target.value) || 1))}
                                      className="pwm-matrix-qty-input"
                                    />
                                  </td>
                                  <td className="pwm-matrix-td" style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                                    <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                                      <button
                                        type="button"
                                        onClick={() => handleTriggerUploadColor(row.color)}
                                        className="pwm-matrix-action-btn"
                                        title={`Thêm ảnh dùng chung cho mọi size màu ${colorObj.label}`}
                                      >
                                        <Camera size={11} />
                                        <span>Ảnh màu</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteRow(idx)}
                                        className="pwm-matrix-delete-btn"
                                        title="Xóa biến thể này"
                                      >
                                        <Trash2 size={13} />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                            );
                          })
                        )}
                        </tbody>
                      </table>
                    </div>

                    {/* Matrix Bottom Row */}
                    <div className="pwm-matrix-footer">
                      <button
                        type="button"
                        onClick={() => {
                          const defaultSize = prodSizes[0] || 'M';
                          const defaultColor = prodColors[0] || 'RED';
                          const defaultMaterial = prodMaterials[0] || 'SILK';
                          setVariants((prev) => [
                            ...prev,
                            {
                              size: defaultSize,
                              color: defaultColor,
                              material: defaultMaterial,
                              quantity: 1,
                              condition: 'GOOD',
                            },
                          ]);
                          if (!prodSizes.includes(defaultSize)) {
                            setProdSizes((prev) => [...prev, defaultSize]);
                          }
                          if (!prodColors.includes(defaultColor)) {
                            setProdColors((prev) => [...prev, defaultColor]);
                          }
                        }}
                        className="pwm-matrix-add-btn"
                      >
                        <Plus size={15} />
                        <span>Thêm biến thể thủ công</span>
                      </button>

                      <div className="pwm-matrix-total-wrap">
                        <span className="pwm-matrix-total-label">Tổng số lượng tồn kho (tất cả biến thể):</span>
                        <span className="pwm-matrix-total-val">
                          {variants.reduce((sum, v) => sum + (Number(v.quantity) || 0), 0)}
                        </span>
                        <span className="pwm-matrix-total-unit">Sản phẩm</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* 2. RIGHT COLUMN: Live Variant Preview */}
                <div className="pwm-step2-preview-col">
                  <div className="pwm-step2-preview-header">
                    <h4>Xem trước biến thể</h4>
                    <p>Chọn một biến thể để xem trước</p>
                  </div>

                  {variants.length === 0 ? (
                    <div className="pwm-step2-preview-card">
                      <div className="pwm-preview-empty-image" style={{ height: '240px' }}>
                        <ImageIcon size={32} strokeWidth={1.5} color="#665B54" />
                        <span style={{ fontSize: '13px', fontWeight: 600, color: '#665B54' }}>Chưa có biến thể</span>
                        <span style={{ fontSize: '11px', color: '#665B54' }}>Chọn kích cỡ và màu sắc để tạo biến thể</span>
                      </div>

                      <h5 className="pwm-step2-preview-prod-title">
                        {prodName.trim() ? (
                          prodName
                        ) : (
                          <span style={{ color: '#665B54', fontStyle: 'italic', fontWeight: 500 }}>
                            Chưa nhập tên sản phẩm
                          </span>
                        )}
                      </h5>

                      <div>
                        <span
                          className="pwm-step2-preview-variant-pill"
                          style={{ color: '#665B54', backgroundColor: '#F6F1EA' }}
                        >
                          Chưa có biến thể
                        </span>
                      </div>

                      <div className="pwm-step2-specs">
                        <div className="pwm-step2-spec-row">
                          <span className="pwm-step2-spec-label">Màu sắc</span>
                          <span className="pwm-step2-spec-val" style={{ color: '#665B54' }}>—</span>
                        </div>
                        <div className="pwm-step2-spec-row">
                          <span className="pwm-step2-spec-label">Kích cỡ</span>
                          <span className="pwm-step2-spec-val" style={{ color: '#665B54' }}>—</span>
                        </div>
                        <div className="pwm-step2-spec-row">
                          <span className="pwm-step2-spec-label">Chất liệu</span>
                          <span className="pwm-step2-spec-val" style={{ color: '#665B54' }}>—</span>
                        </div>
                        <div className="pwm-step2-spec-row">
                          <span className="pwm-step2-spec-label">Mã SKU</span>
                          <span className="pwm-step2-spec-val sku" style={{ color: '#665B54' }}>—</span>
                        </div>
                        <div className="pwm-step2-spec-row">
                          <span className="pwm-step2-spec-label">Số lượng tồn kho</span>
                          <span className="pwm-step2-spec-val" style={{ color: '#665B54' }}>0</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    (() => {
                      const currentActive = variants[selectedVariantIdx] || variants[0];
                      const activeColorImgs = (prodColorImages[currentActive.color] || []).map((img) => getImageUrl(img));
                      const activeGallery = activeColorImgs.length > 0 ? activeColorImgs : previewGallery;
                      const heroImg = activeGallery[variantPreviewIdx] || activeGallery[0] || '';

                      const curColorObj = ALL_COLORS.find((c) => c.key === currentActive.color) || {
                        key: currentActive.color,
                        label: colorLabels[currentActive.color] || currentActive.color,
                        swatch: colorSwatches[currentActive.color] || '#881337',
                      };

                      const curMaterialObj = ALL_MATERIALS.find((m) => m.key === currentActive.material);
                      const curMaterialLabel = curMaterialObj?.label || materialLabels[currentActive.material] || currentActive.material || 'Lụa tơ tằm';

                      return (
                        <div className="pwm-step2-preview-card">
                          {/* Big Hero Image */}
                          {heroImg ? (
                            <div className="pwm-step2-preview-hero">
                              <img
                                src={heroImg}
                                alt="Xem trước biến thể"
                                className="pwm-step2-preview-hero-img"
                              />

                              {activeGallery.length > 1 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setVariantPreviewIdx((i) => (i > 0 ? i - 1 : activeGallery.length - 1))
                                    }
                                    className="pwm-step2-preview-hero-arrow prev"
                                    title="Ảnh trước"
                                  >
                                    <ChevronLeft size={16} />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setVariantPreviewIdx((i) => (i < activeGallery.length - 1 ? i + 1 : 0))
                                    }
                                    className="pwm-step2-preview-hero-arrow next"
                                    title="Ảnh sau"
                                  >
                                    <ChevronRight size={16} />
                                  </button>
                                </>
                              )}
                            </div>
                          ) : (
                            <div className="pwm-preview-empty-image" style={{ height: '240px' }}>
                              <Camera size={32} strokeWidth={1.5} color="#665B54" />
                              <span style={{ fontSize: '12px', fontWeight: 600, color: '#665B54' }}>
                                Chưa có ảnh cho màu {curColorObj.label}
                              </span>
                              <span style={{ fontSize: '11px', color: '#665B54' }}>Thêm ảnh riêng ở bảng bên trái</span>
                            </div>
                          )}

                          {/* 4 Thumbnails */}
                          {activeGallery.length > 0 && (
                            <div className="pwm-step2-preview-thumbs">
                              {activeGallery.slice(0, 4).map((thumbUrl, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => setVariantPreviewIdx(idx)}
                                  className={`pwm-step2-preview-thumb-btn ${variantPreviewIdx === idx ? 'active' : ''}`}
                                >
                                  <img
                                    src={thumbUrl}
                                    alt={`Thumb ${idx + 1}`}
                                    className="pwm-step2-preview-thumb-img"
                                  />
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Title & Badge */}
                          <h5 className="pwm-step2-preview-prod-title">
                            {prodName.trim() ? (
                              prodName
                            ) : (
                              <span style={{ color: '#665B54', fontStyle: 'italic', fontWeight: 500 }}>
                                Chưa nhập tên sản phẩm
                              </span>
                            )}
                          </h5>

                          <div>
                            <span className="pwm-step2-preview-variant-pill">
                              Biến thể: {curColorObj.label} / Size {currentActive.size}
                            </span>
                          </div>

                          {/* Specs Table */}
                          <div className="pwm-step2-specs">
                            <div className="pwm-step2-spec-row">
                              <span className="pwm-step2-spec-label">Màu sắc</span>
                              <span className="pwm-step2-spec-val">
                                <span
                                  style={{
                                    width: '10px',
                                    height: '10px',
                                    borderRadius: '50%',
                                    backgroundColor: curColorObj.swatch,
                                    border: '1px solid rgba(0,0,0,0.15)',
                                    display: 'inline-block',
                                  }}
                                />
                                {curColorObj.label}
                              </span>
                            </div>

                            <div className="pwm-step2-spec-row">
                              <span className="pwm-step2-spec-label">Kích cỡ</span>
                              <span className="pwm-step2-spec-val" style={{ fontWeight: 700 }}>
                                {currentActive.size}
                              </span>
                            </div>

                            <div className="pwm-step2-spec-row">
                              <span className="pwm-step2-spec-label">Chất liệu</span>
                              <span className="pwm-step2-spec-val">{curMaterialLabel}</span>
                            </div>

                            <div className="pwm-step2-spec-row">
                              <span className="pwm-step2-spec-label">Mã SKU</span>
                              <span className="pwm-step2-spec-val sku">
                                {generateSku(prodName, currentActive.color, currentActive.size)}
                              </span>
                            </div>

                            <div className="pwm-step2-spec-row">
                              <span className="pwm-step2-spec-label">Số lượng tồn kho</span>
                              <span className="pwm-step2-spec-val" style={{ fontWeight: 800 }}>
                                {currentActive.quantity}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })()
                  )}
                </div>
              </div>
            )
          )}

          {wizardStep === 3 && (
            <div className="pwm-step3-layout">
              {/* 1. MAIN COLUMN: AI Tagging Controls & Editor */}
              <div className="pwm-step3-center">
                <div className="pwm-step2-heading">
                  <h4>3. Gắn thẻ thông minh bằng AI</h4>
                  <p>Hệ thống phân tích hình ảnh và mô tả để gợi ý thẻ phong cách, dịp lễ phù hợp nhất.</p>
                </div>

                {/* AI Assistant Banner */}
                <div className="pwm-step3-ai-banner">
                  <div className="pwm-step3-ai-icon">
                    <Sparkles size={20} />
                  </div>
                  <div className="pwm-step3-ai-banner-content">
                    <h4>Trợ lý phân tích thẻ thông minh AI</h4>
                    <p>
                      Bấm "Tạo gợi ý" bên dưới để AI tự động nhận diện và gán các thẻ phong cách &amp; sự kiện thích hợp cho thiết kế áo dài của bạn.
                    </p>
                  </div>
                </div>

                {/* Smart Tag Editor Card */}
                <div className="pwm-step3-editor-card">
                  <SmartTagEditor
                    productId={editingProduct?._id ?? createdDraftId ?? undefined}
                    initialDecisionVersion={editingProduct?.taggingDecisionVersion}
                    onActiveTagsChange={setActiveTagCodes}
                  />
                </div>

                <div className="pwm-custom-tags-card">
                  <div className="pwm-custom-tags-heading">
                    <div>
                      <h4>Đề xuất thẻ riêng</h4>
                      <p>
                        Thêm tối đa 3 thẻ mô tả đặc trưng của sản phẩm. Thẻ mới sẽ được Admin kiểm duyệt cùng sản phẩm.
                      </p>
                    </div>
                    <span>{prodCustomTags.length}/3</span>
                  </div>

                  <div className="pwm-custom-tags-input-row">
                    <input
                      type="text"
                      value={customTagInput}
                      maxLength={30}
                      disabled={prodCustomTags.length >= 3}
                      placeholder={prodCustomTags.length >= 3 ? 'Đã đạt giới hạn 3 thẻ' : 'Ví dụ: Nàng thơ xứ Huế'}
                      onChange={(event) => {
                        setCustomTagInput(event.target.value);
                        setCustomTagError('');
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          addCustomTag();
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={addCustomTag}
                      disabled={customTagInput.trim().length < 2 || prodCustomTags.length >= 3}
                    >
                      <Plus size={15} />
                      Thêm thẻ
                    </button>
                  </div>

                  {customTagError && <p className="pwm-custom-tags-error">{customTagError}</p>}

                  {prodCustomTags.length > 0 && (
                    <div className="pwm-custom-tags-list">
                      {prodCustomTags.map((tag) => (
                        <span key={tag} className="pwm-custom-tag-pill">
                          {tag}
                          <button type="button" aria-label={`Xóa thẻ ${tag}`} onClick={() => removeCustomTag(tag)}>
                            <X size={13} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <p className="pwm-custom-tags-note">
                    Thẻ riêng không thay thế thẻ thông minh chuẩn. Bạn vẫn cần chọn ít nhất một thẻ chuẩn để hệ thống đề xuất chính xác.
                  </p>
                </div>
              </div>

              {/* 2. RIGHT COLUMN: Live Preview */}
              <div className="pwm-preview-col pwm-step3-preview-col">
                <div className="pwm-preview-header">
                  <h4>Xem trước hiển thị</h4>
                  <p>Giao diện khách hàng nhìn thấy</p>
                </div>

                <div className="pwm-preview-card">
                  {/* Hero image carousel */}
                  {currentPreviewImg ? (
                    <div className="pwm-preview-main-img-wrap">
                      <img
                        src={currentPreviewImg}
                        alt="Xem trước áo dài"
                        className="pwm-preview-main-img"
                      />

                      {previewGallery.length > 1 && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewIdx((i) => (i > 0 ? i - 1 : previewGallery.length - 1))
                            }
                            className="pwm-preview-arrow prev"
                            title="Ảnh trước"
                          >
                            <ChevronLeft size={16} />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewIdx((i) => (i < previewGallery.length - 1 ? i + 1 : 0))
                            }
                            className="pwm-preview-arrow next"
                            title="Ảnh sau"
                          >
                            <ChevronRight size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="pwm-preview-empty-image">
                      <ImageIcon size={36} strokeWidth={1.5} color="#665B54" />
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#665B54' }}>Chưa có hình ảnh</span>
                      <span style={{ fontSize: '11px', color: '#665B54' }}>Tải ảnh lên ở Bước 1 để xem trước</span>
                    </div>
                  )}

                  {/* 4 Thumbnails */}
                  {previewGallery.length > 0 && (
                    <div className="pwm-step2-preview-thumbs">
                      {previewGallery.slice(0, 4).map((thumbUrl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setPreviewIdx(idx)}
                          className={`pwm-step2-preview-thumb-btn ${previewIdx === idx ? 'active' : ''}`}
                        >
                          <img
                            src={thumbUrl}
                            alt={`Thumb ${idx + 1}`}
                            className="pwm-step2-preview-thumb-img"
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Title & Category & Pricing */}
                  <div className="pwm-preview-meta">
                    <div className="pwm-preview-title-row">
                      <h4 className="pwm-preview-prod-title">
                        {prodName.trim() ? (
                          prodName
                        ) : (
                          <span style={{ color: '#665B54', fontStyle: 'italic', fontWeight: 500 }}>
                            Chưa nhập tên sản phẩm
                          </span>
                        )}
                      </h4>
                      <span className={`pwm-preview-status-pill ${(prodStatus || 'DRAFT').toLowerCase()}`}>
                        {prodStatus === 'ACTIVE'
                          ? (editingProduct && editingProduct.moderationStatus === 'APPROVED' ? 'Đang bán' : 'Chờ duyệt')
                          : prodStatus === 'DRAFT'
                          ? 'Bản nháp'
                          : 'Tạm ngưng'}
                      </span>
                    </div>

                    <div style={{ fontSize: '12px', color: selectedCategoryName ? '#665B54' : '#665B54', marginTop: '-2px' }}>
                      {selectedCategoryName || 'Chưa chọn danh mục'}
                    </div>

                    <div className="pwm-preview-pricing">
                      {previewBasePrice !== null ? (
                        <>
                          <strong>{previewBasePrice.toLocaleString('vi-VN')}đ</strong> / ngày
                          {previewDeposit !== null && (
                            <> &nbsp;·&nbsp; Cọc: {previewDeposit.toLocaleString('vi-VN')}đ</>
                          )}
                        </>
                      ) : (
                        <span style={{ color: '#665B54', fontSize: '12px', fontWeight: 500 }}>
                          Chưa nhập giá thuê
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="pwm-step2-summary-divider" style={{ margin: '4px 0' }} />

                  {/* AI Tags Section */}
                  <div>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        fontSize: '13px',
                        fontWeight: 700,
                        color: '#4A3E40',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <Sparkles size={13} color="#881337" />
                        Thẻ thông minh đã gắn
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          color: activeTagCodes.length > 0 ? '#881337' : '#665B54',
                          fontWeight: 700,
                        }}
                      >
                        {activeTagCodes.length} thẻ
                      </span>
                    </div>

                    {activeTagCodes.length > 0 ? (
                      <div className="pwm-step3-tag-pills-wrap">
                        {activeTagCodes.map((code) => (
                          <span key={code} className="pwm-ai-tag-pill">
                            <Sparkles size={10} />
                            <span>{SMART_TAG_LABELS[code] || code.replace(/_/g, ' ')}</span>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#665B54', fontStyle: 'italic' }}>
                        Chưa có thẻ nào được gắn. Vui lòng bấm "Tạo gợi ý" hoặc chọn thủ công.
                      </p>
                    )}
                  </div>

                  {/* Inventory Summary */}
                  <div
                    style={{
                      background: '#FAF8F5',
                      border: '1px solid #EBE4D8',
                      borderRadius: '8px',
                      padding: '8px 12px',
                      fontSize: '12px',
                      color: '#5C5052',
                      display: 'flex',
                      justifyContent: 'space-between',
                      marginTop: '4px',
                    }}
                  >
                    <span>Biến thể: <strong>{variants.length} tổ hợp</strong></span>
                    <span>
                      Tổng kho: <strong>{variants.reduce((sum, v) => sum + (Number(v.quantity) || 0), 0)} chiếc</strong>
                    </span>
                  </div>

                  {/* AI Optimization badge */}
                  <div className="pwm-step3-opt-badge">
                    <Check size={14} strokeWidth={3} />
                    <span>Tối ưu hóa tìm kiếm &amp; đề xuất AI</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 3. MODAL FOOTER */}
        <div className="pwm-footer">
          <button
            type="button"
            onClick={handleWizardCancel}
            className="pwm-btn-cancel"
          >
            Hủy
          </button>

          <div style={{ display: 'flex', gap: '12px' }}>
            {editingProduct ? (
              <>
                {wizardStep > 1 && (
                  <button
                    type="button"
                    onClick={handleWizardBack}
                    disabled={sizeChartPending}
                    className="pwm-btn-back"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <ArrowLeft size={15} />
                    <span>Quay lại</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleWizardFinish}
                  disabled={sizeChartPending}
                  className="pwm-btn-next"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <Check size={15} />
                  {/* A draft opened again is published by this button (it needs a smart tag). */}
                  <span>{editingProduct.status === 'DRAFT' ? 'Đăng áo dài' : 'Lưu thay đổi'}</span>
                </button>
              </>
            ) : (
              <>
                {wizardStep > 1 && (
                  <button
                    type="button"
                    onClick={handleWizardBack}
                    disabled={sizeChartPending}
                    className="pwm-btn-back"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <ArrowLeft size={15} />
                    <span>Quay lại</span>
                  </button>
                )}

                {wizardStep < 3 && (
                  <button
                    type="button"
                    onClick={handleWizardNext}
                    disabled={savingDraft || sizeChartPending}
                    className="pwm-btn-next"
                  >
                    <span>{savingDraft ? 'Đang lưu...' : 'Tiếp tục'}</span>
                    <ArrowRight size={15} />
                  </button>
                )}

                {wizardStep === 3 && (
                  <button
                    type="button"
                    onClick={handleWizardFinish}
                    disabled={sizeChartPending || activeTagCodes.length < 1}
                    className="pwm-btn-next"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                  >
                    <Check size={15} />
                    <span>Đăng áo dài</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
