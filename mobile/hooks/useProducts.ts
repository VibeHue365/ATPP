import { useCallback, useEffect, useState } from 'react';
import { productApi } from '@/apis/productApi';
import type { Product, ProductCategory, ProductFilters } from '@/types/product';
import { getApiErrorMessage } from '@/utils/apiError';

let cachedProductCategories: { data: ProductCategory[]; expiresAt: number } | null = null;
const CATEGORIES_CACHE_TTL_MS = 5 * 60 * 1000;

export function useProductCategories() {
  const [categories, setCategories] = useState<ProductCategory[]>(() =>
    cachedProductCategories && cachedProductCategories.expiresAt > Date.now()
      ? cachedProductCategories.data
      : [],
  );
  const [loading, setLoading] = useState(categories.length === 0);

  const reload = useCallback(async (force = false) => {
    if (!force && cachedProductCategories && cachedProductCategories.expiresAt > Date.now()) {
      setCategories(cachedProductCategories.data);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const res = await productApi.categories();
      const list = Array.isArray(res) ? res : [];
      cachedProductCategories = {
        data: list,
        expiresAt: Date.now() + CATEGORIES_CACHE_TTL_MS,
      };
      setCategories(list);
    } catch {
      // Keep existing categories if network temporarily fails
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { categories, loading, reload };
}

export function useProducts(filters: ProductFilters, personalized = false) {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const load = useCallback(async () => {
    try {
      setLoading(true); setError(null);
      const response = personalized
        ? await productApi.personalized(filters)
        : await productApi.list(filters);
      setProducts(response.data ?? []); setTotal(response.meta?.total ?? 0); setTotalPages(response.meta?.totalPages ?? 1);
    } catch (cause) {
      setError(getApiErrorMessage(cause, 'Không thể tải danh sách áo dài'));
    } finally { setLoading(false); }
  }, [JSON.stringify(filters), personalized]);

  useEffect(() => { void load(); }, [load]);
  return { products, loading, error, total, totalPages, reload: load };
}
