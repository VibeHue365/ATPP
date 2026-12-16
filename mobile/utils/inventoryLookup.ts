export interface InventoryPageResponse<T = any> {
  items?: T[];
  total?: number;
}

export interface InventoryChipLike {
  _id?: string;
  sku?: string;
  [key: string]: any;
}

const INVENTORY_PAGE_SIZE = 100;
const MAX_PRELOAD_PAGES = 5;

export function matchesInventoryCode(chip: InventoryChipLike, cleanUpperCode: string): boolean {
  if (!cleanUpperCode) return false;
  return (
    String(chip.sku || '').toUpperCase() === cleanUpperCode ||
    String(chip._id || '').toUpperCase() === cleanUpperCode
  );
}

/**
 * Loads inventory pages sequentially/batched up to `maxPages * pageSize` items
 * so shops with >100 items aren't truncated at page 1, while keeping the real `total`.
 */
export async function fetchInventoryPages<T extends InventoryChipLike>(
  fetchPage: (params: { page: number; limit: number }) => Promise<InventoryPageResponse<T>>,
  pageSize = INVENTORY_PAGE_SIZE,
  maxPages = MAX_PRELOAD_PAGES,
): Promise<{ items: T[]; total: number }> {
  const first = await fetchPage({ page: 1, limit: pageSize });
  const firstItems = Array.isArray(first?.items) ? first.items : [];
  const total =
    typeof first?.total === 'number' && Number.isFinite(first.total)
      ? Math.max(first.total, firstItems.length)
      : firstItems.length;

  const totalPages = Math.min(maxPages, Math.ceil(total / pageSize));
  if (totalPages <= 1 || firstItems.length === 0) {
    return { items: firstItems, total };
  }

  const remainingPages = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, i) =>
      fetchPage({ page: i + 2, limit: pageSize }).catch(() => ({ items: [] as T[] })),
    ),
  );

  const merged = [...firstItems];
  const seen = new Set(
    firstItems.map((item) => String(item._id || item.sku || '')).filter(Boolean),
  );
  for (const res of remainingPages) {
    for (const item of Array.isArray(res?.items) ? res.items : []) {
      const key = String(item._id || item.sku || '');
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      merged.push(item);
    }
  }

  return { items: merged, total };
}
