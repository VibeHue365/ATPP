import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listFiltered: vi.fn(),
  getSummary: vi.fn(),
  listForInventory: vi.fn(),
}));

vi.mock('../src/features/provider-dashboard/api/providerDashboardApi', () => ({
  inventoryApi: { listFiltered: mocks.listFiltered, getSummary: mocks.getSummary },
  productsApi: { listForInventory: mocks.listForInventory },
}));

import { createInventoryActions } from '../src/features/provider-dashboard/inventory/createInventoryActions';

const makeItems = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => ({ _id: `item-${from + i}`, sku: `SKU-${from + i}` }));

function setup() {
  const deps: any = {
    setIsLoadingInventory: vi.fn(),
    setInventoryItems: vi.fn(),
    setInvTotal: vi.fn(),
    setInventorySummary: vi.fn(),
    setMyProductsList: vi.fn(),
    toast: { error: vi.fn(), success: vi.fn() },
  };
  return { deps, actions: createInventoryActions(deps) };
}

describe('inventory "Sản phẩm chi tiết" loads every item', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSummary.mockResolvedValue([]);
    mocks.listForInventory.mockResolvedValue({ items: [] });
  });

  it('reads page after page of 100 (the API cap) until all 265 items are loaded', async () => {
    mocks.listFiltered.mockImplementation(async (_s: string, _st: string, _c: string, _sort: string, page: number) => {
      const start = (page - 1) * 100;
      return { items: makeItems(start, Math.max(0, Math.min(100, 265 - start))), total: 265 };
    });
    const { deps, actions } = setup();

    await actions.fetchInventoryData({ silent: true });

    expect(mocks.listFiltered).toHaveBeenCalledTimes(3);
    for (const call of mocks.listFiltered.mock.calls) {
      expect(call[3]).toBe('sku_asc');
      expect(call[5]).toBe(100);
    }
    expect(deps.setInventoryItems.mock.calls[0][0]).toHaveLength(265);
    expect(deps.setInvTotal).toHaveBeenCalledWith(265);
  });

  it('makes a single call when the shop has fewer than 100 items', async () => {
    mocks.listFiltered.mockResolvedValue({ items: makeItems(0, 39), total: 39 });
    const { deps, actions } = setup();

    await actions.fetchInventoryData({ silent: true, itemsOnly: true });

    expect(mocks.listFiltered).toHaveBeenCalledTimes(1);
    expect(deps.setInventoryItems.mock.calls[0][0]).toHaveLength(39);
  });

  it('does not count an item twice if it shows up on two pages', async () => {
    mocks.listFiltered
      .mockResolvedValueOnce({ items: makeItems(0, 100), total: 150 })
      .mockResolvedValueOnce({ items: makeItems(99, 51), total: 150 });
    const { deps, actions } = setup();

    await actions.fetchInventoryData({ silent: true, itemsOnly: true });

    expect(deps.setInventoryItems.mock.calls[0][0]).toHaveLength(150);
  });
});
