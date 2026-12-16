import httpClient from '@/apis/httpClient';
import type { CartItem } from '@/types/cart';
import type { BookingResponse, PaymentLinkResponse, PaymentPurpose, PaymentStatusResponse, PhotographyHoldResponse } from '@/types/checkout';

export function buildCheckoutIdempotencyKey(
  prefix: 'mobile-rental' | 'mobile-hold',
  attemptKey?: string,
  unitIndex?: number,
): string {
  const raw = attemptKey?.trim();
  const base = raw || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const suffix = unitIndex !== undefined ? `-u${unitIndex}` : '';
  return `${prefix}-${base}${suffix}`.slice(0, 160);
}

export const checkoutApi = {
  createRentalBooking: (
    items: CartItem[],
    promoCode?: string,
    note?: string,
    idempotencyKey?: string,
  ) => httpClient.post<never, BookingResponse>('/bookings', {
    bookingType: 'AODAI_RENTAL',
    items: items.map(item => ({
      productId: item.productId,
      quantity: item.quantity,
      rentalFrom: item.rentalFrom,
      rentalTo: item.rentalTo,
      selectedSize: item.size,
      selectedColor: item.color,
      rentalType: item.rentalType ?? 'DAILY',
      ...(note?.trim() ? { customRequests: note.trim() } : {}),
      ...(item.rentalType === 'HOURLY' ? { shootDate: item.rentalFrom, shootTimeSlot: `${item.startTime}-${item.endTime}` } : {}),
    })),
    travelFee: 0,
    serviceFee: 0,
    promoCode: promoCode || undefined,
  }, {
    headers: {
      'Idempotency-Key': buildCheckoutIdempotencyKey('mobile-rental', idempotencyKey),
    },
  }),
  createPhotographyHold: (
    photo: CartItem,
    rentals: CartItem[],
    promoCode?: string,
    idempotencyKey?: string,
  ) => {
    const [startTime, endTime] = (photo.shootTimeSlot ?? '').split('-').map(value => value.trim());
    const preferredStaffId =
      photo.preferredStaffId ||
      (typeof photo.metadata?.preferredStaffId === 'string'
        ? photo.metadata.preferredStaffId
        : undefined);
    const rawComboPromotionId =
      (typeof photo.metadata?.comboPromotionId === 'string'
        ? photo.metadata.comboPromotionId.trim()
        : '') ||
      (typeof photo.comboId === 'string' ? photo.comboId.trim() : '');
    const comboPromotionId =
      rentals.length > 0 && /^[0-9a-f]{24}$/i.test(rawComboPromotionId)
        ? rawComboPromotionId
        : undefined;
    const payload = {
      packageId: photo.photographyPackageId,
      ...(comboPromotionId ? { comboPromotionId } : {}),
      promoCode: promoCode || undefined,
      ...(preferredStaffId ? { preferredStaffId } : {}),
      sessions: [{
        clientId: photo.id,
        startsAt: `${photo.shootDate}T${startTime}:00+07:00`,
        endsAt: `${photo.shootDate}T${endTime}:00+07:00`,
        locationAddress: photo.shootLocation,
        locationLatitude: photo.shootLocationLatitude,
        locationLongitude: photo.shootLocationLongitude,
      }],
      concept: photo.shootConcept || undefined,
      customRequests: photo.customRequests || undefined,
      ...(rentals.length ? { aodaiItems: rentals.map(item => ({ productId:item.productId, selectedSize:item.size, selectedColor:item.color, rentalFrom:item.rentalFrom, rentalTo:item.rentalTo, quantity:item.quantity })) } : {}),
    };
    const endpoint = rentals.length ? '/api/bookings/combo/photography-hold' : '/api/bookings/photography/hold';
    return httpClient.post<never, PhotographyHoldResponse>(endpoint, payload, {
      headers: {
        'Idempotency-Key': buildCheckoutIdempotencyKey('mobile-hold', idempotencyKey),
      },
    });
  },
  createPaymentLink: (
    bookingId: string,
    purpose: PaymentPurpose,
    allocations?: Array<{ bookingId: string; purpose: PaymentPurpose }>,
  ) => {
    const normalizedAllocations =
      allocations && allocations.length > 0
        ? allocations
        : [{ bookingId, purpose }];
    const bookingIds = normalizedAllocations.map((a) => a.bookingId);
    return httpClient.post<never, PaymentLinkResponse>('/payments/create-link', {
      bookingId: bookingIds[0] || bookingId,
      ...(bookingIds.length > 1 ? { bookingIds, allocations: normalizedAllocations } : {}),
      purpose,
    });
  },
  status: (code: string) => httpClient.get<never, PaymentStatusResponse>(`/payments/${encodeURIComponent(code)}/status`),
  pending: () => httpClient.get<never, Array<{ paymentCode:string; bookingId:string; checkoutUrl?:string|null }>>('/payments/pending-checkouts'),
};
