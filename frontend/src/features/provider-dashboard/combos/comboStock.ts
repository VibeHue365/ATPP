export interface InventorySummaryRow {
  productId?: string | { _id?: unknown; id?: unknown; toString?: () => string } | null;
  available?: number | string | null;
  total?: number | string | null;
  rented?: number | string | null;
  maintenance?: number | string | null;
  bookedAhead?: number | string | null;
}

export interface ProductStockSummary {
  available: number;
  total: number;
}

export interface ComboAoDaiQuantityValidation {
  error: string | null;
  warning: string | null;
}

function toIdString(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    const obj = value as { _id?: unknown; id?: unknown };
    if (obj._id !== undefined && obj._id !== null) return String(obj._id);
    if (obj.id !== undefined && obj.id !== null) return String(obj.id);
  }
  return String(value);
}

/**
 * Aggregates stock across all variant rows returned by GET /inventory/summary.
 * Returns null if no productId is selected, summary is not an array, or the
 * product has no inventory rows yet.
 */
export function getProductStockSummary(
  inventorySummary: InventorySummaryRow[] | unknown,
  productId: unknown,
): ProductStockSummary | null {
  const targetId = toIdString(productId);
  if (!targetId || !Array.isArray(inventorySummary)) return null;

  let matched = false;
  let available = 0;
  let total = 0;

  for (const row of inventorySummary) {
    if (toIdString(row?.productId) !== targetId) continue;
    matched = true;
    available += Math.max(0, Number(row?.available) || 0);
    total += Math.max(0, Number(row?.total) || 0);
  }

  return matched ? { available, total } : null;
}

/**
 * Balanced validation rule for combo Ao Dai quantity:
 * - Block invalid integers (< 1 or non-integer).
 * - Block qty > total when the product already has active inventory records (total > 0).
 * - Warn (do not block) when no inventory exists yet or when all active items are currently busy (available === 0).
 */
export function validateComboAoDaiQuantity(
  rawQty: number | '' | null | undefined,
  stockSummary: ProductStockSummary | null,
): ComboAoDaiQuantityValidation {
  const qty = rawQty === '' || rawQty === null || rawQty === undefined ? 1 : Number(rawQty);

  if (!Number.isInteger(qty) || qty < 1) {
    return {
      error: 'Số áo thuê phải là số nguyên dương (tối thiểu 1 bộ).',
      warning: null,
    };
  }

  if (stockSummary && stockSummary.total > 0 && qty > stockSummary.total) {
    return {
      error: `Số áo (${qty}) vượt quá tổng hiện vật trong kho (${stockSummary.total} bộ).`,
      warning: null,
    };
  }

  if (stockSummary === null || stockSummary.total === 0) {
    return {
      error: null,
      warning: 'Chưa có hiện vật hoạt động trong kho — vẫn có thể lưu, vui lòng bổ sung kho trước khi mở bán.',
    };
  }

  if (stockSummary.available === 0) {
    return {
      error: null,
      warning: `Hiện 0/${stockSummary.total} bộ sẵn sàng (đang cho thuê/bảo trì) — khách vẫn đặt được cho ngày áo hoàn trả.`,
    };
  }

  return { error: null, warning: null };
}

export function formatComboStockBadge(stockSummary: ProductStockSummary | null): {
  label: string;
  isWarning: boolean;
} {
  if (!stockSummary || stockSummary.total === 0) {
    return { label: 'Chưa có hiện vật', isWarning: true };
  }
  if (stockSummary.available === 0) {
    return { label: `Kho: ${stockSummary.total} bộ (0 sẵn sàng)`, isWarning: true };
  }
  return {
    label: `Kho: ${stockSummary.total} bộ (${stockSummary.available} sẵn sàng)`,
    isWarning: false,
  };
}
