// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatComboStockBadge,
  getProductStockSummary,
  validateComboAoDaiQuantity,
} from '../src/features/provider-dashboard/combos/comboStock';
import { ComboModal } from '../src/features/provider-dashboard/combos/components/ComboModal';
import { createPromotionActions } from '../src/features/provider-dashboard/promotions/createPromotionActions';

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => ({
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
});

const PRODUCT_ID = '64b0f0000000000000001001';
const OTHER_PRODUCT_ID = '64b0f0000000000000001999';

function renderComboModal({
  inventorySummary,
  cAoDaiQuantity = 1,
  cProductId = PRODUCT_ID,
  setCAoDaiQuantity = vi.fn(),
}: {
  inventorySummary?: any[];
  cAoDaiQuantity?: number | '';
  cProductId?: string;
  setCAoDaiQuantity?: (val: number | '') => void;
}) {
  return render(
    <ComboModal
      isOpen
      onClose={vi.fn()}
      editingComboId={null}
      cName="Combo Test"
      setCName={vi.fn()}
      cDesc=""
      setCDesc={vi.fn()}
      cProductId={cProductId}
      setCProductId={vi.fn()}
      cPackageId="pkg-1"
      setCPackageId={vi.fn()}
      cDiscount={10}
      setCDiscount={vi.fn()}
      cPrice=""
      setCPrice={vi.fn()}
      cValidFrom="2026-12-20"
      setCValidFrom={vi.fn()}
      cValidTo="2026-12-30"
      setCValidTo={vi.fn()}
      cMaxUsage={10}
      setCMaxUsage={vi.fn()}
      cShootPeopleCount={1}
      setCShootPeopleCount={vi.fn()}
      cAoDaiQuantity={cAoDaiQuantity}
      setCAoDaiQuantity={setCAoDaiQuantity}
      myProductsList={[
        { _id: PRODUCT_ID, name: 'Mây Trắng Ngàn Năm', basePrice: 200000, images: [] },
      ]}
      photoPackages={[{ _id: 'pkg-1', name: 'Dáng Ngọc', price: 300000, maxPeople: 2, images: [] }]}
      combos={[]}
      inventorySummary={inventorySummary}
      onSubmit={vi.fn(async (e: React.FormEvent) => {
        e.preventDefault();
      })}
      isAoDaiModalOpen={false}
      setIsAoDaiModalOpen={vi.fn()}
      aoDaiSearch=""
      setAoDaiSearch={vi.fn()}
      isPackageModalOpen={false}
      setIsPackageModalOpen={vi.fn()}
      packageSearch=""
      setPackageSearch={vi.fn()}
    />,
  );
}

describe('BUG-HID-07 comboStock helper', () => {
  it('sums available and total across all variants and ignores other products', () => {
    const summary = [
      { productId: PRODUCT_ID, size: 'M', color: 'GOLD', total: 2, available: 1 },
      { productId: { _id: PRODUCT_ID }, size: 'L', color: 'RED', total: 3, available: 2 },
      { productId: OTHER_PRODUCT_ID, size: 'S', color: 'WHITE', total: 9, available: 9 },
    ];

    expect(getProductStockSummary(summary, PRODUCT_ID)).toEqual({
      available: 3,
      total: 5,
    });
  });

  it('distinguishes missing rows (null), retired empty (0/0), and all-busy stock (0/2)', () => {
    expect(getProductStockSummary([], PRODUCT_ID)).toBeNull();
    expect(getProductStockSummary(undefined, PRODUCT_ID)).toBeNull();
    expect(getProductStockSummary([{ productId: PRODUCT_ID, total: 0, available: 0 }], PRODUCT_ID)).toEqual({
      available: 0,
      total: 0,
    });
    expect(getProductStockSummary([{ productId: PRODUCT_ID, total: 2, available: 0 }], PRODUCT_ID)).toEqual({
      available: 0,
      total: 2,
    });
  });

  it('applies balanced warning vs blocking rules for aoDaiQuantity', () => {
    expect(validateComboAoDaiQuantity(0, { available: 2, total: 2 }).error).toContain('số nguyên dương');
    expect(validateComboAoDaiQuantity(-1, { available: 2, total: 2 }).error).toContain('số nguyên dương');
    expect(validateComboAoDaiQuantity(1.5, { available: 2, total: 2 }).error).toContain('số nguyên dương');
    expect(validateComboAoDaiQuantity(3, { available: 2, total: 2 }).error).toContain('vượt quá tổng hiện vật');

    expect(validateComboAoDaiQuantity(2, { available: 0, total: 2 })).toEqual({
      error: null,
      warning: expect.stringContaining('0/2'),
    });
    expect(validateComboAoDaiQuantity(1, null)).toEqual({
      error: null,
      warning: expect.stringContaining('Chưa có hiện vật'),
    });
    expect(validateComboAoDaiQuantity(2, { available: 1, total: 2 })).toEqual({
      error: null,
      warning: null,
    });
  });

  it('formats stock badges cleanly', () => {
    expect(formatComboStockBadge(null)).toEqual({ label: 'Chưa có hiện vật', isWarning: true });
    expect(formatComboStockBadge({ available: 0, total: 2 })).toEqual({
      label: 'Kho: 2 bộ (0 sẵn sàng)',
      isWarning: true,
    });
    expect(formatComboStockBadge({ available: 3, total: 5 })).toEqual({
      label: 'Kho: 5 bộ (3 sẵn sàng)',
      isWarning: false,
    });
  });
});

describe('BUG-HID-07 ComboModal UI', () => {
  it('shows aggregated total & available stock and blocks qty > total with red error', () => {
    renderComboModal({
      inventorySummary: [
        { productId: PRODUCT_ID, size: 'M', total: 1, available: 1 },
        { productId: PRODUCT_ID, size: 'L', total: 1, available: 0 },
      ],
      cAoDaiQuantity: 99,
    });

    expect(screen.getByText('Kho: 2 bộ (1 sẵn sàng)')).toBeTruthy();
    const input = screen.getByPlaceholderText('Số áo') as HTMLInputElement;
    expect(input.max).toBe('2');
    expect(input.step).toBe('1');
    expect(screen.getByText('Số áo (99) vượt quá tổng hiện vật trong kho (2 bộ).')).toBeTruthy();
  });

  it('shows non-blocking amber warning when all items are currently busy (0/2)', () => {
    renderComboModal({
      inventorySummary: [{ productId: PRODUCT_ID, size: 'M', total: 2, available: 0 }],
      cAoDaiQuantity: 2,
    });

    expect(screen.getByText('Kho: 2 bộ (0 sẵn sàng)')).toBeTruthy();
    expect(screen.getByText(/Hiện 0\/2 bộ sẵn sàng/)).toBeTruthy();
  });

  it('shows non-blocking warning when product has no inventory rows yet', () => {
    renderComboModal({
      inventorySummary: [],
      cAoDaiQuantity: 1,
    });

    expect(screen.getByText('Chưa có hiện vật')).toBeTruthy();
    expect(screen.getByText(/Chưa có hiện vật hoạt động trong kho/)).toBeTruthy();
  });

  it('clamps aoDaiQuantity to total stock when choosing a product in the picker', () => {
    const setCAoDaiQuantity = vi.fn();
    render(
      <ComboModal
        isOpen
        onClose={vi.fn()}
        editingComboId={null}
        cName="Combo"
        setCName={vi.fn()}
        cDesc=""
        setCDesc={vi.fn()}
        cProductId=""
        setCProductId={vi.fn()}
        cPackageId="pkg-1"
        setCPackageId={vi.fn()}
        cDiscount={10}
        setCDiscount={vi.fn()}
        cPrice=""
        setCPrice={vi.fn()}
        cValidFrom="2026-12-20"
        setCValidFrom={vi.fn()}
        cValidTo="2026-12-30"
        setCValidTo={vi.fn()}
        cMaxUsage={10}
        setCMaxUsage={vi.fn()}
        cShootPeopleCount={1}
        setCShootPeopleCount={vi.fn()}
        cAoDaiQuantity={5}
        setCAoDaiQuantity={setCAoDaiQuantity}
        myProductsList={[
          { _id: PRODUCT_ID, name: 'Mây Trắng Ngàn Năm', basePrice: 200000, images: [] },
        ]}
        photoPackages={[]}
        combos={[]}
        inventorySummary={[
          { productId: PRODUCT_ID, size: 'M', total: 2, available: 1 },
        ]}
        onSubmit={vi.fn(async (e: React.FormEvent) => {
          e.preventDefault();
        })}
        isAoDaiModalOpen
        setIsAoDaiModalOpen={vi.fn()}
        aoDaiSearch=""
        setAoDaiSearch={vi.fn()}
        isPackageModalOpen={false}
        setIsPackageModalOpen={vi.fn()}
        packageSearch=""
        setPackageSearch={vi.fn()}
      />,
    );

    expect(screen.getByText(/Kho: 2 bộ \(1 sẵn sàng\)/)).toBeTruthy();
    fireEvent.click(screen.getByText('Mây Trắng Ngàn Năm'));
    expect(setCAoDaiQuantity).toHaveBeenCalledWith(2);
  });
});

describe('BUG-HID-07 createPromotionActions submit validation', () => {
  it('blocks aoDaiQuantity > total and invalid values (0) before hitting API', async () => {
    const toast = { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() };
    const makeActions = (cAoDaiQuantity: number | '', inventorySummary: any[]) =>
      createPromotionActions({
        vCode: '', vName: '', vDesc: '', vType: 'PERCENTAGE', vValue: '', vMaxDiscount: '',
        vMinOrder: '', vUsageLimit: '', vUsageLimitPerUser: 1, vAudience: 'ALL',
        vStartDate: '', vEndDate: '', editingVoucherId: null,
        setEditingVoucherId: vi.fn(), setVCode: vi.fn(), setVName: vi.fn(), setVDesc: vi.fn(),
        setVType: vi.fn(), setVValue: vi.fn(), setVMaxDiscount: vi.fn(), setVMinOrder: vi.fn(),
        setVUsageLimit: vi.fn(), setVUsageLimitPerUser: vi.fn(), setVAudience: vi.fn(),
        setVStartDate: vi.fn(), setVEndDate: vi.fn(), setIsVoucherModalOpen: vi.fn(),
        cProductId: PRODUCT_ID, cPackageId: 'pkg-1',
        photoPackages: [{ _id: 'pkg-1', maxPeople: 2 }],
        cShootPeopleCount: 1, cAoDaiQuantity, cName: 'Combo Test', cDiscount: 10,
        cValidFrom: '2026-12-20', cValidTo: '2026-12-30', cMaxUsage: 10, cDesc: '', cPrice: '',
        editingComboId: null, setEditingComboId: vi.fn(), setCName: vi.fn(), setCDesc: vi.fn(),
        setCProductId: vi.fn(), setCPackageId: vi.fn(), setCDiscount: vi.fn(), setCPrice: vi.fn(),
        setCMaxUsage: vi.fn(), setCAoDaiQuantity: vi.fn(), setCShootPeopleCount: vi.fn(),
        setCValidFrom: vi.fn(), setCValidTo: vi.fn(),
        inventorySummary,
        toast: toast as any,
        fetchProviderData: vi.fn(async () => {}),
      } as any);

    const fakeEvent = { preventDefault: vi.fn() } as unknown as React.FormEvent;

    const okOver = await makeActions(99, [{ productId: PRODUCT_ID, total: 2, available: 1 }])
      .handleCreateOrUpdateCombo(fakeEvent);
    expect(okOver).toBe(false);
    expect(toast.error).toHaveBeenLastCalledWith('Số áo (99) vượt quá tổng hiện vật trong kho (2 bộ).');

    const okZero = await makeActions(0, [{ productId: PRODUCT_ID, total: 2, available: 1 }])
      .handleCreateOrUpdateCombo(fakeEvent);
    expect(okZero).toBe(false);
    expect(toast.error).toHaveBeenLastCalledWith('Số áo thuê phải là số nguyên dương (tối thiểu 1 bộ).');
  });
});
