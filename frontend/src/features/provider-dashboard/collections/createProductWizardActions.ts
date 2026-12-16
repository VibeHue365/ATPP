import React from 'react';
import Swal from 'sweetalert2';
import type { useToast } from '../../../components/feedback/Toast';
import { inventoryApi, productsApi } from '../api/providerDashboardApi';
import { sizeChartApi } from '../size-chart/sizeChartApi';
import { smartTagService } from '../../smart-tagging/services/smartTagService';
import { ConfirmModal } from '../../../utils/confirmModal';
import { colorLabels, DEFAULT_PRODUCT_IMAGE, TAG_TO_EVENT_SLUG, TAG_TO_OCCASION, TAG_TO_STYLE, TAG_TO_STYLE_SLUG } from '../constants';
import type { Product, VariantRow } from '../types';
import { emptyVariant, normalizeCategoryIds, normalizeVariants } from './productHelpers';
import type { useProductWizardState } from './useProductWizardState';
import type { useProviderProductsState } from './useProviderProductsState';

type Dependencies = Pick<ReturnType<typeof useProductWizardState>,
  'setEditingProduct' | 'setProdName' | 'setProdDescription' | 'setProdBasePrice' | 'setProdDepositAmount' | 'setProdReplacementValue' | 'setProdSizes' | 'setProdColors' | 'setProdMaterials' | 'setProdStatus' | 'setProdImages' | 'setProdColorImages' | 'setProdVideos' | 'setProdStyle' | 'setProdOccasions' | 'setProdStyleCategoryIds' | 'setProdEventCategoryIds' | 'prodCustomTags' | 'setProdCustomTags' | 'setCustomTagInput' | 'setVariants' | 'setWizardStep' | 'setCreatedDraftId' | 'setActiveTagCodes' | 'setProdCategoryId' | 'setIsModalOpen' | 'setEditInvSummary' | 'setUploadingImages' | 'prodVideos' | 'setUploadingVideos' | 'editingProduct' | 'editInvSummary' | 'variants' | 'setUploadingColor' | 'prodImages' | 'prodColorImages' | 'prodName' | 'prodCategoryId' | 'prodDescription' | 'prodBasePrice' | 'prodDepositAmount' | 'prodReplacementValue' | 'prodStatus' | 'prodStyle' | 'prodOccasions' | 'prodStyleCategoryIds' | 'prodEventCategoryIds' | 'wizardStep' | 'setSavingDraft' | 'createdDraftId' | 'activeTagCodes'
> &
  Pick<ReturnType<typeof useProviderProductsState>,
    'categories' | 'styleCategories' | 'eventCategories'
  > &
{
  toast: ReturnType<typeof useToast>;
  fetchProducts: () => Promise<void>;
};

/** Recreated each render so handlers retain the dashboard's existing closure semantics. */
export function createProductWizardActions({
  setEditingProduct, setProdName, setProdDescription, setProdBasePrice, setProdDepositAmount,
  setProdReplacementValue,
  setProdSizes, setProdColors, setProdMaterials, setProdStatus, setProdImages, setProdColorImages,
  setProdVideos, setProdStyle, setProdOccasions, setProdStyleCategoryIds, setProdEventCategoryIds,
  prodCustomTags, setProdCustomTags, setCustomTagInput,
  setVariants, setWizardStep, setCreatedDraftId, setActiveTagCodes, categories, setProdCategoryId,
  setIsModalOpen, setEditInvSummary, setUploadingImages, toast, prodVideos, setUploadingVideos,
  editingProduct, editInvSummary, variants, setUploadingColor, prodImages, prodColorImages, prodName,
  prodCategoryId, prodDescription, prodBasePrice, prodDepositAmount, prodReplacementValue, prodStatus, prodStyle,
  prodOccasions, prodStyleCategoryIds, prodEventCategoryIds, wizardStep, setSavingDraft, createdDraftId,
  activeTagCodes, styleCategories, eventCategories, fetchProducts,
}: Dependencies) {
  void categories;
  const openAddModal = () => {
    setEditingProduct(null);
    setProdName('');
    setProdDescription('');
    setProdBasePrice('');
    setProdDepositAmount('');
    setProdReplacementValue('');
    setProdSizes([]);
    setProdColors([]);
    setProdMaterials([]);
    setProdStatus('DRAFT');
    setProdImages([]);
    setProdColorImages({});
    setProdVideos([]);
    setProdStyle('traditional');
    setProdOccasions([]);
    setProdStyleCategoryIds([]);
    setProdEventCategoryIds([]);
    setProdCustomTags([]);
    setCustomTagInput('');
    setVariants([]);
    setWizardStep(1);
    setCreatedDraftId(null);
    setActiveTagCodes([]);
    setProdCategoryId('');
    setIsModalOpen(true);
  };

  const loadEditInvSummary = async (productId: string) => {
    try {
      const summary: any = await inventoryApi.getSummary();
      setEditInvSummary((Array.isArray(summary) ? summary : []).filter((row: any) => row.productId === productId));
    } catch {
      setEditInvSummary([]);
    }
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setProdName(p.name);
    setProdCategoryId(typeof p.categoryId === 'object' ? p.categoryId._id : p.categoryId);
    setProdDescription(p.description || '');
    setProdBasePrice(p.basePrice.toString());
    setProdDepositAmount(p.depositAmount.toString());
    setProdReplacementValue(p.replacementValue != null ? p.replacementValue.toString() : '');
    setProdSizes(p.sizes || []);
    setProdColors(p.colors || []);
    setProdMaterials(p.materials || []);
    setProdStatus(p.status);
    const loadedColorImages: Record<string, string[]> = {};
    (p.colorImages || []).forEach(entry => {
      if (entry?.color) loadedColorImages[entry.color] = [...(entry.images || [])];
    });
    setProdColorImages(loadedColorImages);
    const taggedUrls = new Set(Object.values(loadedColorImages).flat());
    setProdImages((p.images || []).filter(url => !taggedUrls.has(url)));
    setProdVideos(p.videos || []);
    setProdStyle(p.style || 'traditional');
    setProdOccasions(p.occasions || []);
    setProdStyleCategoryIds(normalizeCategoryIds(p.styleCategoryIds));
    setProdEventCategoryIds(normalizeCategoryIds(p.eventCategoryIds));
    setProdCustomTags((p.customTags || []).map(tag => tag.label));
    setCustomTagInput('');
    setVariants([]);
    setWizardStep(1);
    setCreatedDraftId(null);
    setActiveTagCodes([]);
    void loadEditInvSummary(p._id);
    setIsModalOpen(true);
  };

  const handleDuplicateProduct = (p: Product) => {
    setEditingProduct(null);
    setProdName('');
    setProdCategoryId(typeof p.categoryId === 'object' ? p.categoryId._id : p.categoryId);
    setProdDescription(p.description || '');
    setProdBasePrice(p.basePrice.toString());
    setProdDepositAmount(p.depositAmount.toString());
    setProdReplacementValue(p.replacementValue != null ? p.replacementValue.toString() : '');
    setProdSizes(p.sizes || []);
    setProdColors(p.colors || []);
    setProdMaterials(p.materials || []);
    setProdStatus(p.status);
    setProdImages([]);
    setProdColorImages({});
    setProdVideos([]);
    setProdStyle(p.style ? p.style.toLowerCase() : 'traditional');
    setProdOccasions(p.occasions || []);
    setProdStyleCategoryIds(normalizeCategoryIds(p.styleCategoryIds));
    setProdEventCategoryIds(normalizeCategoryIds(p.eventCategoryIds));
    setProdCustomTags((p.customTags || []).map(tag => tag.label));
    setCustomTagInput('');
    // Sao chép biến thể từ áo gốc (số lượng đặt lại = 1 để provider tự nhập).
    const dupSizes = p.sizes && p.sizes.length ? p.sizes : ['M'];
    const dupColors = p.colors && p.colors.length ? p.colors : ['RED'];
    const dupMaterial = p.materials && p.materials.length ? p.materials[0] : 'SILK';
    const dupVariants: VariantRow[] = [];
    for (const s of dupSizes) for (const c of dupColors) dupVariants.push({ size: s, color: c, material: dupMaterial, quantity: 1, condition: 'GOOD' });
    setVariants(dupVariants.length ? dupVariants : [emptyVariant()]);
    setWizardStep(1);
    setCreatedDraftId(null);
    setActiveTagCodes([]);
    setIsModalOpen(true);
  };

  const handleImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;

    const selectedFiles = Array.from(e.target.files);
    const remainingSlots = 10 - prodImages.length;
    if (remainingSlots <= 0) {
      toast.error('Sản phẩm chỉ được phép có tối đa 10 ảnh.');
      e.target.value = '';
      return;
    }
    if (selectedFiles.length > remainingSlots) {
      toast.error(`Bạn chỉ có thể tải thêm ${remainingSlots} ảnh.`);
      e.target.value = '';
      return;
    }

    setUploadingImages(true);
    try {
      const formData = new FormData();
      for (const file of selectedFiles) {
        formData.append('images', file);
      }
      const res = await productsApi.uploadImages<{ urls: string[] }>(formData);
      setProdImages(prev => [...prev, ...res.urls]);
      toast.success('Đã tải lên hình ảnh thành công!');
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Tải ảnh lên thất bại');
    } finally {
      setUploadingImages(false);
    }
  };

  const removeImage = (index: number) => {
    setProdImages(prev => prev.filter((_, i) => i !== index));
  };

  const handleVideoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    if (prodVideos.length + e.target.files.length > 2) {
      toast.error('Tối đa 2 video cho mỗi sản phẩm');
      e.target.value = '';
      return;
    }
    setUploadingVideos(true);
    try {
      const formData = new FormData();
      for (let i = 0; i < e.target.files.length; i++) {
        formData.append('videos', e.target.files[i]);
      }
      const res = await productsApi.uploadVideos<{ urls: string[] }>(formData);
      setProdVideos(prev => [...prev, ...res.urls]);
      toast.success('Đã tải video lên thành công!');
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Tải video lên thất bại');
    } finally {
      setUploadingVideos(false);
      e.target.value = '';
    }
  };

  const removeVideo = (index: number) => {
    setProdVideos(prev => prev.filter((_, i) => i !== index));
  };

  const addVariantRow = () => setVariants(prev => [...prev, emptyVariant()]);

  const removeVariantRow = (idx: number) => setVariants(prev => prev.filter((_, i) => i !== idx));

  const updateVariantRow = (idx: number, field: keyof VariantRow, value: string | number) =>
    setVariants(prev => prev.map((v, i) => (i === idx ? { ...v, [field]: value } : v)));

  const colorsNeedingImages = (): string[] => {
    // Ở chế độ Sửa: editingProduct là ảnh chụp lúc mở form nên KHÔNG có màu vừa thêm
    // qua "Nhập thêm hàng". Bảng tồn kho editInvSummary được tải lại sau mỗi lần nhập
    // nên phải hợp cả hai nguồn, nếu không màu mới sẽ không hiện ô thêm ảnh.
    const source = editingProduct
      ? [...(editingProduct.colors || []), ...editInvSummary.map((row: any) => row.color)]
      : variants.map(v => v.color);
    return Array.from(new Set(source.map(c => (c || '').trim().toUpperCase()).filter(Boolean)));
  };

  const handleColorImageChange = async (color: string, e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;

    const selectedFiles = Array.from(e.target.files);
    const existingImageCount = new Set([
      ...prodImages,
      ...Object.values(prodColorImages).flat(),
    ]).size;
    const remainingSlots = 10 - existingImageCount;
    if (remainingSlots <= 0) {
      toast.error("Sản phẩm chỉ được phép có tối đa 10 ảnh.");
      e.target.value = '';
      return;
    }
    if (selectedFiles.length > remainingSlots) {
      toast.error(`Bạn chỉ có thể tải thêm ${remainingSlots} ảnh.`);
      e.target.value = '';
      return;
    }

    setUploadingColor(color);
    try {
      const formData = new FormData();
      for (const file of selectedFiles) {
        formData.append('images', file);
      }
      const res = await productsApi.uploadImages<{ urls: string[] }>(formData);
      setProdColorImages(prev => ({
        ...prev,
        [color]: Array.from(new Set([...(prev[color] || []), ...res.urls])),
      }));
      toast.success(
        `Đã thêm ${res.urls.length} ảnh cho màu ${colorLabels[color] || color}; mọi size cùng màu đã dùng chung ảnh này.`,
      );
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Tải ảnh lên thất bại');
    } finally {
      setUploadingColor(null);
      e.target.value = '';
    }
  };

  const removeColorImage = (color: string, index: number) => {
    setProdColorImages(prev => ({ ...prev, [color]: (prev[color] || []).filter((_, i) => i !== index) }));
  };

  const mergedImages = (): string[] => {
    const all = [...prodImages];
    Object.values(prodColorImages).forEach(urls => {
      urls.forEach(url => { if (!all.includes(url)) all.push(url); });
    });
    return all;
  };

  const buildColorImagesPayload = () => {
    const valid = new Set(colorsNeedingImages());
    return Object.entries(prodColorImages)
      .filter(([color, urls]) => valid.has(color) && urls.length > 0)
      .map(([color, images]) => ({ color, images }));
  };

  const buildBasePayload = () => {
    const payload: Record<string, any> = {
      name: prodName,
      categoryId: prodCategoryId,
      description: prodDescription,
      basePrice: Number(prodBasePrice),
      depositAmount: Number(prodDepositAmount),
      status: prodStatus,
      images: mergedImages().length > 0 ? mergedImages() : [DEFAULT_PRODUCT_IMAGE],
      colorImages: buildColorImagesPayload(),
      videos: prodVideos,
      style: prodStyle,
      occasions: prodOccasions,
      styleCategoryIds: prodStyleCategoryIds,
      eventCategoryIds: prodEventCategoryIds,
      customTags: prodCustomTags,
    };
    if (String(prodReplacementValue ?? '').trim() !== '') {
      payload.replacementValue = Math.round(Number(prodReplacementValue));
    } else if (editingProduct && editingProduct.replacementValue != null) {
      payload.replacementValue = null;
    }
    return payload;
  };

  const validateWizardStep1 = () => {
    if (prodName && !prodCategoryId) {
      toast.error('Vui lòng chọn danh mục cho áo dài');
      return false;
    }
    if (!prodName || !prodCategoryId || prodBasePrice === '' || prodDepositAmount === '') {
      toast.error('Vui lòng điền đầy đủ thông tin bắt buộc ở bước 1');
      return false;
    }
    const base = Number(prodBasePrice);
    const deposit = Number(prodDepositAmount);
    if (!Number.isInteger(base) || base <= 0) {
      toast.error('Giá thuê/ngày phải là số nguyên dương (VNĐ)');
      return false;
    }
    if (!Number.isInteger(deposit) || deposit < 0 || deposit > 5000000 || deposit % 1000 !== 0) {
      toast.error('Tiền đặt cọc phải là bội số 1.000đ (0đ hoặc tối đa 5.000.000đ)');
      return false;
    }
    if (deposit > 0 && deposit < 20000) {
      toast.error('Tiền đặt cọc nếu thu phải từ 20.000đ trở lên (hoặc 0đ)');
      return false;
    }
    // Phải dùng >= cho khớp với backend (products.service.ts), nếu chỉ chặn > thì
    // trường hợp cọc BẰNG giá thuê sẽ lọt qua bước 1 rồi mới bị từ chối ở bước 2.
    if (deposit >= base) {
      toast.error('Giá cọc phải nhỏ hơn giá thuê');
      return false;
    }
    if (String(prodReplacementValue ?? '').trim() !== '') {
      const repVal = Number(prodReplacementValue);
      if (!Number.isInteger(repVal) || repVal < 100000 || repVal > 50000000) {
        toast.error('Giá trị bồi hoàn phải từ 100.000đ đến 50.000.000đ');
        return false;
      }
      if (repVal < base || repVal < deposit) {
        toast.error('Giá trị bồi hoàn phải lớn hơn hoặc bằng giá thuê và tiền cọc');
        return false;
      }
    }
    if (mergedImages().length === 0) {
      toast.error('Cần tải lên ít nhất 1 hình ảnh sản phẩm');
      return false;
    }
    return true;
  };

  const handlePrepareSizeChart = async () => {
    if (editingProduct || createdDraftId) return;
    if (!validateWizardStep1()) return;
    const normalized = normalizeVariants(variants);
    if (normalized.length === 0) {
      toast.error('Cần ít nhất 1 dòng biến thể hợp lệ (size + màu) trước khi nhập bảng size.');
      return;
    }
    setSavingDraft(true);
    try {
      const created: any = await productsApi.create({
        ...buildBasePayload(),
        status: 'DRAFT',
        variants: normalized,
      });
      setCreatedDraftId(created._id);
      if (normalized.length !== variants.length) {
        toast.success('Đã gộp các biến thể trùng size/màu/chất liệu.');
      }
    } catch (err: any) {
      toast.error(err.message || 'Lưu biến thể thất bại. Vui lòng thử lại.');
    } finally {
      setSavingDraft(false);
    }
  };

  /**
   * Edit mode: step 3 generates smart tags from the SAVED name/description, so new text from
   * step 1 (typed, or suggested by UC-C10) has to be saved first or the tags describe the old
   * listing. Every product update sends the listing back to moderation, so ask before saving.
   * Returns false when the provider wants to stay on step 2.
   */
  const saveListingTextBeforeTagging = async (): Promise<boolean> => {
    if (!editingProduct) return true;
    const unchanged =
      prodName === (editingProduct.name ?? '') && prodDescription === (editingProduct.description ?? '');
    if (unchanged) return true;
    if (!prodName.trim()) {
      toast.error('Vui lòng nhập tên áo dài ở bước 1 trước khi gắn thẻ.');
      return false;
    }
    const result = await ConfirmModal.pause(
      'Lưu tên và mô tả mới?',
      'Thẻ thông minh ở bước tiếp theo được gợi ý từ tên và mô tả đã lưu. Lưu ngay để thẻ khớp với nội dung mới? Áo sẽ chờ duyệt lại như mọi lần cập nhật.',
      { confirmButtonText: 'Lưu và tiếp tục', cancelButtonText: 'Bỏ qua, chưa lưu' },
    );
    if (!result.isConfirmed) {
      // "Bỏ qua" continues without saving; closing the dialog stays on step 2.
      return result.dismiss === Swal.DismissReason.cancel;
    }
    setSavingDraft(true);
    try {
      await productsApi.update(editingProduct._id, { name: prodName, description: prodDescription });
      // Later checks compare against what is saved now.
      setEditingProduct({ ...editingProduct, name: prodName, description: prodDescription });
      toast.success('Đã lưu tên và mô tả mới.');
      return true;
    } catch (err: any) {
      toast.error(err.message || 'Lưu tên và mô tả thất bại. Vui lòng thử lại.');
      return false;
    } finally {
      setSavingDraft(false);
    }
  };

  const handleWizardNext = async () => {
    if (wizardStep === 1) {
      if (!validateWizardStep1()) return;
      setWizardStep(2);
      return;
    }
    if (wizardStep === 2) {
      // Edit mode: biến thể được quản lý ở tab Tồn kho, chỉ cần sang bước gắn thẻ.
      if (editingProduct) {
        if (await saveListingTextBeforeTagging()) setWizardStep(3);
        return;
      }
      if (!createdDraftId) {
        await handlePrepareSizeChart();
        return;
      }
      try {
        const response = await sizeChartApi.get(createdDraftId);
        const declaredSizes = new Set(response.sizes.map(size => size.trim().toUpperCase()));
        const chart = response.sizeChart;
        if (chart?.status !== 'CONFIRMED' || chart.rows.length !== declaredSizes.size || chart.rows.some(row => !declaredSizes.has(row.size))) {
          toast.error('Hãy lưu và xác nhận bảng size ở bước 2 trước khi tiếp tục.');
          return;
        }
        // Keep images and product details current for the existing AI tagging step. The draft stays
        // DRAFT whatever the step-1 status select says; only "Đăng áo dài" submits it for review.
        await productsApi.update(createdDraftId, { ...buildBasePayload(), status: 'DRAFT' });
        setWizardStep(3);
      } catch (err: any) {
        toast.error(err.message || 'Không kiểm tra được bảng size. Vui lòng thử lại.');
      }
    }
  };

  const handleWizardBack = () => setWizardStep(step => Math.max(1, step - 1));

  /** Edit-mode stepper: jumping into step 3 goes through the same save check as "Tiếp tục". */
  const handleWizardGoTo = async (step: number) => {
    if (!editingProduct || step === wizardStep) return;
    if (step === 3 && !(await saveListingTextBeforeTagging())) return;
    setWizardStep(step);
  };

  const handleWizardFinish = async () => {
    // A draft opened again from the list is in edit mode, but publishing it still needs a smart tag.
    const publishingDraft = !editingProduct || editingProduct.status === 'DRAFT';
    let tagCodes = activeTagCodes;
    if (editingProduct?.status === 'DRAFT' && tagCodes.length < 1) {
      // Step 3 was not opened this time: use the tags already saved on the draft.
      try {
        tagCodes = (await smartTagService.list(editingProduct._id))
          .filter((assignment) => assignment.status === 'ACTIVE')
          .map((assignment) => assignment.tagCode);
      } catch {
        tagCodes = [];
      }
    }
    if (publishingDraft && tagCodes.length < 1) {
      toast.error('Hãy tạo và chọn ít nhất 1 thẻ thông minh ở bước 3 trước khi đăng.');
      if (editingProduct) await handleWizardGoTo(3);
      return;
    }
    if (!validateWizardStep1()) return;
    try {
      const targetId = editingProduct?._id ?? createdDraftId;
      if (!targetId) return;
      if (!editingProduct || editingProduct.sizeChartPolicyVersion === 1) {
        const response = await sizeChartApi.get(targetId);
        const chart = response.sizeChart;
        const declaredSizes = new Set(response.sizes.map(size => size.trim().toUpperCase()));
        if (chart?.status !== 'CONFIRMED' || chart.rows.length !== declaredSizes.size || chart.rows.some(row => !declaredSizes.has(row.size))) {
          toast.error('Hãy lưu và xác nhận bảng size riêng của mẫu áo trước khi gửi duyệt.');
          return;
        }
      }
      // Trường phái & dịp lễ suy ngược từ thẻ đã chọn (thẻ là nguồn sự thật);
      // nếu chưa mở bước thẻ (edit nhanh giá/mô tả) thì giữ nguyên giá trị cũ.
      const styleFromTags = tagCodes.map(code => TAG_TO_STYLE[code]).find(Boolean);
      const occasionsFromTags = tagCodes.map(code => TAG_TO_OCCASION[code]).filter(Boolean);
      // Danh mục lọc cũng suy từ thẻ; nếu chưa có thẻ nào thì giữ nguyên giá trị cũ.
      const styleIdsFromTags = styleCategories
        .filter(category => tagCodes.some(code => TAG_TO_STYLE_SLUG[code] === category.slug))
        .map(category => category.id);
      const eventIdsFromTags = eventCategories
        .filter(category => tagCodes.some(code => TAG_TO_EVENT_SLUG[code] === category.slug))
        .map(category => category.id);
      await productsApi.update(targetId, {
        ...buildBasePayload(),
        status: 'ACTIVE',
        style: tagCodes.length ? (styleFromTags || prodStyle) : prodStyle,
        occasions: tagCodes.length ? occasionsFromTags : prodOccasions,
        styleCategoryIds: tagCodes.length ? styleIdsFromTags : prodStyleCategoryIds,
        eventCategoryIds: tagCodes.length ? eventIdsFromTags : prodEventCategoryIds,
      });
      toast.success(
        editingProduct && !publishingDraft
          ? `Cập nhật áo dài "${prodName}" thành công! Sản phẩm đang chờ kiểm duyệt.`
          : `Đăng áo dài "${prodName}" thành công! Sản phẩm đang chờ kiểm duyệt.`
      );
      setIsModalOpen(false);
      resetProductForm();
      await fetchProducts();
    } catch (err: any) {
      toast.error(err.message || 'Thao tác thất bại.');
    }
  };

  const resetProductForm = () => {
    setEditingProduct(null);
    setCreatedDraftId(null);
    setActiveTagCodes([]);
    setProdCustomTags([]);
    setCustomTagInput('');
    setWizardStep(1);
    setProdImages([]);
    setProdColorImages({});
    setProdVideos([]);
    setVariants([emptyVariant()]);
    setEditInvSummary([]);
  };

  const handleWizardCancel = async () => {
    // Bỏ dở một bản nháp vừa tạo -> lưu lại để làm tiếp sau, hoặc xóa nó (kèm tồn kho) cho sạch.
    if (createdDraftId && !editingProduct) {
      const result = await Swal.fire({
        title: 'Đóng khi chưa đăng áo dài?',
        html: 'Lưu nháp để lần sau mở lại từ danh sách sản phẩm (nhãn <b>Dự thảo</b>) và làm tiếp, hoặc xóa bản nháp kèm toàn bộ biến thể và số lượng đã nhập.<br/><br/>Bấm <b>×</b> để quay lại tiếp tục tạo.',
        icon: 'question',
        // The app stylesheet hides SweetAlert's deny button, so "delete" uses the cancel button
        // and the close button (×), Esc or a click outside means "keep creating".
        showCancelButton: true,
        showCloseButton: true,
        confirmButtonText: 'Lưu nháp và đóng',
        cancelButtonText: 'Hủy và xóa nháp',
        confirmButtonColor: 'var(--color-primary)',
        cancelButtonColor: '#DC2626',
      });
      if (result.isConfirmed) {
        // Keep what was typed after the draft was created; the draft stays hidden from customers.
        try {
          await productsApi.update(createdDraftId, { ...buildBasePayload(), status: 'DRAFT' });
          toast.success('Đã lưu nháp. Mở lại áo có nhãn "Dự thảo" để làm tiếp và đăng.');
        } catch {
          toast.warning('Đã giữ bản nháp, nhưng chưa lưu được các thay đổi mới nhất.');
        }
        resetProductForm();
        setIsModalOpen(false);
        await fetchProducts();
        return;
      }
      if (result.dismiss !== Swal.DismissReason.cancel) return;
      try { await productsApi.remove(createdDraftId); } catch { /* ignore */ }
    } else if (!editingProduct && (prodName.trim() || mergedImages().length > 0)) {
      // Nothing is saved before the variants are stored in step 2, so closing here loses the input.
      const result = await ConfirmModal.delete(
        'Bỏ thông tin đang nhập?',
        'Áo dài chưa được lưu. Đóng lúc này sẽ mất các thông tin và ảnh vừa nhập.',
        { confirmButtonText: 'Bỏ và đóng', cancelButtonText: 'Tiếp tục nhập' },
      );
      if (!result.isConfirmed) return;
    }
    resetProductForm();
    setIsModalOpen(false);
  };

  return {
    loadEditInvSummary, openAddModal, openEditModal, handleDuplicateProduct, handleWizardCancel,
    handleImageChange, removeImage, handleVideoChange, removeVideo, updateVariantRow, removeVariantRow,
    addVariantRow, colorsNeedingImages, handleColorImageChange, removeColorImage, handleWizardFinish,
    handleWizardBack, handleWizardNext, handleWizardGoTo, handlePrepareSizeChart,
  };
}
