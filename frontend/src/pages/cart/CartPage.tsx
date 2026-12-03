import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../../features/auth/hooks/useAuth';
import { ROUTES } from '../../config/routes';
import { checkProductAvailability } from '../../features/rentals/services/productAvailabilityService';
import { useCart } from '../../context/CartContext';
import type { CartItem } from '../../context/CartContext';
import { httpClient } from '../../services/httpClient';
import { useToast } from '../../components/feedback/Toast';
import { ConfirmModal } from '../../utils/confirmModal';
import Swal from 'sweetalert2';

import { productSlots, isTimeSlotOverlap } from '../rentals/product-detail/utils/timeSlotUtils';
import { normalizeCol } from '../rentals/product-detail/utils/colorUtils';
import type { EnrichedCartItem, ComboGroupEntry, CartCalendarDay, CartItemGroup } from './types';
import {
  isMongoObjectId,
  getProductValidationIssues,
  enrichCartItems,
  calculateCartTotals,
} from './utils/cartCalculations';
import { CartEmptyState } from './components/CartEmptyState';
import { CartComboCard } from './components/CartComboCard';
import { CartItemCard } from './components/CartItemCard';
import { CartEditItemInline } from './components/CartEditItemInline';
import { CartOrderSummary } from './components/CartOrderSummary';
import { CartMobileStickyBar } from './components/CartMobileStickyBar';
import {
  VoucherPickerModal,
  type ApplicableVoucherItem,
  type IneligibleVoucherItem,
} from './components/VoucherPickerModal';
import { CONTRACTS_V2_ENABLED } from '../../config/features';
import { contractService } from '../../services/contractService';
import { translateError } from '../../utils/errorTranslator';
import { CheckoutContractsReviewModal } from '../../components/contracts/CheckoutContractsReviewModal';
import './CartPage.css';

export const CartPage: React.FC = () => {
  const {
    cart,
    removeFromCart,
    updateCartItemDate,
    updateCartItemTimeSlot,
    updateCartItemQuantity,
    updateCartItemSize,
    updateCartItemColor,
    updateCartItemDates,
  } = useCart();
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [itemStocks, setItemStocks] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(false);
  const [realProductList, setRealProductList] = useState<any[]>([]);
  const [editingItemId, setEditingItemId] = useState<string | null>(null);

  // Voucher states
  const [selectedVoucher, setSelectedVoucher] = useState<ApplicableVoucherItem | null>(null);
  const [applicableVouchers, setApplicableVouchers] = useState<ApplicableVoucherItem[]>([]);
  const [ineligibleVouchers, setIneligibleVouchers] = useState<IneligibleVoucherItem[]>([]);
  const [isVoucherModalOpen, setIsVoucherModalOpen] = useState(false);

  // Contract states
  const [pendingContractBookingId, setPendingContractBookingId] = useState<string | null>(null);
  const [pendingCheckoutBookings, setPendingCheckoutBookings] = useState<
    Array<{ bookingId: string; bookingCode?: string; paymentPurpose: string }>
  >([]);
  const [pendingPaymentPurpose, setPendingPaymentPurpose] = useState<string>('FULL_PAYMENT');
  const [isContractModalOpen, setIsContractModalOpen] = useState(false);

  // Calendar and busy date/slot states for editing item
  const [calendarDate, setCalendarDate] = useState<Date>(new Date());
  const [busyDates, setBusyDates] = useState<string[]>([]);
  const [busySlots, setBusySlots] = useState<{ date: string; timeSlot: string }[]>([]);
  const [variantBookedSlots, setVariantBookedSlots] = useState<
    Record<string, Array<{ date: string; timeSlot: string; purpose?: 'RENTAL' | 'TURNAROUND' }>>
  >({});

  const editingItem = cart.find((i) => i.id === editingItemId);
  const editingItemType = editingItem?.rentalType || 'DAILY';

  const cartProductSignature = useMemo(() => {
    return cart
      .filter((item) => item.itemType === 'PRODUCT' && item.productId)
      .map((item) => {
        const isHourly = item.rentalType === 'HOURLY';
        const rentalFrom = item.rentalFrom || item.startDate || '';
        const rentalTo = item.rentalTo || item.endDate || rentalFrom;
        const slot = isHourly ? (item.shootTimeSlot || (item.startTime && item.endTime ? `${item.startTime}-${item.endTime}` : '')) : '';
        return `${item.id}:${item.productId}:${item.size || ''}:${item.color || ''}:${rentalFrom}:${rentalTo}:${item.quantity || 1}:${item.rentalType || 'DAILY'}:${slot}`;
      })
      .join('|');
  }, [cart]);

  // Batch fetch stocks
  useEffect(() => {
    let active = true;
    const productItems = cart.filter((item) => item.itemType === 'PRODUCT' && item.productId);
    if (!productItems.length) return;

    const timer = setTimeout(async () => {
      try {
        // Use the same date/slot-aware availability check as checkout. The old
        // stock endpoint only counted AVAILABLE inventory and ignored the
        // selected rental period, causing the cart to show stock that checkout
        // correctly rejected.
        const response = await Promise.all(productItems.map(async (item) => {
          const isHourly = item.rentalType === 'HOURLY';
          const rentalFrom = item.rentalFrom || item.startDate || new Date(Date.now() + 24 * 3600 * 1000).toISOString().split('T')[0];
          const rentalTo = item.rentalTo || item.endDate || rentalFrom;
          const params = new URLSearchParams({
            size: item.size || '',
            color: item.color || '',
            rentalFrom,
            rentalTo,
            quantity: String(item.quantity || 1),
            rentalType: isHourly ? 'HOURLY' : 'DAILY',
          });
          if (isHourly) {
            const slot = item.shootTimeSlot || (item.startTime && item.endTime ? `${item.startTime}-${item.endTime}` : '');
            const [startTime, endTime] = slot.split('-').map((value) => value.trim());
            if (startTime) params.set('startTime', startTime);
            if (endTime) params.set('endTime', endTime);
          }
          const availability = await httpClient.get<any>(`/products/${item.productId}/availability?${params.toString()}`);
          return { key: item.id, stock: Number(availability?.availableQuantity) || 0 };
        }));
        if (!active) return;
        const stockByItemId = new Map(response.map((item) => [item.key, item.stock]));
        const stockMap = Object.fromEntries(
          productItems.map((item) => [item.id, stockByItemId.get(item.id) ?? 0]),
        );
        setItemStocks((prev) => ({ ...prev, ...stockMap }));
      } catch (error) {
        console.error('Error fetching stock batch:', error);
        if (active) {
          setItemStocks((prev) => ({
            ...prev,
            ...Object.fromEntries(productItems.map((item) => [item.id, 999])),
          }));
        }
      }
    }, 250);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cartProductSignature]);

  // Adjust item quantity if exceeds stock
  useEffect(() => {
    cart.forEach((item) => {
      if (item.itemType === 'PRODUCT' && item.productId) {
        const maxStock = itemStocks[item.id];
        if (maxStock !== undefined && maxStock > 0 && item.quantity > maxStock) {
          updateCartItemQuantity(item.id, maxStock);
        }
      }
    });
  }, [itemStocks, cart, updateCartItemQuantity]);

  // Fetch busy dates/slots when editing an item
  useEffect(() => {
    if (!editingItemId) {
      setBusyDates([]);
      setBusySlots([]);
      setVariantBookedSlots({});
      return;
    }
    const item = cart.find((i) => i.id === editingItemId);
    if (!item || item.itemType !== 'PRODUCT') return;

    const pId = item.productId || item.id;
    if (!pId) return;

    httpClient
      .get<any>(`/api/bookings/busy-dates/product/${pId}`)
      .then((res) => {
        setBusyDates(res.bookedDates || []);
        setBusySlots(res.bookedSlots || []);
        setVariantBookedSlots(res.variantBookedSlots || {});
      })
      .catch((err) => {
        console.error('Error fetching busy dates/slots:', err);
      });
  }, [editingItemId, cart]);

  // Fetch product list for enrichment
  useEffect(() => {
    const fetchRealData = async () => {
      try {
        const prods = await httpClient.get<any[]>('/products');
        setRealProductList(prods);
      } catch (e) {
        console.error('Failed to fetch real products for mapping', e);
      }
    };
    fetchRealData();
  }, []);

  // Sync selected items with cart changes
  useEffect(() => {
    if (cart.length > 0 && selectedItemIds.length === 0) {
      setSelectedItemIds(cart.map((item) => item.id));
    }
  }, [cart]);

  // Enrich cart items
  const enrichedCart = useMemo(
    () => enrichCartItems(cart, realProductList),
    [cart, realProductList],
  );

  // Hourly and effective busy dates for editing in cart
  const hourlyBookedDates = useMemo(() => {
    if (!editingItem) return new Set<string>();
    const dates = new Set<string>();
    const variantKey = editingItem.size && editingItem.color
      ? `${editingItem.size.trim().toUpperCase()}_${normalizeCol(editingItem.color)}`
      : null;

    const hasVariantSlots = variantBookedSlots && Object.keys(variantBookedSlots).length > 0;

    if (variantKey) {
      if (hasVariantSlots) {
        if (variantBookedSlots[variantKey]) {
          variantBookedSlots[variantKey].forEach((s) => {
            if (s.date) dates.add(s.date);
          });
        }
      } else {
        busySlots.forEach((s) => {
          if (s.date) dates.add(s.date);
        });
      }
    } else {
      if (hasVariantSlots) {
        Object.values(variantBookedSlots).forEach((slots) => {
          slots.forEach((s) => {
            if (s.date) dates.add(s.date);
          });
        });
      }
      busySlots.forEach((s) => {
        if (s.date) dates.add(s.date);
      });
    }

    return dates;
  }, [editingItem, variantBookedSlots, busySlots]);

  const effectiveBusyDates = useMemo(() => {
    if (editingItemType === 'DAILY') {
      const combined = new Set([...busyDates, ...hourlyBookedDates]);
      return Array.from(combined);
    }
    return busyDates;
  }, [editingItemType, busyDates, hourlyBookedDates]);

  // Calendar days calculation for inline editing
  const calendarDays = useMemo<CartCalendarDay[]>(() => {
    if (!editingItem) return [];
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const year = calendarDate.getFullYear();
    const month = calendarDate.getMonth();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    let firstDayOfWeek = new Date(year, month, 1).getDay();
    firstDayOfWeek = firstDayOfWeek === 0 ? 6 : firstDayOfWeek - 1;
    const days: CartCalendarDay[] = [];
    for (let i = 0; i < firstDayOfWeek; i++) {
      days.push({ day: 0, dateStr: '', isWeekend: false, isAvailable: false, isEmpty: true });
    }
    for (let i = 1; i <= daysInMonth; i++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      const dayOfWeek = new Date(dateStr).getDay();

      let isAvailable = !effectiveBusyDates.includes(dateStr) && dateStr >= todayStr;
      if (editingItemType === 'HOURLY' && dateStr === todayStr) {
        const currentHour = today.getHours();
        const currentMinute = today.getMinutes();
        const hasTimeSlotsLeft = productSlots.some((block) => {
          const [h, m] = block.start.split(':').map(Number);
          return h > currentHour || (h === currentHour && m > currentMinute);
        });
        isAvailable = isAvailable && hasTimeSlotsLeft;
      }

      days.push({
        day: i,
        dateStr,
        isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
        isAvailable,
        isEmpty: false,
      });
    }
    return days;
  }, [calendarDate, effectiveBusyDates, editingItemType, editingItem]);

  const handleCalendarDayClick = (dateStr: string) => {
    if (!editingItem) return;
    if (editingItemType === 'HOURLY') {
      updateCartItemDates(editingItem.id, dateStr, dateStr);
    } else {
      if (effectiveBusyDates.includes(dateStr)) {
        toast.error('Ngày này đã bị đặt lịch!');
        return;
      }
      const currentFrom = editingItem.rentalFrom || editingItem.startDate || '';
      const currentTo = editingItem.rentalTo || editingItem.endDate || '';

      if (!currentFrom || (currentFrom && currentTo)) {
        updateCartItemDates(editingItem.id, dateStr, '');
      } else {
        if (dateStr < currentFrom) {
          updateCartItemDates(editingItem.id, dateStr, '');
        } else {
          const [startYear, startMonth, startDay] = currentFrom.split('-').map(Number);
          const [endYear, endMonth, endDay] = dateStr.split('-').map(Number);
          const cursor = new Date(startYear, startMonth - 1, startDay);
          const end = new Date(endYear, endMonth - 1, endDay);
          let blockedDate = '';
          while (cursor <= end) {
            const current = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}-${String(cursor.getDate()).padStart(2, '0')}`;
            if (effectiveBusyDates.includes(current)) {
              blockedDate = current;
              break;
            }
            cursor.setDate(cursor.getDate() + 1);
          }
          if (blockedDate) {
            toast.error(`Khoảng thời gian chọn có ngày đã bị đặt (${blockedDate}).`);
            return;
          }
          updateCartItemDates(editingItem.id, currentFrom, dateStr);
        }
      }
    }
  };

  const bookedSlotsOnSelectedDate = useMemo(() => {
    const singleDate = editingItem?.rentalFrom || editingItem?.startDate || '';
    if (!singleDate) return [];
    const variantKey = editingItem?.size && editingItem?.color
      ? `${editingItem.size.trim().toUpperCase()}_${normalizeCol(editingItem.color)}`
      : null;

    const hasVariantSlots = variantBookedSlots && Object.keys(variantBookedSlots).length > 0;
    let relevantSlots: Array<{ date: string; timeSlot: string }> = [];

    if (variantKey) {
      if (hasVariantSlots) {
        relevantSlots = variantBookedSlots[variantKey] || [];
      } else {
        relevantSlots = busySlots;
      }
    } else {
      relevantSlots = busySlots;
    }

    const filtered = relevantSlots
      .filter((s) => s.date === singleDate)
      .map((s) => s.timeSlot);

    return Array.from(new Set(filtered));
  }, [editingItem, busySlots, variantBookedSlots]);

  const startSlotIndex = useMemo(() => {
    const startTime = editingItem?.startTime || '07:00';
    return productSlots.findIndex((s) => s.start === startTime);
  }, [editingItem]);

  const endSlotIndex = useMemo(() => {
    const endTime = editingItem?.endTime || '09:00';
    return productSlots.findIndex((s) => s.end === endTime);
  }, [editingItem]);

  const handleSlotClick = (i: number) => {
    if (!editingItem) return;
    const block = productSlots[i];
    const singleDate = editingItem.rentalFrom || editingItem.startDate || '';

    const isBusy = bookedSlotsOnSelectedDate.some((bookedSlot) =>
      isTimeSlotOverlap(`${block.start}-${block.end}`, bookedSlot),
    );
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const isPast =
      singleDate === todayStr &&
      (() => {
        const [sh, sm] = block.start.split(':').map(Number);
        return sh < today.getHours() || (sh === today.getHours() && sm <= today.getMinutes());
      })();

    if (isBusy || isPast) return;

    const currentStartTime = editingItem.startTime || '07:00';
    const currentStartIdx = productSlots.findIndex((s) => s.start === currentStartTime);

    if (currentStartIdx === -1 || currentStartIdx !== endSlotIndex || i < currentStartIdx) {
      updateCartItemTimeSlot(editingItem.id, `${block.start}-${block.end}`);
    } else {
      let hasBusyOrPastInRange = false;
      for (let idx = currentStartIdx; idx <= i; idx++) {
        const checkBlock = productSlots[idx];
        const checkBusy = bookedSlotsOnSelectedDate.some((bookedSlot) =>
          isTimeSlotOverlap(`${checkBlock.start}-${checkBlock.end}`, bookedSlot),
        );
        const checkPast =
          singleDate === todayStr &&
          (() => {
            const [sh, sm] = checkBlock.start.split(':').map(Number);
            return sh < today.getHours() || (sh === today.getHours() && sm <= today.getMinutes());
          })();
        if (checkBusy || checkPast) {
          hasBusyOrPastInRange = true;
          break;
        }
      }

      if (hasBusyOrPastInRange) {
        toast.error('Khoảng thời gian chọn chứa khung giờ đã bận hoặc đã qua!');
        updateCartItemTimeSlot(editingItem.id, `${block.start}-${block.end}`);
      } else {
        const targetStartTime = productSlots[currentStartIdx].start;
        const targetEndTime = productSlots[i].end;
        updateCartItemTimeSlot(editingItem.id, `${targetStartTime}-${targetEndTime}`);
      }
    }
  };

  // Auto-select first available slot when date changes
  useEffect(() => {
    if (!editingItem || editingItemType !== 'HOURLY') return;
    const singleDate = editingItem.rentalFrom || editingItem.startDate || '';
    if (!singleDate) return;

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

    const currentStartTime = editingItem.startTime || '07:00';
    const currentEndTime = editingItem.endTime || '09:00';
    const isCurrentBusy = bookedSlotsOnSelectedDate.some((bookedSlot) =>
      isTimeSlotOverlap(`${currentStartTime}-${currentEndTime}`, bookedSlot),
    );
    const isCurrentPast =
      singleDate === todayStr &&
      (() => {
        const [sh, sm] = currentStartTime.split(':').map(Number);
        return sh < today.getHours() || (sh === today.getHours() && sm <= today.getMinutes());
      })();

    if (isCurrentBusy || isCurrentPast) {
      const firstAvailableIndex = productSlots.findIndex((block) => {
        const isBusy = bookedSlotsOnSelectedDate.some((bookedSlot) =>
          isTimeSlotOverlap(`${block.start}-${block.end}`, bookedSlot),
        );
        const isPast =
          singleDate === todayStr &&
          (() => {
            const [sh, sm] = block.start.split(':').map(Number);
            return sh < today.getHours() || (sh === today.getHours() && sm <= today.getMinutes());
          })();
        return !isBusy && !isPast;
      });

      if (firstAvailableIndex !== -1) {
        updateCartItemTimeSlot(
          editingItem.id,
          `${productSlots[firstAvailableIndex].start}-${productSlots[firstAvailableIndex].end}`,
        );
      }
    }
  }, [
    editingItemId,
    editingItem?.rentalFrom,
    editingItem?.startDate,
    bookedSlotsOnSelectedDate,
    editingItemType,
  ]);

  // Group enrichedCart items into Combos vs Normal Items
  const { comboGroupEntries, normalCartItems } = useMemo(() => {
    const comboGroupsMap = new Map<string, EnrichedCartItem[]>();
    const normalItems: EnrichedCartItem[] = [];

    enrichedCart.forEach((item) => {
      if (item.comboPromotionId) {
        const list = comboGroupsMap.get(item.comboPromotionId) || [];
        list.push(item);
        comboGroupsMap.set(item.comboPromotionId, list);
      } else {
        normalItems.push(item);
      }
    });

    const entries: ComboGroupEntry[] = Array.from(comboGroupsMap.entries()).map(
      ([comboId, items]) => {
        const origTotal = items.reduce(
          (sum, i) => sum + (i.basePrice || 0) * (i.quantity || 1),
          0,
        );
        const discountPct = items[0]?.comboDiscountPercent || 50;
        const comboPrice = Math.round(origTotal * (1 - discountPct / 100));
        const depositAmt = items
          .filter((i) => i.itemType === 'PRODUCT')
          .reduce((sum, i) => sum + (i.depositAmount || 0) * (i.quantity || 1), 0);

        return {
          comboId,
          items,
          origTotal,
          discountPct,
          comboPrice,
          depositAmt,
        };
      },
    );

    return { comboGroupEntries: entries, normalCartItems: normalItems };
  }, [enrichedCart]);

  const groups: CartItemGroup[] = useMemo(() => {
    return normalCartItems.length > 0
      ? [
          {
            id: 'normal-items',
            title: 'SẢN PHẨM & DỊCH VỤ THUÊ LẺ',
            type: 'OTHERS',
            items: normalCartItems,
          },
        ]
      : [];
  }, [normalCartItems]);

  // Selection handlers
  const isAllSelected =
    enrichedCart.length > 0 && selectedItemIds.length === enrichedCart.length;

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedItemIds([]);
    } else {
      setSelectedItemIds(enrichedCart.map((item) => item.id));
    }
  };

  const toggleSelectItem = (id: string) => {
    setSelectedItemIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleToggleCombo = (entry: ComboGroupEntry, isSelected: boolean) => {
    if (isSelected) {
      setSelectedItemIds((prev) => prev.filter((id) => !entry.items.some((i) => i.id === id)));
    } else {
      setSelectedItemIds((prev) =>
        Array.from(new Set([...prev, ...entry.items.map((i) => i.id)])),
      );
    }
  };

  const handleRemoveCombo = (entry: ComboGroupEntry) => {
    entry.items.forEach((i) => removeFromCart(i.id));
  };

  const handleSyncGroup = (groupItems: CartItem[]) => {
    const product = groupItems.find((item) => item.itemType === 'PRODUCT');
    const photo = groupItems.find((item) => item.itemType === 'PHOTOGRAPHY_PACKAGE');
    if (product && photo) {
      const targetDate = product.rentalFrom || product.startDate;
      if (targetDate) {
        updateCartItemDate(photo.id, targetDate);
      }
      if (product.startTime && product.endTime) {
        updateCartItemTimeSlot(photo.id, `${product.startTime} - ${product.endTime}`);
      }
    }
  };

  const handleSizeChange = async (sz: string) => {
    if (!editingItem) return;
    updateCartItemSize(editingItem.id, sz);
    try {
      const res = await httpClient.get<{ stock: number }>(
        `/bookings/stock/product/${editingItem.productId}?size=${encodeURIComponent(sz)}&color=${encodeURIComponent(editingItem.color || '')}`,
      );
      const newStock = res.stock || 0;
      setItemStocks((prev) => ({ ...prev, [editingItem.id]: newStock }));
      if (editingItem.quantity > newStock && newStock > 0) {
        updateCartItemQuantity(editingItem.id, newStock);
      }
    } catch (e) {
      console.error('Lỗi tải tồn kho:', e);
    }
  };

  const handleColorChange = async (cl: string) => {
    if (!editingItem) return;
    updateCartItemColor(editingItem.id, cl);
    try {
      const res = await httpClient.get<{ stock: number }>(
        `/bookings/stock/product/${editingItem.productId}?size=${encodeURIComponent(editingItem.size || '')}&color=${encodeURIComponent(cl)}`,
      );
      const newStock = res.stock || 0;
      setItemStocks((prev) => ({ ...prev, [editingItem.id]: newStock }));
      if (editingItem.quantity > newStock && newStock > 0) {
        updateCartItemQuantity(editingItem.id, newStock);
      }
    } catch (e) {
      console.error('Lỗi tải tồn kho:', e);
    }
  };

  // Calculations for checkout
  const selectedItems = useMemo(
    () => enrichedCart.filter((item) => selectedItemIds.includes(item.id)),
    [enrichedCart, selectedItemIds],
  );

  const hasUnavailableSelectedItem = selectedItems.some(
    (item) => item.itemType === 'PRODUCT' &&
      itemStocks[item.id] !== undefined &&
      itemStocks[item.id] < (item.quantity || 1),
  );

  const baseTotals = useMemo(
    () => calculateCartTotals(enrichedCart, selectedItemIds),
    [enrichedCart, selectedItemIds],
  );

  const totals = useMemo(() => {
    const voucherDiscount = selectedVoucher ? selectedVoucher.discountAmount : 0;
    const platformSubsidy = selectedVoucher ? selectedVoucher.platformSubsidyAmount : 0;
    const amountDue = Math.max(
      0,
      baseTotals.depositToPayNow - voucherDiscount - platformSubsidy,
    );
    return {
      ...baseTotals,
      voucherDiscountTotal: voucherDiscount,
      platformSubsidyAmount: platformSubsidy,
      amountDueNow: amountDue,
    };
  }, [baseTotals, selectedVoucher]);

  // Fetch applicable vouchers whenever selected items change
  useEffect(() => {
    let isCancelled = false;
    const fetchVouchers = async () => {
      if (selectedItems.length === 0) {
        setApplicableVouchers([]);
        setIneligibleVouchers([]);
        setSelectedVoucher(null);
        return;
      }

      const productItems = selectedItems.filter((item) => item.itemType === 'PRODUCT');
      const photoItems = selectedItems.filter(
        (item) => item.itemType === 'PHOTOGRAPHY_PACKAGE',
      );

      const itemsPayload = selectedItems.map((item, idx) => ({
        id: item.id || `item_${idx}`,
        productId: item.productId,
        photographyPackageId: item.photographyPackageId,
        providerId: (item as any).providerId || '',
        itemType: item.itemType,
        unitPrice: item.basePrice || 0,
        quantity: item.quantity || 1,
        depositAmount: item.depositAmount || 0,
        comboDiscountAmount: (item as any).comboDiscountAmount || 0,
      }));

      const bType =
        photoItems.length > 0 && productItems.length > 0
          ? 'COMBO'
          : photoItems.length > 0
          ? 'PHOTOGRAPHY'
          : 'AODAI_RENTAL';

      try {
        const res: any = await httpClient.post('/promotions/applicable', {
          bookingType: bType,
          items: itemsPayload,
          travelFee: 0,
          serviceFee: 0,
        });

        if (!isCancelled && res) {
          const applicable: ApplicableVoucherItem[] = res.applicable || [];
          const ineligible: IneligibleVoucherItem[] = res.ineligible || [];
          setApplicableVouchers(applicable);
          setIneligibleVouchers(ineligible);

          if (selectedVoucher) {
            const matched = applicable.find(
              (v) => v.promotion.code === selectedVoucher.promotion.code,
            );
            if (matched) {
              setSelectedVoucher(matched);
            } else {
              setSelectedVoucher(null);
            }
          }
        }
      } catch (err) {
        console.error('Lỗi tải danh sách voucher:', err);
      }
    };

    fetchVouchers();
    return () => {
      isCancelled = true;
    };
  }, [selectedItemIds, enrichedCart]);

  const resumePendingCheckout = async (): Promise<boolean> => {
    const selectedIds = selectedItems.map((item) => item.id).sort().join('|');
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key?.startsWith('vh_pending_checkout_')) continue;
      try {
        const pending = JSON.parse(localStorage.getItem(key) || '{}') as {
          cartItemIds?: string[];
        };
        if ((pending.cartItemIds || []).slice().sort().join('|') !== selectedIds) continue;
        const paymentCode = key.replace('vh_pending_checkout_', '');
        const status = await httpClient.get<{
          paymentStatus: string;
          bookingStatus: string;
          checkoutUrl?: string | null;
        }>(`/payments/${encodeURIComponent(paymentCode)}/status`);
        if (
          status.paymentStatus === 'PENDING' &&
          status.bookingStatus === 'PENDING_PAYMENT' &&
          status.checkoutUrl
        ) {
          toast.info('Bạn đang có một đơn giữ chỗ chờ thanh toán. Đang mở lại cổng thanh toán…');
          window.location.href = status.checkoutUrl;
          return true;
        }
        if (
          ['FAILED', 'CANCELLED'].includes(status.paymentStatus) ||
          status.bookingStatus === 'CANCELLED'
        ) {
          localStorage.removeItem(key);
        }
      } catch {
        // A stale local record must not block checkout of a new order.
      }
    }

    try {
      const pending = await httpClient.get<
        Array<{ paymentCode: string; checkoutUrl?: string | null }>
      >('/payments/pending-checkouts');
      if (pending.length === 1 && pending[0].checkoutUrl) {
        toast.info('Bạn đang có một đơn chờ thanh toán. Đang mở lại cổng thanh toán…');
        window.location.href = pending[0].checkoutUrl;
        return true;
      }
    } catch {
      // Do not prevent a new checkout if pending-payment lookup is unavailable.
    }
    return false;
  };

  const handleCheckout = async () => {
    if (selectedItems.length === 0) return;
    if (!isAuthenticated) {
      const res = await ConfirmModal.requireAuth(
        'Đăng nhập để thanh toán',
        'Vui lòng đăng nhập vào tài khoản của bạn để tiến hành xác nhận đặt dịch vụ và thanh toán an toàn.',
        { confirmButtonText: 'Đăng nhập ngay' },
      );
      if (res.isConfirmed) {
        navigate(ROUTES.LOGIN, { state: { from: location } });
      }
      return;
    }

    setIsLoading(true);

    try {
      if (await resumePendingCheckout()) return;

      const invalidProduct = selectedItems.find(
        (item) => item.itemType === 'PRODUCT' && getProductValidationIssues(item).length > 0,
      );
      if (invalidProduct) {
        setIsLoading(false);
        const issues = getProductValidationIssues(invalidProduct).join(', ');
        toast.error(
          'Áo dài "' +
            (invalidProduct.name || invalidProduct.productName || 'trong giỏ hàng') +
            '" đang thiếu: ' +
            issues +
            '. Vui lòng chỉnh lại sản phẩm này trước khi thanh toán.',
        );
        return;
      }

      try {
        await Promise.all(
          selectedItems
            .filter((item) => item.itemType === 'PRODUCT')
            .map(async (item) => {
              const from = item.rentalFrom || item.startDate || '';
              const to = item.rentalTo || item.endDate || from;
              const result = await checkProductAvailability(
                item.productId || '',
                item.size || '',
                item.color || '',
                from,
                to,
                item.quantity,
                item.rentalType || 'DAILY',
                item.startTime || undefined,
                item.endTime || undefined,
              );
              if (!result.available)
                throw new Error(
                  `${item.name || item.productName || 'Sản phẩm'} không còn đủ số lượng cho lịch đã chọn.`,
                );
            }),
        );
      } catch (error: any) {
        // The cart is not a reservation. A competing booking may have won the
        // race after the last availability refresh. Reflect the authoritative
        // checkout result immediately so the button is disabled and the row
        // no longer claims that stock is available.
        setItemStocks((prev) => ({
          ...prev,
          ...Object.fromEntries(
            selectedItems
              .filter((item) => item.itemType === 'PRODUCT')
              .map((item) => [item.id, 0]),
          ),
        }));
        setIsLoading(false);
        toast.error(translateError(error?.message) || 'Không thể kiểm tra lịch thuê.');
        return;
      }

      const productItems = selectedItems.filter((item) => item.itemType === 'PRODUCT');
      const photoItems = selectedItems.filter((item) => item.itemType === 'PHOTOGRAPHY_PACKAGE');
      if (photoItems.length > 1) {
        throw new Error('Vui lòng thanh toán từng gói chụp hoặc từng combo riêng biệt.');
      }

      const mapItemToRentalPayload = (item: CartItem) => {
        let pId = item.productId || item.id;
        if (pId && !/^[0-9a-fA-F]{24}$/.test(pId)) {
          let matchedProd: any = null;

          // Chỉ cho phép giải quyết ID cũ khi xác minh được DUY NHẤT một bản ghi chính xác
          if (pId === 'product_gam_do' || pId === 'prod_gam_do') {
            const matches = realProductList.filter(
              (p) => p.name?.toLowerCase().includes('đỏ') || p.name?.toLowerCase().includes('red'),
            );
            if (matches.length === 1) matchedProd = matches[0];
          } else if (pId === 'product_to_tam' || pId === 'prod_to_tam') {
            const matches = realProductList.filter(
              (p) => p.name?.toLowerCase().includes('trắng') || p.name?.toLowerCase().includes('white'),
            );
            if (matches.length === 1) matchedProd = matches[0];
          } else {
            // Lọc chính xác theo providerId nếu có, không đoán mò giữa các Shop khác nhau
            const targetName = (item.name || item.productName || '').trim().toLowerCase();
            const candidates = realProductList.filter((p) => {
              const pProvId = typeof p.providerId === 'object' ? p.providerId?._id?.toString() : p.providerId?.toString();
              const matchProvider = !item.providerId || pProvId === item.providerId;
              const matchSlug = p.slug && p.slug === pId;
              const matchName = targetName && p.name?.trim().toLowerCase() === targetName;
              return matchProvider && (matchSlug || matchName);
            });
            if (candidates.length === 1) {
              matchedProd = candidates[0];
            }
          }

          if (matchedProd && matchedProd._id && /^[0-9a-fA-F]{24}$/.test(matchedProd._id.toString())) {
            pId = matchedProd._id.toString();
          } else {
            // Tuyệt đối KHÔNG fallback mù quáng sang realProductList[0] hoặc tự ý đổi sản phẩm
            const label = item.name || item.productName || 'Trang phục';
            throw new Error(
              `Trang phục "${label}" trong giỏ hàng lưu mã phiên bản cũ không thể định danh chính xác duy nhất. Vui lòng xóa mục này và thêm lại từ trang chi tiết sản phẩm.`,
            );
          }
        }

        const isHourly = item.rentalType === 'HOURLY';
        const rentalFrom =
          item.rentalFrom ||
          item.startDate ||
          new Date(Date.now() + 24 * 3600 * 1000).toISOString().split('T')[0];
        const rentalTo =
          item.rentalTo ||
          item.endDate ||
          (isHourly ? rentalFrom : new Date(Date.now() + 3 * 24 * 3600 * 1000).toISOString().split('T')[0]);

        return {
          productId: pId,
          quantity: item.quantity || 1,
          rentalFrom,
          rentalTo,
          selectedSize: item.size || null,
          selectedColor: item.color || null,
          rentalType: item.rentalType || 'DAILY',
          shootDate: item.startDate || item.rentalFrom || null,
          shootTimeSlot:
            item.shootTimeSlot ||
            (item.startTime && item.endTime ? `${item.startTime}-${item.endTime}` : null),
        };
      };

      const rentalItemsPayload = productItems.map(mapItemToRentalPayload);

      // 1. Phân loại các mục được chọn: Combo vs Thuê riêng lẻ
      const comboItems = selectedItems.filter((item) => Boolean(item.comboPromotionId));
      const standaloneItems = selectedItems.filter((item) => !item.comboPromotionId);

      const standalonePhotoItems = standaloneItems.filter((item) => item.itemType === 'PHOTOGRAPHY_PACKAGE');
      const standaloneProductItems = standaloneItems.filter((item) => item.itemType === 'PRODUCT');

      // Nhóm các mục Combo theo comboPromotionId
      const comboGroupsMap = new Map<string, typeof selectedItems>();
      comboItems.forEach((item) => {
        const cId = item.comboPromotionId!;
        const grp = comboGroupsMap.get(cId) || [];
        grp.push(item);
        comboGroupsMap.set(cId, grp);
      });

      // Hàm giải quyết thông tin Shop cho sản phẩm thuê lẻ
      const resolveItemShopInfo = (it: typeof productItems[0]) => {
        let pId = it.providerId;
        let pName = (it as any).providerName;
        if (!pId || !pName) {
          const prod = realProductList.find(
            (p) =>
              p._id === it.productId ||
              p._id === it.id ||
              p.slug === it.productId ||
              p.slug === it.id ||
              (it.productId && p._id.toString() === it.productId.toString()),
          );
          if (prod) {
            if (!pId) {
              pId = prod.providerId?._id
                ? prod.providerId._id.toString()
                : typeof prod.providerId === 'string'
                  ? prod.providerId
                  : '';
            }
            if (!pName) {
              pName = prod.providerId?.businessName || prod.providerId?.name;
            }
          }
        }
        return {
          providerId: pId || 'unknown_provider',
          providerName: pName || 'Cửa hàng',
        };
      };

      // Mỗi lịch thuê (cửa hàng + điểm nhận/trả + ngày thuê + loại thuê) tạo 1 đơn vận hành
      // riêng để shop và khách thao tác chuẩn bị/giao/trả chính xác theo ngày;
      // CheckoutContractsReviewModal sẽ gom các đơn cùng cửa hàng thành 1 hợp đồng chung và thanh toán 1 lần.
      const rentalBatchesMap = new Map<string, typeof standaloneProductItems>();
      standaloneProductItems.forEach((it) => {
        const { providerId, providerName } = resolveItemShopInfo(it);
        const pickupReturnLocationKey =
          (it as any).pickupReturnLocationKey ||
          (it as any).providerPickupReturnLocationKey ||
          `BUSINESS_ADDRESS:${providerId}`;
        const rentalFrom = it.rentalFrom || it.startDate || '';
        const rentalTo = it.rentalTo || it.endDate || rentalFrom;
        const rentalType = it.rentalType || 'DAILY';
        const key = `${providerId}___${pickupReturnLocationKey}___${rentalFrom}___${rentalTo}___${rentalType}`;
        const list = rentalBatchesMap.get(key) || [];
        list.push({ ...it, providerId, providerName } as any);
        rentalBatchesMap.set(key, list);
      });

      // Early Contract Eligibility Check per booking unit/shop (allows multi-shop Legacy + V2 carts)
      if (CONTRACTS_V2_ENABLED && rentalItemsPayload.length > 0 && typeof contractService.checkEligibility === 'function') {
        try {
          const eligibilityGroups: Array<Array<{ productId: string }>> = [];
          comboGroupsMap.forEach((group) => {
            const groupProdIds = group
              .filter((it) => it.itemType === 'PRODUCT')
              .map(mapItemToRentalPayload)
              .filter((it) => it.productId && /^[0-9a-fA-F]{24}$/.test(it.productId))
              .map((it) => ({ productId: it.productId }));
            if (groupProdIds.length > 0) eligibilityGroups.push(groupProdIds);
          });
          rentalBatchesMap.forEach((batch) => {
            const batchProdIds = batch
              .map(mapItemToRentalPayload)
              .filter((it) => it.productId && /^[0-9a-fA-F]{24}$/.test(it.productId))
              .map((it) => ({ productId: it.productId }));
            if (batchProdIds.length > 0) eligibilityGroups.push(batchProdIds);
          });

          for (const groupItems of eligibilityGroups) {
            const eligRes = await contractService.checkEligibility(groupItems);
            if (!eligRes.eligible && eligRes.ineligibleItems.length > 0) {
              const firstFail = eligRes.ineligibleItems[0];
              toast.error(firstFail.message);
              setIsLoading(false);
              return; // Stop early: do NOT create booking or hold inventory!
            }
          }
        } catch (eligErr: any) {
          console.warn('Early contract eligibility check warning:', eligErr);
          toast.error(translateError(eligErr?.message) || 'Không thể kiểm tra điều kiện hợp đồng điện tử.');
          setIsLoading(false);
          return;
        }
      }

      // Xây dựng danh sách các đơn hàng độc lập sẽ được tạo
      interface BookingPlanUnit {
        type: 'COMBO' | 'STANDALONE_PHOTO' | 'STANDALONE_RENTAL';
        title: string;
        subtitle: string;
        detailsHtml: string;
        subTotal: number;
        comboId?: string;
        photoItem?: typeof selectedItems[0];
        comboProducts?: typeof selectedItems;
        rentalBatch?: {
          key: string;
          providerId: string;
          providerName: string;
          items: typeof standaloneProductItems;
        };
      }

      const bookingUnits: BookingPlanUnit[] = [];

      // 1. Thêm các gói Combo
      Array.from(comboGroupsMap.entries()).forEach(([cId, group]) => {
        const photo = group.find((i) => i.itemType === 'PHOTOGRAPHY_PACKAGE');
        const cProds = group.filter((i) => i.itemType === 'PRODUCT');
        const comboName = photo?.packageName || cProds[0]?.productName || 'Gói Combo trọn gói';
        const subTotal = group.reduce((sum, i) => sum + (i.basePrice || 0) * (i.quantity || 1), 0);
        const prodNames = cProds.map((p) => p.name || p.productName || 'Áo dài').join(', ');

        bookingUnits.push({
          type: 'COMBO',
          title: `🎁 Gói Combo: ${comboName}`,
          subtitle: `Dịch vụ trọn gói (Áo dài & Chụp ảnh)`,
          detailsHtml: `<strong>Trang phục:</strong> ${prodNames || 'Áo dài'}<br/><strong>Nhiếp ảnh:</strong> ${photo?.photographerName || 'Nhiếp ảnh gia'}`,
          subTotal,
          comboId: cId,
          photoItem: photo,
          comboProducts: cProds,
        });
      });

      // 2. Thêm các gói chụp ảnh lẻ
      standalonePhotoItems.forEach((photo) => {
        bookingUnits.push({
          type: 'STANDALONE_PHOTO',
          title: `📸 Gói chụp ảnh: ${photo.packageName || photo.name || 'Gói chụp ảnh'}`,
          subtitle: `Nhiếp ảnh gia: ${photo.photographerName || 'Chuyên nghiệp'}`,
          detailsHtml: `<strong>Lịch chụp:</strong> ${photo.shootDate ? new Date(photo.shootDate).toLocaleDateString('vi-VN') : 'Linh hoạt'} (${photo.shootTimeSlot || 'Chưa chọn giờ'})<br/><strong>Địa điểm:</strong> ${photo.shootLocation || 'Huế'}`,
          subTotal: photo.basePrice || 0,
          photoItem: photo,
        });
      });

      // 3. One rental booking/contract per shop + pickup point (items keep individual rental dates).
      Array.from(rentalBatchesMap.entries()).forEach(([key, items]) => {
        const providerId = (items[0] as any)?.providerId || resolveItemShopInfo(items[0]).providerId;
        const providerName = (items[0] as any)?.providerName || 'Cửa hàng';
        const itemSchedules = items
          .map((i) => {
            const from = i.rentalFrom || i.startDate || '';
            const to = i.rentalTo || i.endDate || from;
            const fFrom = from ? new Date(from).toLocaleDateString('vi-VN') : 'Chưa đặt';
            const fTo = to ? new Date(to).toLocaleDateString('vi-VN') : '—';
            return `${i.name || i.productName || 'Áo dài'}${i.size ? ` (Size ${i.size})` : ''}: ${fFrom} – ${fTo}`;
          })
          .join('<br/>');
        const namesWithSizes = items
          .map((i) => `${i.name || i.productName || 'Áo dài'}${i.size ? ` (Size ${i.size})` : ''}`)
          .join(', ');
        const subTotal = items.reduce((sum, i) => sum + (i.basePrice || 0) * (i.quantity || 1), 0);

        bookingUnits.push({
          type: 'STANDALONE_RENTAL',
          title: `🏪 Thuê trang phục: ${providerName}`,
          subtitle: `Đơn vận hành riêng cho ${items.length} trang phục cùng lịch thuê (hợp đồng sẽ gom theo cửa hàng)`,
          detailsHtml: `<strong>Trang phục:</strong> ${namesWithSizes}<br/><strong>Lịch nhận - trả từng áo:</strong><br/>${itemSchedules}`,
          subTotal,
          rentalBatch: {
            key,
            providerId,
            providerName,
            items,
          },
        });
      });

      // Nếu có nhiều hơn 1 đơn độc lập (ví dụ Combo + Áo dài lẻ, hoặc nhiều shop/lịch khác nhau):
      if (bookingUnits.length > 1) {
        setIsLoading(false);

        const hasCombo = bookingUnits.some((u) => u.type === 'COMBO');
        const hasRental = bookingUnits.some((u) => u.type === 'STANDALONE_RENTAL');
        const hasStandalonePhoto = bookingUnits.some((u) => u.type === 'STANDALONE_PHOTO');

        let modalTitle = 'Tách đơn hàng độc lập';
        let reasonText = '';
        if (hasCombo && hasRental) {
          modalTitle = 'Tách đơn Combo & Thuê áo dài riêng';
          reasonText = `Giỏ hàng của bạn bao gồm <strong>Gói Combo</strong> và <strong>Trang phục thuê riêng lẻ</strong>. Hệ thống sẽ tự động tách thành <strong>${bookingUnits.length} đơn hàng độc lập</strong>:`;
        } else if (hasCombo && hasStandalonePhoto) {
          modalTitle = 'Tách đơn Combo & Gói chụp riêng';
          reasonText = `Giỏ hàng của bạn bao gồm <strong>Gói Combo</strong> và <strong>Gói chụp ảnh riêng</strong>. Hệ thống sẽ tự động tách thành <strong>${bookingUnits.length} đơn hàng độc lập</strong>:`;
        } else {
          modalTitle = 'Tách đơn vận hành theo lịch thuê';
          reasonText = `Các trang phục khác lịch thuê được tách thành <strong>${bookingUnits.length} đơn vận hành độc lập</strong> để shop chuẩn bị & giao nhận đúng ngày. <strong>Hợp đồng cùng cửa hàng vẫn được gom chung 1 bản</strong> và bạn chỉ <strong>thanh toán chung 1 lần</strong>:`;
        }

        const unitsHtml = bookingUnits
          .map(
            (u, idx) => `
          <div style="background: #FCFAF8; border: 1px solid #ECE5DB; border-radius: 10px; padding: 12px 14px; margin-bottom: 10px; text-align: left;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 6px;">
              <span style="font-weight: 800; color: #8E1B2E; font-size: 13.5px;">Đơn ${idx + 1}: ${u.title}</span>
              <span style="font-weight: 700; color: #231F20; font-size: 13px; white-space: nowrap; flex-shrink: 0;">${u.subTotal.toLocaleString('vi-VN')}đ</span>
            </div>
            <div style="font-size: 12.5px; color: #78350F; margin-bottom: 4px;">
              ${u.subtitle}
            </div>
            <div style="font-size: 12.5px; color: #574D4F; line-height: 1.5;">
              ${u.detailsHtml}
            </div>
          </div>
        `,
          )
          .join('');

        const confirmRes = await Swal.fire({
          title: modalTitle,
          customClass: {
            popup: 'vh-swal-wide',
          },
          html: `
            <div style="font-size: 13.5px; color: #4A3F35; line-height: 1.6; text-align: left;">
              <p style="margin-bottom: 12px;">
                ${reasonText}
              </p>
              <div class="vh-swal-scroll-area">
                ${unitsHtml}
              </div>
              <div style="background: #FFFBEB; border: 1px solid #FCD34D; border-radius: 8px; padding: 10px 12px; margin-top: 12px; font-size: 12.5px; color: #78350F;">
                <strong>Bạn có chắc chắn muốn tiến hành đặt không?</strong><br/>
                <em>Hệ thống sẽ tạo <strong>${bookingUnits.length} đơn hàng độc lập</strong> để đảm bảo quản lý và đối soát chính xác.<br/>
                ✨ Bạn chỉ cần <strong>thanh toán chung 1 lần duy nhất</strong> cho toàn bộ các đơn hàng này!</em>
              </div>
            </div>
          `,
          icon: 'warning',
          showCancelButton: true,
          confirmButtonText: `Xác nhận đặt & Thanh toán chung (${bookingUnits.length} đơn)`,
          cancelButtonText: 'Kiểm tra lại giỏ hàng',
          confirmButtonColor: '#8E1B2E',
          cancelButtonColor: '#7D736B',
        });

        if (!confirmRes.isConfirmed) {
          return;
        }
      }

      setIsLoading(true);

      const createdBookings: Array<{
        bookingId: string;
        bookingCode?: string;
        contractFlowVersion?: number | null;
        paymentPurpose: 'FULL_PAYMENT' | 'DEPOSIT_PAYMENT';
      }> = [];

      for (let uIdx = 0; uIdx < bookingUnits.length; uIdx++) {
        const unit = bookingUnits[uIdx];

        if (unit.type === 'COMBO') {
          const photo = unit.photoItem;
          if (!photo) continue;
          if (
            !isMongoObjectId(photo.photographyPackageId) ||
            !photo.shootDate ||
            !photo.shootTimeSlot ||
            !photo.shootLocation ||
            !Number.isFinite(photo.shootLocationLatitude) ||
            !Number.isFinite(photo.shootLocationLongitude)
          ) {
            throw new Error('Gói chụp thiếu địa chỉ hoặc tọa độ bản đồ. Vui lòng chọn lại địa điểm chụp.');
          }
          const [startTime, endTime] = photo.shootTimeSlot.split('-').map((v) => v.trim());
          if (!startTime || !endTime) {
            throw new Error('Khung giờ chụp không hợp lệ. Vui lòng chọn lại lịch.');
          }

          const comboRentalPayload = (unit.comboProducts || []).map(mapItemToRentalPayload);
          const holdPayload = {
            packageId: photo.photographyPackageId,
            promoCode: uIdx === 0 && selectedVoucher ? selectedVoucher.promotion.code : undefined,
            sessions: [
              {
                clientId: photo.id,
                startsAt: `${photo.shootDate}T${startTime}:00+07:00`,
                endsAt: `${photo.shootDate}T${endTime}:00+07:00`,
                locationAddress: photo.shootLocation,
                locationLatitude: photo.shootLocationLatitude,
                locationLongitude: photo.shootLocationLongitude,
              },
            ],
            concept: photo.shootConcept || undefined,
            customRequests: photo.customRequests || undefined,
            referenceImage: photo.referenceImage || undefined,
            ...(comboRentalPayload.length > 0
              ? {
                  aodaiItems: comboRentalPayload.map((item) => ({
                    productId: item.productId,
                    selectedSize: item.selectedSize,
                    selectedColor: item.selectedColor,
                    rentalFrom: item.rentalFrom,
                    rentalTo: item.rentalTo,
                    quantity: item.quantity,
                  })),
                }
              : {}),
          };

          const idempotencyKey = `cart-combo-${Date.now()}-${uIdx}-${Math.random().toString(36).slice(2)}`;
          const holdRes: any = await httpClient.post('/api/bookings/combo/photography-hold', holdPayload, {
            headers: { 'Idempotency-Key': idempotencyKey },
          });

          createdBookings.push({
            bookingId: holdRes.bookingId,
            bookingCode: holdRes.bookingCode || `BK-${String(holdRes.bookingId).slice(-4)}`,
            contractFlowVersion: holdRes?.contractFlowVersion,
            paymentPurpose: 'DEPOSIT_PAYMENT',
          });
        } else if (unit.type === 'STANDALONE_PHOTO') {
          const photo = unit.photoItem;
          if (!photo) continue;
          if (
            !isMongoObjectId(photo.photographyPackageId) ||
            !photo.shootDate ||
            !photo.shootTimeSlot ||
            !photo.shootLocation ||
            !Number.isFinite(photo.shootLocationLatitude) ||
            !Number.isFinite(photo.shootLocationLongitude)
          ) {
            throw new Error('Gói chụp thiếu địa chỉ hoặc tọa độ bản đồ. Vui lòng chọn lại địa điểm chụp.');
          }
          const [startTime, endTime] = photo.shootTimeSlot.split('-').map((v) => v.trim());
          if (!startTime || !endTime) {
            throw new Error('Khung giờ chụp không hợp lệ. Vui lòng chọn lại lịch.');
          }

          const holdPayload = {
            packageId: photo.photographyPackageId,
            promoCode: uIdx === 0 && selectedVoucher ? selectedVoucher.promotion.code : undefined,
            sessions: [
              {
                clientId: photo.id,
                startsAt: `${photo.shootDate}T${startTime}:00+07:00`,
                endsAt: `${photo.shootDate}T${endTime}:00+07:00`,
                locationAddress: photo.shootLocation,
                locationLatitude: photo.shootLocationLatitude,
                locationLongitude: photo.shootLocationLongitude,
              },
            ],
            concept: photo.shootConcept || undefined,
            customRequests: photo.customRequests || undefined,
            referenceImage: photo.referenceImage || undefined,
          };

          const idempotencyKey = `cart-photo-${Date.now()}-${uIdx}-${Math.random().toString(36).slice(2)}`;
          const holdRes: any = await httpClient.post('/api/bookings/photography/hold', holdPayload, {
            headers: { 'Idempotency-Key': idempotencyKey },
          });

          createdBookings.push({
            bookingId: holdRes.bookingId,
            bookingCode: holdRes.bookingCode || `PS-${String(holdRes.bookingId).slice(-4)}`,
            contractFlowVersion: holdRes?.contractFlowVersion,
            paymentPurpose: 'DEPOSIT_PAYMENT',
          });
        } else if (unit.type === 'STANDALONE_RENTAL' && unit.rentalBatch) {
          const batchPayload = unit.rentalBatch.items.map(mapItemToRentalPayload);

          const bRes: any = await httpClient.post('/bookings', {
            bookingType: 'AODAI_RENTAL',
            items: batchPayload,
            travelFee: 0,
            serviceFee: 0,
            promoCode: uIdx === 0 && selectedVoucher ? selectedVoucher.promotion.code : undefined,
          });

          createdBookings.push({
            bookingId: bRes._id,
            bookingCode: bRes.bookingCode || `RT-${String(bRes._id).slice(-4)}`,
            contractFlowVersion: bRes?.contractFlowVersion,
            paymentPurpose: 'FULL_PAYMENT',
          });
        }
      }

      const targetPaymentPurpose = createdBookings.some((b) => b.paymentPurpose === 'DEPOSIT_PAYMENT')
        ? 'DEPOSIT_PAYMENT'
        : 'FULL_PAYMENT';
      const plannedBookings = createdBookings.map((b) => ({
        bookingId: b.bookingId,
        bookingCode: b.bookingCode,
        paymentPurpose: b.paymentPurpose,
      }));
      setPendingCheckoutBookings(plannedBookings);

      // Kiểm tra hợp đồng điện tử cho TẤT CẢ đơn V2 trong checkout. Mọi hợp đồng
      // được mở cùng lúc trong một modal; không có hàng đợi ký tuần tự.
      if (CONTRACTS_V2_ENABLED) {
        const unreadyQueue: Array<{ bookingId: string; bookingCode?: string }> = [];
        try {
          for (const created of createdBookings) {
            if (created.contractFlowVersion !== null) {
              const readiness = await contractService.getBookingReadiness(created.bookingId);
              if (readiness.requirement === 'REQUIRED' && !readiness.ready) {
                unreadyQueue.push({
                  bookingId: created.bookingId,
                  bookingCode: created.bookingCode,
                });
              }
            }
          }
          if (unreadyQueue.length > 0) {
            setPendingContractBookingId(unreadyQueue[0].bookingId);
            setPendingPaymentPurpose(targetPaymentPurpose);
            setIsContractModalOpen(true);
            setIsLoading(false);
            return;
          }
        } catch (readinessErr: any) {
          toast.error(translateError(readinessErr?.message) || 'Không thể kiểm tra trạng thái hợp đồng điện tử');
          setIsLoading(false);
          return;
        }
      }

      await proceedToPayment(
        plannedBookings.map((b) => ({ bookingId: b.bookingId, purpose: b.paymentPurpose })),
        targetPaymentPurpose,
      );
      return;
    } catch (err: any) {
      const errMsg = err?.message || err?.response?.data?.message || '';
      if (errMsg.includes('MIXED_CONTRACT_FLOW_UNSUPPORTED')) {
        toast.error(
          'Đơn hàng không thể kết hợp giữa Shop truyền thống và Shop áp dụng Hợp đồng điện tử. Quý khách vui lòng đặt hàng riêng cho từng Shop.',
        );
      } else if (errMsg.includes('PROVIDER_CONTRACT_SUSPENDED')) {
        toast.error(
          'Shop đang tạm ngưng nhận đơn thuê do cần cập nhật lại quy chế sàn giao dịch điện tử. Vui lòng liên hệ Shop.',
        );
      } else {
        toast.error(translateError(errMsg) || 'Thao tác thanh toán thất bại');
      }
      setIsLoading(false);
    }
  };

  const proceedToPayment = async (
    targetBookingInput: string | string[] | Array<{ bookingId: string; purpose: string }>,
    purpose: string,
  ) => {
    setIsLoading(true);
    try {
      toast.info('Đang chuyển đến cổng thanh toán…');
      const allocations = Array.isArray(targetBookingInput)
        ? targetBookingInput.map((item) =>
            typeof item === 'string'
              ? { bookingId: item, purpose }
              : { bookingId: item.bookingId, purpose: item.purpose },
          )
        : [{ bookingId: targetBookingInput, purpose }];
      const allIds = allocations.map((a) => a.bookingId);
      const primaryId = allIds[0];

      const paymentRes: any = await httpClient.post('/payments/create-link', {
        bookingId: primaryId,
        bookingIds: allIds,
        allocations,
        purpose,
      });

      if (paymentRes.payos && paymentRes.payos.checkoutUrl) {
        const checkedOutIds = selectedItems.map((item) => item.id);
        localStorage.setItem(
          `vh_pending_checkout_${paymentRes.paymentCode}`,
          JSON.stringify({
            bookingId: primaryId,
            bookingIds: allIds,
            allocations,
            cartItemIds: checkedOutIds,
          }),
        );
        setTimeout(() => {
          window.location.href = paymentRes.payos.checkoutUrl;
        }, 500);
      } else {
        throw new Error('Không thể khởi tạo liên kết thanh toán');
      }
    } catch (err: any) {
      toast.error(translateError(err?.message) || 'Thao tác thanh toán thất bại');
      setIsLoading(false);
    }
  };

  const handleApplyManualCode = async (code: string): Promise<boolean> => {
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) {
      toast.error('Vui lòng nhập mã voucher');
      return false;
    }
    const foundApplicable = applicableVouchers.find(
      (v) => v.promotion.code.toUpperCase() === trimmed,
    );
    if (foundApplicable) {
      setSelectedVoucher(foundApplicable);
      toast.success(`Đã áp dụng mã ${trimmed}`);
      return true;
    }
    const foundIneligible = ineligibleVouchers.find(
      (v) => v.promotion.code.toUpperCase() === trimmed,
    );
    if (foundIneligible) {
      toast.error(`Mã ${trimmed}: ${foundIneligible.reason}`);
      return false;
    }
    toast.error('Mã giảm giá không hợp lệ hoặc không áp dụng cho đơn hàng này');
    return false;
  };

  const handleOpenVoucherPicker = async () => {
    if (!isAuthenticated) {
      const res = await ConfirmModal.requireAuth(
        'Đăng nhập để dùng mã ưu đãi',
        'Vui lòng đăng nhập để xem danh sách ưu đãi và áp dụng voucher cho đơn hàng của bạn.',
        { confirmButtonText: 'Đăng nhập ngay' },
      );
      if (res.isConfirmed) {
        navigate(ROUTES.LOGIN, { state: { from: location } });
      }
      return;
    }
    setIsVoucherModalOpen(true);
  };

  return (
    <div className="vh-cart-container">
      <div className="vh-cart-wrapper">
        {/* Cart Header */}
        <div className="vh-cart-header">
          <h1 className="font-header vh-cart-title">Giỏ hàng của bạn</h1>

          {cart.length > 0 && (
            <div className="vh-cart-select-all" onClick={toggleSelectAll}>
              <input
                type="checkbox"
                checked={isAllSelected}
                onChange={(e) => {
                  e.stopPropagation();
                  toggleSelectAll();
                }}
                style={{ accentColor: '#8E1B2E', cursor: 'pointer', margin: 0 }}
              />
              <span>CHỌN TẤT CẢ</span>
            </div>
          )}
        </div>

        {cart.length === 0 ? (
          <CartEmptyState />
        ) : (
          <div className="vh-cart-layout">
            {/* Left Column: Cart groups and items */}
            <div className="vh-cart-items-column">
              {/* Combo Bundles */}
              {comboGroupEntries.map((entry) => (
                <CartComboCard
                  key={entry.comboId}
                  entry={entry}
                  selectedItemIds={selectedItemIds}
                  onToggleCombo={handleToggleCombo}
                  onRemoveCombo={handleRemoveCombo}
                />
              ))}

              {/* Normal Items Groups */}
              {groups.map((group) => (
                <div
                  key={group.id}
                  style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}
                >
                  {/* Group Title */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      paddingLeft: '4px',
                    }}
                  >
                    <span
                      style={{
                        fontSize: '13px',
                        fontWeight: 700,
                        letterSpacing: '0.05em',
                        color:
                          group.type === 'SUCCESS'
                            ? '#27AE60'
                            : group.type === 'MISMATCH'
                              ? '#D35400'
                              : '#5D4037',
                        textTransform: 'uppercase',
                      }}
                    >
                      {group.title}
                    </span>
                  </div>

                  {/* Warning banner for mismatched groups */}
                  {group.type === 'MISMATCH' && group.warning && (
                    <div
                      className="vh-cart-group-warning-banner"
                      style={{
                        backgroundColor: group.isCityMismatch ? '#FDE8E8' : '#FFF7F0',
                        border: group.isCityMismatch ? '1px solid #F8B4B4' : 'none',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          style={{
                            fontSize: '13px',
                            color: group.isCityMismatch ? '#C0392B' : '#7D5A2B',
                            fontWeight: 600,
                          }}
                        >
                          {group.warning}
                        </span>
                      </div>
                      {!group.isCityMismatch && (
                        <button
                          onClick={() => handleSyncGroup(group.items)}
                          style={{
                            borderRadius: '4px',
                            padding: '8px 16px',
                            fontSize: '11px',
                            fontWeight: '700',
                            color: 'white',
                            backgroundColor: '#7D5A2B',
                            border: 'none',
                            cursor: 'pointer',
                          }}
                        >
                          ĐỒNG BỘ NGÀY & GIỜ
                        </button>
                      )}
                    </div>
                  )}

                  {/* Group Items Container */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {group.items.map((item: EnrichedCartItem) => {
                      const isSelected = selectedItemIds.includes(item.id);
                      const isEditing = editingItemId === item.id;

                      return (
                        <CartItemCard
                          key={item.id}
                          item={item}
                          isSelected={isSelected}
                          onToggleSelect={() => toggleSelectItem(item.id)}
                          onRemove={() => removeFromCart(item.id)}
                          isEditing={isEditing}
                          onToggleEdit={() =>
                            setEditingItemId(isEditing ? null : item.id)
                          }
                          itemStocks={itemStocks}
                          groupType={group.type}
                          groupSyncDate={group.syncDate}
                          onQuantityChange={(qty) => {
                            if (qty < 1) return;
                            const maxStock = itemStocks[item.id] ?? 999;
                            if (qty > maxStock) {
                              toast.error(
                                `Chỉ còn ${maxStock} sản phẩm khả dụng cho kích cỡ và màu sắc này.`,
                              );
                              return;
                            }
                            updateCartItemQuantity(item.id, qty);
                          }}
                          editComponent={
                            <CartEditItemInline
                              item={item}
                              realProductList={realProductList}
                              calendarDate={calendarDate}
                              setCalendarDate={setCalendarDate}
                              calendarDays={calendarDays}
                              editingItemType={editingItemType}
                              bookedSlotsOnSelectedDate={bookedSlotsOnSelectedDate}
                              startSlotIndex={startSlotIndex}
                              endSlotIndex={endSlotIndex}
                              onSizeChange={handleSizeChange}
                              onColorChange={handleColorChange}
                              onCalendarDayClick={handleCalendarDayClick}
                              onSlotClick={handleSlotClick}
                              onClose={() => setEditingItemId(null)}
                            />
                          }
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            {/* Right Column: Sticky Summary Panel */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <CartOrderSummary
                selectedItemsCount={selectedItems.length}
                totals={totals}
                checkedGroups={[]}
                hasRentalProduct={selectedItems.some((item) => item.itemType === 'PRODUCT')}
                hasCityMismatch={false}
                hasUnavailableItem={hasUnavailableSelectedItem}
                isLoading={isLoading}
                onCheckout={handleCheckout}
                selectedVoucher={selectedVoucher}
                onOpenVoucherPicker={handleOpenVoucherPicker}
                onRemoveVoucher={() => setSelectedVoucher(null)}
              />
            </div>
          </div>
        )}
      </div>

      {/* Voucher Picker Modal */}
      <VoucherPickerModal
        isOpen={isVoucherModalOpen}
        onClose={() => setIsVoucherModalOpen(false)}
        applicableList={applicableVouchers}
        ineligibleList={ineligibleVouchers}
        selectedVoucherCode={selectedVoucher?.promotion.code || null}
        onSelectVoucher={(voucher) => setSelectedVoucher(voucher)}
        onApplyManualCode={handleApplyManualCode}
      />

      {/* Electronic Contract Review Modal */}
      {CONTRACTS_V2_ENABLED && pendingContractBookingId && (
        <CheckoutContractsReviewModal
          key={pendingContractBookingId}
          isOpen={isContractModalOpen}
          bookings={pendingCheckoutBookings.length > 0
            ? pendingCheckoutBookings.map((booking) => ({
                bookingId: booking.bookingId,
                bookingCode: booking.bookingCode,
              }))
            : [{ bookingId: pendingContractBookingId }]}
          onClose={async () => {
            const toCancel =
              pendingCheckoutBookings.length > 0
                ? pendingCheckoutBookings.map((b) => b.bookingId)
                : [pendingContractBookingId];
            setIsContractModalOpen(false);
            setPendingContractBookingId(null);
            setPendingCheckoutBookings([]);
            try {
              await Promise.allSettled(
                toCancel.map((bId) =>
                  httpClient.post(`/bookings/${bId}/cancel`, {
                    reason: 'Khách hàng đóng giao diện chấp thuận hợp đồng',
                  }),
                ),
              );
              toast.info('Đã hủy giữ chỗ. Số lượng sản phẩm đã được mở lại cho giỏ hàng.');
            } catch (e) {
              console.warn('Failed to auto-cancel unaccepted contract booking:', e);
            }
          }}
          onAllAccepted={async () => {
            const checkoutTargets =
              pendingCheckoutBookings.length > 0
                ? pendingCheckoutBookings.map((b) => ({
                    bookingId: b.bookingId,
                    purpose: b.paymentPurpose,
                  }))
                : [{ bookingId: pendingContractBookingId, purpose: pendingPaymentPurpose }];
            const purpose = pendingPaymentPurpose;
            try {
              const unready = [] as Array<{ bookingId: string; bookingCode?: string }>;
              for (const target of checkoutTargets) {
                const readiness = await contractService.getBookingReadiness(target.bookingId);
                if (readiness.requirement === 'REQUIRED' && !readiness.ready) {
                  unready.push({ bookingId: target.bookingId });
                }
              }
              if (unready.length > 0) {
                // Một hợp đồng vừa stale hoặc chưa binding không được phép đẩy
                // khách sang một "hợp đồng kế tiếp". Modal batch vẫn mở và chỉ
                // hợp đồng bị ảnh hưởng cần được xác nhận/làm mới lại.
                setPendingContractBookingId(unready[0].bookingId);
                setIsContractModalOpen(true);
                toast.info('Vui lòng hoàn tất tất cả hợp đồng trước khi chuyển sang thanh toán.');
                return;
              }
            } catch (error: any) {
              toast.error(translateError(error?.message) || 'Không thể xác minh trạng thái hợp đồng trước khi thanh toán.');
              return;
            }
            setIsContractModalOpen(false);
            setPendingContractBookingId(null);
            setPendingCheckoutBookings([]);
            void proceedToPayment(checkoutTargets, purpose);
          }}
        />
      )}

      {/* Mobile Sticky Checkout Bar */}
      {cart.length > 0 && (
        <CartMobileStickyBar
          selectedCount={selectedItems.length}
          depositToPayNow={totals.amountDueNow ?? totals.depositToPayNow}
          grandTotal={totals.grandTotal}
          isLoading={isLoading}
          hasUnavailableItem={hasUnavailableSelectedItem}
          onCheckout={handleCheckout}
        />
      )}
    </div>
  );
};

export default CartPage;
