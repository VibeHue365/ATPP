import React from 'react';
import Swal from 'sweetalert2';
import type { useToast } from '../../../components/feedback/Toast';
import { ConfirmModal } from '../../../utils/confirmModal';
import { inventoryApi, productsApi } from '../api/providerDashboardApi';
import type { useProductWizardState } from '../collections/useProductWizardState';
import { colorLabels } from '../constants';
import { variantKeyOf, variantLabelOf } from './inventoryHelpers';
import type { InventoryItem } from './inventoryGrouping';
import type { useProviderInventoryState } from './useProviderInventoryState';

type Dependencies = Pick<ReturnType<typeof useProviderInventoryState>,
  'setIsLoadingInventory' | 'invPage' | 'debouncedInvSearch' | 'invStatusFilter' | 'invConditionFilter' | 'invSortBy' | 'invLimit' | 'setInventoryItems' | 'setInvTotal' | 'setInventorySummary' | 'setMyProductsList' | 'addInvProductId' | 'addInvMaterial' | 'addInvSize' | 'addInvColor' | 'addInvQuantity' | 'addInvCondition' | 'addInvNotes' | 'myProductsList' | 'setIsAddInventoryOpen' | 'setAddInvProductId' | 'setAddInvSize' | 'setAddInvColor' | 'setAddInvMaterial' | 'setAddInvQuantity' | 'setAddInvCondition' | 'setAddInvNotes' | 'editInvItem' | 'editInvStatus' | 'editInvCondition' | 'editInvNotes' | 'setIsEditInventoryOpen' | 'setEditInvItem' | 'setInvSummaryPage' | 'setInvPage' | 'variantEditRow' | 'variantBusy' | 'variantEditQty' | 'setVariantBusy' | 'setVariantEditRow'
> &
  Pick<ReturnType<typeof useProductWizardState>,
    'editingProduct' | 'isModalOpen'
  > &
{
  toast: ReturnType<typeof useToast>;
  loadEditInvSummary: (productId: string) => Promise<void>;
};

/**
 * The "Sản phẩm chi tiết" tab groups items by variant on the client, so it needs every item at once
 * (a server page of 10 would split a variant). Search, filters and sorting run client-side.
 * The API caps one page at 100 items, so the list is read page by page, ordered by the unique SKU
 * (createdAt ties between bulk-created items would make pages overlap).
 */
const INVENTORY_PAGE_SIZE = 100;
const INVENTORY_MAX_PAGES = 50;

async function fetchAllInventoryItems() {
  const byId = new Map<string, InventoryItem>();
  let total = 0;
  for (let page = 1; page <= INVENTORY_MAX_PAGES; page += 1) {
    const res: any = await inventoryApi.listFiltered('', '', '', 'sku_asc', page, INVENTORY_PAGE_SIZE);
    const batch: InventoryItem[] = res?.items || [];
    total = Number(res?.total) || 0;
    for (const item of batch) byId.set(String(item._id), item);
    if (batch.length < INVENTORY_PAGE_SIZE || byId.size >= total) break;
  }
  const items = [...byId.values()];
  return { items, total: Math.max(total, items.length) };
}

/** Recreated each render so handlers retain the dashboard's existing closure semantics. */
export function createInventoryActions({
  setIsLoadingInventory, setInventoryItems, setInvTotal, setInventorySummary, setMyProductsList, toast,
  addInvProductId, addInvMaterial, addInvSize, addInvColor, addInvQuantity, addInvCondition,
  addInvNotes, myProductsList, setIsAddInventoryOpen, setAddInvProductId, setAddInvSize, setAddInvColor,
  setAddInvMaterial, setAddInvQuantity, setAddInvCondition, setAddInvNotes, editingProduct,
  loadEditInvSummary, editInvItem, editInvStatus, editInvCondition, editInvNotes,
  setIsEditInventoryOpen, setEditInvItem, isModalOpen, variantEditRow,
  variantBusy, variantEditQty, setVariantBusy, setVariantEditRow,
}: Dependencies) {
  const fetchInventoryData = async (options?: { silent?: boolean; itemsOnly?: boolean; page?: number }) => {
    if (!options?.silent) setIsLoadingInventory(true);
    try {
      const { items, total } = await fetchAllInventoryItems();
      setInventoryItems(items);
      setInvTotal(total);

      if (!options?.itemsOnly) {
        const summary: any = await inventoryApi.getSummary();
        setInventorySummary(summary || []);

        const productsRes: any = await productsApi.listForInventory();
        setMyProductsList(productsRes?.items || []);
      }
    } catch (e) {
      console.error('Failed to load inventory:', e);
      toast.error('Không thể đồng bộ dữ liệu tồn kho');
    } finally {
      if (!options?.silent) setIsLoadingInventory(false);
    }
  };

  const handleCreateInventoryItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addInvProductId) {
      toast.error('Vui lòng chọn sản phẩm');
      return;
    }
    if (!addInvMaterial) {
      toast.error('Vui lòng chọn chất liệu');
      return;
    }
    try {
      await inventoryApi.createItem({
        productId: addInvProductId,
        size: addInvSize,
        color: addInvColor,
        material: addInvMaterial,
        quantity: Number(addInvQuantity),
        conditionStatus: addInvCondition,
        notes: addInvNotes
      });
      toast.success('Nhập kho hiện vật thành công!');

      // Nhập kho có thể sinh ra MÀU MỚI chưa từng có ảnh riêng (backend $addToSet vào product.colors).
      // Không tạo mục ảnh rỗng dưới DB vì nó sẽ bị lọc bỏ khi lưu sản phẩm — thay vào đó nhắc luôn cho người bán.
      const targetProduct = myProductsList.find(p => p._id === addInvProductId);
      const hasColorImages = (targetProduct?.colorImages || []).some(
        (entry: any) => (entry?.color || '').toUpperCase() === addInvColor.toUpperCase() && (entry?.images || []).length > 0,
      );
      if (targetProduct && !hasColorImages) {
        Swal.fire({
          title: `Màu ${colorLabels[addInvColor] || addInvColor} chưa có ảnh riêng`,
          html: `Khách xem <b>${targetProduct.name}</b> và chọn màu này sẽ thấy ảnh chung của sản phẩm.<br/><br/>Vào <b>Sửa sản phẩm → bước 2 → Ảnh theo màu</b> để thêm ảnh cho đúng màu.`,
          icon: 'info',
          confirmButtonText: 'Đã hiểu',
          confirmButtonColor: 'var(--color-primary)',
        });
      }

      setIsAddInventoryOpen(false);
      // Reset form
      setAddInvProductId('');
      setAddInvSize('M');
      setAddInvColor('WHITE');
      setAddInvMaterial('');
      setAddInvQuantity(1);
      setAddInvCondition('GOOD');
      setAddInvNotes('');
      // Refetch
      fetchInventoryData({ silent: true });
      if (editingProduct) {
        void loadEditInvSummary(editingProduct._id);
      }
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi nhập kho hiện vật');
    }
  };

  const handleUpdateInventoryItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editInvItem) return;
    try {
      await inventoryApi.updateItem(editInvItem._id, {
        status: editInvStatus,
        conditionStatus: editInvCondition,
        notes: editInvNotes
      });
      toast.success('Cập nhật trạng thái hiện vật thành công!');
      setIsEditInventoryOpen(false);
      setEditInvItem(null);
      fetchInventoryData({ silent: true });
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi cập nhật trạng thái');
    }
  };

  const handleQuickUpdateStatus = async (
    itemId: string,
    newStatus: string,
    currentCondition?: string,
    currentNotes?: string,
  ) => {
    try {
      await inventoryApi.updateItem(itemId, {
        status: newStatus,
        conditionStatus: currentCondition,
        notes: currentNotes,
      });
      const statusLabel =
        newStatus === 'AVAILABLE'
          ? 'Sẵn sàng'
          : newStatus === 'CLEANING'
          ? 'Đang giặt'
          : 'Bảo trì';
      toast.success(`Đã chuyển trạng thái sang "${statusLabel}"!`);
      await fetchInventoryData({ silent: true });
    } catch (err: any) {
      toast.error(err.message || 'Lỗi khi cập nhật trạng thái');
      throw err;
    }
  };

  /** Marks several washed/repaired items as available with one toast and one refresh. */
  const handleBulkMarkAvailable = async (items: InventoryItem[]) => {
    const targets = (items || []).filter(Boolean);
    if (targets.length === 0) return;
    let updated = 0;
    const failed: string[] = [];
    for (const item of targets) {
      try {
        await inventoryApi.updateItem(item._id, {
          status: 'AVAILABLE',
          conditionStatus: item.conditionStatus,
          notes: item.notes,
        });
        updated += 1;
      } catch {
        failed.push(item.sku || item._id);
      }
    }
    if (updated > 0) toast.success(`Đã chuyển ${updated} hiện vật sang "Sẵn sàng"!`);
    if (failed.length > 0) toast.error(`Không cập nhật được ${failed.length} hiện vật: ${failed.join(', ')}`);
    await fetchInventoryData({ silent: true });
  };

  const handleDeleteInventoryItem = async (itemId: string) => {
    const result = await ConfirmModal.delete(
      'Ngừng cho thuê áo này?',
      'Áo sẽ không còn trong kho và khách không đặt được nữa. Lịch sử thuê vẫn được giữ.',
      {
        confirmButtonText: 'Đồng ý ngừng cho thuê',
        cancelButtonText: 'Hủy bỏ',
      }
    );

    if (result.isConfirmed) {
      try {
        await inventoryApi.deleteItem(itemId);
        toast.success('Đã ngừng cho thuê áo này!');
        fetchInventoryData({ silent: true });
      } catch (err: any) {
        toast.error(err.message || 'Lỗi xảy ra khi ngừng cho thuê áo.');
      }
    }
  };

  // Keep the provider on the page they were editing; both tables clamp the page if it no longer exists.
  const refreshAfterVariantChange = async () => {
    await fetchInventoryData({ silent: true });
    if (isModalOpen && editingProduct) {
      void loadEditInvSummary(editingProduct._id);
    }
  };

  const handleAdjustVariantQuantity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!variantEditRow || variantBusy) return;
    const raw = variantEditQty.trim();
    const target = Number(raw);
    if (raw === '' || !Number.isInteger(target) || target < 0 || target > 100) {
      toast.error('Số lượng phải là số nguyên từ 0 đến 100.');
      return;
    }

    // Giảm số lượng là thao tác thanh lý, không lùi lại được — phải hỏi lại cho chắc
    const current = Number(variantEditRow.total) || 0;
    if (target < current) {
      const willRetire = current - target;
      const confirm = await Swal.fire({
        title: target === 0 ? 'Đưa biến thể về HẾT HÀNG?' : 'Xác nhận giảm số lượng?',
        html:
          `Sẽ ngừng cho thuê <b>${willRetire}</b> chiếc của <b>${variantLabelOf(variantEditRow)}</b>.` +
          (target === 0
            ? '<br/><br/>Biến thể vẫn còn trên sản phẩm nhưng khách sẽ không đặt được. Bạn có thể nhập thêm hàng bất cứ lúc nào.'
            : ''),
        icon: 'warning',
        showCancelButton: true,
        confirmButtonText: 'Đồng ý',
        cancelButtonText: 'Hủy bỏ',
        confirmButtonColor: 'var(--color-primary)',
        cancelButtonColor: '#71717A',
      });
      if (!confirm.isConfirmed) return;
    }

    setVariantBusy(true);
    try {
      const res: any = await inventoryApi.adjustVariantQuantity({
        ...variantKeyOf(variantEditRow),
        targetQuantity: target,
      });
      setVariantEditRow(null);
      await refreshAfterVariantChange();
      if (res?.shortfall > 0) {
        await Swal.fire({
          title: 'Đã xử lý một phần',
          html: `${res.message}<br/><br/><b>Không thể ngừng cho thuê:</b><br/>${res.skipped
            .map((s: any) => `${s.sku} — ${s.reason}`)
            .join('<br/>')}`,
          icon: 'warning',
          confirmButtonColor: 'var(--color-primary)',
        });
      } else {
        toast.success(res?.message || 'Cập nhật số lượng thành công!');
      }
    } catch (err: any) {
      Swal.fire({
        title: 'Không thể đổi số lượng',
        text: err.message || 'Lỗi xảy ra khi cập nhật số lượng biến thể.',
        icon: 'error',
        confirmButtonColor: 'var(--color-primary)',
      });
    } finally {
      setVariantBusy(false);
    }
  };

  const handleRemoveVariant = async (row: any) => {
    if (variantBusy) return;
    const label = variantLabelOf(row);
    const result = await ConfirmModal.delete(
      'Xóa biến thể này?',
      `Sẽ gỡ hẳn ${label} khỏi sản phẩm "${row.productName}" và ngừng cho thuê ${row.total} chiếc. Khách hàng sẽ không còn thấy biến thể này để đặt hàng.`,
      {
        confirmButtonText: 'Xóa biến thể',
        cancelButtonText: 'Hủy bỏ',
      }
    );
    if (!result.isConfirmed) return;

    setVariantBusy(true);
    try {
      const res: any = await inventoryApi.removeVariant({
        body: JSON.stringify(variantKeyOf(row)),
      });
      await refreshAfterVariantChange();
      toast.success(res?.message || 'Đã xóa biến thể thành công!');
    } catch (err: any) {
      toast.error(err.message || 'Lỗi xảy ra khi xóa biến thể.');
    } finally {
      setVariantBusy(false);
    }
  };

  return {
    fetchInventoryData, handleRemoveVariant, handleDeleteInventoryItem, handleCreateInventoryItem,
    handleUpdateInventoryItem, handleQuickUpdateStatus, handleAdjustVariantQuantity, handleBulkMarkAvailable,
  };
}
