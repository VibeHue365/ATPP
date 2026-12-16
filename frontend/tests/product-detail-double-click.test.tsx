// @vitest-environment jsdom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMatchingProductCartQuantity } from '../src/pages/rentals/product-detail/utils/cartSelection';
import { ProductVariantsBooking } from '../src/pages/rentals/product-detail/components/ProductVariantsBooking';
import { ProductMobileStickyBar } from '../src/pages/rentals/product-detail/components/ProductMobileStickyBar';
import type { CartItem } from '../src/context/CartContext';

afterEach(() => {
  cleanup();
});

const baseCartItem = (overrides: Partial<CartItem> = {}): CartItem => ({
  id: 'cart-1',
  itemType: 'PRODUCT',
  productId: 'prod-1',
  rentalType: 'DAILY',
  startDate: '2026-12-17',
  endDate: '2026-12-19',
  size: 'M',
  color: 'GOLD',
  quantity: 2,
  ...overrides,
});

describe('BUG-DBL-07 getMatchingProductCartQuantity', () => {
  it('sums quantities for matching product/variant/date-slot items and ignores others', () => {
    const cart: CartItem[] = [
      baseCartItem({ id: '1', quantity: 2 }),
      baseCartItem({ id: '2', rentalFrom: '2026-12-17', rentalTo: '2026-12-19', startDate: undefined, endDate: undefined, quantity: 3 }),
      baseCartItem({ id: '3', size: 'L', quantity: 4 }),
      baseCartItem({ id: '4', color: 'RED', quantity: 5 }),
      baseCartItem({ id: '5', startDate: '2026-12-20', endDate: '2026-12-21', quantity: 6 }),
      baseCartItem({ id: '6', productId: 'prod-2', quantity: 7 }),
      { id: '7', itemType: 'PHOTOGRAPHY_PACKAGE', photographyPackageId: 'prod-1', quantity: 8 },
    ];

    expect(
      getMatchingProductCartQuantity(cart, {
        productId: 'prod-1',
        rentalType: 'DAILY',
        startDate: '2026-12-17',
        endDate: '2026-12-19',
        size: 'M',
        color: 'GOLD',
      }),
    ).toBe(5);
  });

  it('distinguishes hourly slots properly', () => {
    const cart: CartItem[] = [
      baseCartItem({
        id: 'h1',
        rentalType: 'HOURLY',
        startDate: '2026-12-17',
        endDate: '2026-12-17',
        startTime: '08:00',
        endTime: '10:00',
        quantity: 2,
      }),
      baseCartItem({
        id: 'h2',
        rentalType: 'HOURLY',
        startDate: '2026-12-17',
        endDate: '2026-12-17',
        startTime: '10:00',
        endTime: '12:00',
        quantity: 4,
      }),
    ];

    expect(
      getMatchingProductCartQuantity(cart, {
        productId: 'prod-1',
        rentalType: 'HOURLY',
        startDate: '2026-12-17',
        endDate: '2026-12-17',
        startTime: '08:00',
        endTime: '10:00',
        size: 'M',
        color: 'GOLD',
      }),
    ).toBe(2);
  });
});

describe('BUG-DBL-07 pendingAction disables Desktop and Mobile buttons', () => {
  it('disables both desktop buttons and shows checking text when pendingAction="add"', () => {
    render(
      <ProductVariantsBooking
        product={{
          _id: 'prod-1',
          name: 'Mây Trắng',
          basePrice: 200000,
          depositAmount: 140000,
          sizes: ['M'],
          colors: ['GOLD'],
          images: [],
        } as any}
        selectedColor="GOLD"
        onSelectColor={vi.fn()}
        selectedSize="M"
        onSelectSize={vi.fn()}
        rentalMode="DAILY"
        onChangeRentalMode={vi.fn()}
        calendarDate={new Date('2026-12-17')}
        onChangeCalendarDate={vi.fn()}
        calendarDays={[]}
        onSelectCalendarDay={vi.fn()}
        startDate="2026-12-17"
        endDate="2026-12-19"
        singleDate="2026-12-17"
        startTime="08:00"
        endTime="10:00"
        availableTimeSlots={[]}
        providerScheduleInfo={null}
        onSelectSlot={vi.fn()}
        bookedSlotsOnSelectedDate={[]}
        isTimeSlotOverlap={vi.fn(() => false)}
        startSlotIndex={-1}
        endSlotIndex={-1}
        isCurrentTimeSlotBusy={false}
        availability={{ state: 'available', availableQuantity: 6 }}
        bookingQty={1}
        onChangeBookingQty={vi.fn()}
        onAddToCart={vi.fn()}
        onRentNow={vi.fn()}
        pendingAction="add"
      />,
    );

    const addBtn = screen.getByRole('button', { name: 'ĐANG KIỂM TRA LỊCH...' }) as HTMLButtonElement;
    const rentBtn = screen.getByRole('button', { name: /THUÊ NGAY/ }) as HTMLButtonElement;
    expect(addBtn.disabled).toBe(true);
    expect(rentBtn.disabled).toBe(true);
  });

  it('disables both mobile sticky bar buttons when pendingAction="rent"', () => {
    render(
      <ProductMobileStickyBar
        computedPrice={200000}
        depositAmount={140000}
        rentalMode="DAILY"
        onAddToCart={vi.fn()}
        onRentNow={vi.fn()}
        pendingAction="rent"
      />,
    );

    const addBtn = screen.getByRole('button', { name: 'Thêm vào giỏ hàng' }) as HTMLButtonElement;
    const rentBtn = screen.getByRole('button', { name: /Đang xử lý/ }) as HTMLButtonElement;
    expect(addBtn.disabled).toBe(true);
    expect(rentBtn.disabled).toBe(true);
  });
});
