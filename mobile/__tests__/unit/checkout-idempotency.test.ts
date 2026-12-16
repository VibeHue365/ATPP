jest.mock('@/apis/httpClient', () => ({
  __esModule: true,
  default: {
    post: jest.fn(),
  },
}));

import httpClient from '@/apis/httpClient';
import {
  buildCheckoutIdempotencyKey,
  checkoutApi,
} from '@/apis/checkoutApi';
import type { CartItem } from '@/types/cart';

const mockPost = httpClient.post as jest.Mock;

const sampleRental: CartItem = {
  id: 'cart-1',
  itemType: 'PRODUCT',
  productId: '64b0f0000000000000001001',
  name: 'Mây Trắng Ngàn Năm',
  basePrice: 200000,
  depositAmount: 140000,
  size: 'M',
  color: 'GOLD',
  rentalType: 'DAILY',
  rentalFrom: '2026-12-20',
  rentalTo: '2026-12-21',
  quantity: 1,
};

const samplePhoto: CartItem = {
  id: 'photo-1',
  itemType: 'PHOTOGRAPHY_PACKAGE',
  photographyPackageId: '64b0f0000000000000002001',
  name: 'Gói Chụp Cố Đô',
  basePrice: 300000,
  depositAmount: 300000,
  shootDate: '2026-12-20',
  shootTimeSlot: '08:00-10:00',
  shootLocation: 'Đại Nội Huế',
  shootLocationLatitude: 16.4698,
  shootLocationLongitude: 107.5786,
  quantity: 1,
};

describe('BUG-001 checkoutApi Idempotency-Key', () => {
  beforeEach(() => {
    mockPost.mockReset();
    mockPost.mockResolvedValue({ _id: 'bk-1', bookingId: 'bk-1' });
  });

  it('always attaches a non-empty Idempotency-Key <= 160 chars for createRentalBooking', async () => {
    await checkoutApi.createRentalBooking([sampleRental]);

    expect(mockPost).toHaveBeenCalledTimes(1);
    const [url, body, config] = mockPost.mock.calls[0];
    expect(url).toBe('/bookings');
    expect(body.bookingType).toBe('AODAI_RENTAL');
    const header = config?.headers?.['Idempotency-Key'];
    expect(typeof header).toBe('string');
    expect(header.length).toBeGreaterThan(10);
    expect(header.length).toBeLessThanOrEqual(160);
    expect(header).toMatch(/^mobile-rental-/);
  });

  it('reuses a caller-supplied idempotencyKey deterministically on retries and caps at 160 chars', async () => {
    await checkoutApi.createRentalBooking([sampleRental], undefined, undefined, 'attempt-abc-u0');
    await checkoutApi.createRentalBooking([sampleRental], undefined, undefined, 'attempt-abc-u0');

    expect(mockPost.mock.calls[0][2].headers['Idempotency-Key']).toBe('mobile-rental-attempt-abc-u0');
    expect(mockPost.mock.calls[1][2].headers['Idempotency-Key']).toBe('mobile-rental-attempt-abc-u0');

    const longKey = 'x'.repeat(250);
    expect(buildCheckoutIdempotencyKey('mobile-rental', longKey).length).toBe(160);
  });

  it('passes stable Idempotency-Key to createPhotographyHold as well', async () => {
    await checkoutApi.createPhotographyHold(samplePhoto, [], undefined, 'attempt-xyz-u1');

    const [url, , config] = mockPost.mock.calls[0];
    expect(url).toBe('/api/bookings/photography/hold');
    expect(config?.headers?.['Idempotency-Key']).toBe('mobile-hold-attempt-xyz-u1');
  });
});
