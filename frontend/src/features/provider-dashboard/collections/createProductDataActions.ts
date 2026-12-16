import type { useToast } from '../../../components/feedback/Toast';
import { ConfirmModal } from '../../../utils/confirmModal';
import { categoryService } from '../../categories/services/categoryService';
import { productsApi } from '../api/providerDashboardApi';
import type { useProductWizardState } from './useProductWizardState';
import type { useProviderProductsState } from './useProviderProductsState';

type Dependencies = Pick<ReturnType<typeof useProviderProductsState>,
  'setLoadingProducts' | 'debouncedProdSearch' | 'prodSortBy' | 'prodPage' | 'prodLimit' | 'prodSizeFilter' | 'prodColorFilter' | 'products' | 'setProducts' | 'setProdTotal' | 'setProdSummary' | 'setCategories' | 'setStyleCategories' | 'setEventCategories'
> &
  Pick<ReturnType<typeof useProductWizardState>,
    'prodCategoryId' | 'setProdCategoryId'
  > &
{
  toast: ReturnType<typeof useToast>;
  fetchInventoryData?: (options?: { silent?: boolean; itemsOnly?: boolean; page?: number }) => Promise<void>;
};

/** Recreated each render so handlers retain the dashboard's existing closure semantics. */
export function createProductDataActions({
  setLoadingProducts, debouncedProdSearch, prodSortBy, prodPage, prodLimit, prodSizeFilter,
  prodColorFilter, products, setProducts, setProdTotal, setProdSummary, toast, setCategories, prodCategoryId, setProdCategoryId,
  setStyleCategories, setEventCategories, fetchInventoryData,
}: Dependencies) {
  const fetchProducts = async () => {
    setLoadingProducts(true);
    try {
      const res: any = await productsApi.listFiltered(encodeURIComponent(debouncedProdSearch), prodSortBy, prodPage, prodLimit, prodSizeFilter, prodColorFilter);
      setProducts(res?.items || []);
      setProdTotal(res?.total || 0);
      setProdSummary({
        total: Number(res?.summary?.total) || 0,
        active: Number(res?.summary?.active) || 0,
        hidden: Number(res?.summary?.hidden) || 0,
        pending: Number(res?.summary?.pending) || 0,
      });
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || 'Lỗi tải danh sách sản phẩm');
    } finally {
      setLoadingProducts(false);
    }
  };

  const fetchCategories = async () => {
    try {
      const data = await productsApi.listCategories<any[]>();
      setCategories(data);
      if (data.length > 0 && !prodCategoryId) {
        setProdCategoryId(data[0]._id || data[0].id);
      }
    } catch (err) {
      console.error('Lỗi tải danh mục:', err);
    }
  };

  const fetchServiceCategories = async () => {
    try {
      const [styles, events] = await Promise.all([
        categoryService.getPublic({ type: 'STYLE', status: 'ACTIVE', limit: 100 }),
        categoryService.getPublic({ type: 'EVENT', status: 'ACTIVE', limit: 100 }),
      ]);
      setStyleCategories(styles);
      setEventCategories(events);
    } catch (err) {
      console.error('Lỗi tải danh mục phong cách và dịp phù hợp:', err);
    }
  };

  const handleDeleteProduct = async (id: string, name: string): Promise<boolean> => {
    const result = await ConfirmModal.delete(
      'Xóa sản phẩm Áo Dài?',
      `Bạn có chắc chắn muốn xóa áo dài "${name}" không? Sản phẩm sẽ biến mất khỏi gian hàng và danh sách quản lý (nếu đang có lịch thuê hoạt động, dữ liệu lịch hiện tại vẫn được giữ kín để tiếp tục chạy).`,
      {
        confirmButtonText: 'Xóa sản phẩm',
        cancelButtonText: 'Hủy',
      }
    );

    if (!result.isConfirmed) {
      return false;
    }

    try {
      const deletedProduct = products.find((product) => product._id === id);
      const res: any = await productsApi.remove(id);
      setProducts((current) => current.filter((product) => product._id !== id));
      setProdTotal((current) => Math.max(0, current - 1));
      setProdSummary((current) => {
        const wasActive = deletedProduct?.status === 'ACTIVE'
          && deletedProduct?.moderationStatus === 'APPROVED';
        // Drafts are not counted as pending review (see the backend summary).
        const wasPending = deletedProduct?.moderationStatus === 'PENDING_REVIEW'
          && deletedProduct?.status !== 'DRAFT';
        return {
          total: Math.max(0, current.total - 1),
          active: Math.max(0, current.active - (wasActive ? 1 : 0)),
          hidden: Math.max(0, current.hidden - (wasActive ? 0 : 1)),
          pending: Math.max(0, current.pending - (wasPending ? 1 : 0)),
        };
      });
      if (res?.softDeleted) {
        toast.success(
          `Đã xóa "${name}" khỏi gian hàng và danh sách quản lý. Các lịch thuê đang hoạt động của sản phẩm này vẫn tiếp tục chạy.`,
        );
      } else {
        toast.success(`Đã xóa thành công sản phẩm "${name}".`);
      }
      void fetchProducts();
      void fetchInventoryData?.({ silent: true });
      return true;
    } catch (err: any) {
      toast.error(err.message || 'Xóa sản phẩm thất bại.');
      return false;
    }
  };

  return { fetchCategories, fetchServiceCategories, fetchProducts, handleDeleteProduct };
}
