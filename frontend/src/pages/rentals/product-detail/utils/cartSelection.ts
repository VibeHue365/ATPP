import type { CartItem } from '../../../../context/CartContext';
import type { RentalMode } from '../types';

export interface ProductCartMatchKey {
  productId: string;
  rentalType: RentalMode;
  startDate: string;
  endDate: string;
  startTime?: string;
  endTime?: string;
  size: string;
  color: string;
}

/**
 * Counts how many units of the exact same product/variant/date-slot combination
 * are already in the cart (aligned with CartContext.addToCart merge criteria).
 */
export function getMatchingProductCartQuantity(
  cart: readonly CartItem[],
  target: ProductCartMatchKey,
): number {
  if (!target.productId) return 0;

  return cart.reduce((sum, item) => {
    if (item.itemType !== 'PRODUCT') return sum;
    const itemStart = item.rentalFrom || item.startDate;
    const itemEnd = item.rentalTo || item.endDate;
    const isMatch =
      item.productId === target.productId &&
      item.rentalType === target.rentalType &&
      itemStart === target.startDate &&
      itemEnd === target.endDate &&
      item.startTime === target.startTime &&
      item.endTime === target.endTime &&
      item.size === target.size &&
      item.color === target.color;
    return isMatch ? sum + Math.max(0, Number(item.quantity) || 0) : sum;
  }, 0);
}
