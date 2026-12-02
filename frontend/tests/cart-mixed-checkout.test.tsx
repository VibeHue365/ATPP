// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import CartPage from '../src/pages/cart/CartPage';
import { httpClient } from '../src/services/httpClient';
import { contractService } from '../src/services/contractService';

const mockRemoveFromCart = vi.fn();
const mockToast = {
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
};

const futureFrom = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString().slice(0, 10);
const futureTo = new Date(Date.now() + 9 * 24 * 3600 * 1000).toISOString().slice(0, 10);

const v2ProductId = '64b0f0000000000000000001';
const legacyProductId = '64b0f0000000000000000002';
const v2ProviderId = '64b0f00000000000000000aa';
const legacyProviderId = '64b0f00000000000000000bb';

const mockCartItems = [
  {
    id: 'cart-v2-1',
    itemType: 'PRODUCT',
    productId: v2ProductId,
    productName: 'Áo dài V2 Shop A',
    providerId: v2ProviderId,
    providerName: 'Shop A (V2)',
    rentalType: 'DAILY',
    rentalFrom: futureFrom,
    rentalTo: futureTo,
    quantity: 1,
    size: 'M',
    color: 'Đỏ',
    basePrice: 400000,
    depositAmount: 100000,
    image: '/a.png',
  },
  {
    id: 'cart-legacy-1',
    itemType: 'PRODUCT',
    productId: legacyProductId,
    productName: 'Áo dài Legacy Shop B',
    providerId: legacyProviderId,
    providerName: 'Shop B',
    rentalType: 'DAILY',
    rentalFrom: futureFrom,
    rentalTo: futureTo,
    quantity: 1,
    size: 'M',
    color: 'Đỏ',
    basePrice: 250000,
    depositAmount: 50000,
    image: '/b.png',
  },
  {
    id: 'cart-photo-1',
    itemType: 'PHOTOGRAPHY_PACKAGE',
    photographyPackageId: '64b0f0000000000000000003',
    packageId: '64b0f0000000000000000003',
    packageName: 'Gói Chụp Ngoại Cảnh',
    photographerId: legacyProviderId,
    photographerName: 'Studio B (Legacy)',
    providerId: legacyProviderId,
    providerName: 'Studio B (Legacy)',
    shootDate: futureFrom,
    shootTimeSlot: '08:00-10:00',
    shootLocation: 'Đại Nội Huế',
    shootLocationLatitude: 16.4698,
    shootLocationLongitude: 107.5796,
    quantity: 1,
    basePrice: 1000000,
    depositAmount: 300000,
    image: '/p.png',
  },
];

vi.mock('../src/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({ isAuthenticated: true, user: { _id: 'cust-1' } }),
}));

vi.mock('../src/context/CartContext', () => ({
  useCart: () => ({
    cart: mockCartItems,
    removeFromCart: mockRemoveFromCart,
    updateCartItemDate: vi.fn(),
    updateCartItemTimeSlot: vi.fn(),
    updateCartItemQuantity: vi.fn(),
    updateCartItemSize: vi.fn(),
    updateCartItemColor: vi.fn(),
    updateCartItemDates: vi.fn(),
  }),
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => mockToast,
}));

vi.mock('../src/utils/confirmModal', () => ({
  ConfirmModal: {
    confirm: vi.fn().mockResolvedValue({ isConfirmed: true }),
    requireAuth: vi.fn().mockResolvedValue({ isConfirmed: true }),
  },
}));

vi.mock('sweetalert2', () => ({
  default: {
    fire: vi.fn().mockResolvedValue({ isConfirmed: true }),
  },
}));

vi.mock('../src/config/features', () => ({
  CONTRACTS_V2_ENABLED: true,
  CONTRACTS_TIERED_ENABLED: true,
}));

vi.mock('../src/features/rentals/services/productAvailabilityService', () => ({
  checkProductAvailability: vi.fn().mockResolvedValue({
    available: true,
    availableQuantity: 5,
  }),
}));

vi.mock('../src/services/contractService', () => ({
  contractService: {
    checkEligibility: vi.fn(),
    getBookingReadiness: vi.fn(),
  },
}));

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: vi.fn(),
    post: vi.fn(),
  },
}));

vi.mock('../src/components/contracts/ContractReviewModal', () => ({
  ContractReviewModal: ({ isOpen, bookingId, onClose, onAllAccepted }: any) => {
    if (!isOpen) return null;
    return (
      <div data-testid="contract-review-modal" data-booking-id={bookingId}>
        <button data-testid="accept-contract-btn" onClick={onAllAccepted}>
          Accept Contract
        </button>
        <button data-testid="close-contract-btn" onClick={onClose}>
          Close Contract
        </button>
      </div>
    );
  },
}));

describe('CartPage Mixed-Shop & V2 Contract Checkout', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    localStorage.clear();

    vi.mocked(httpClient.get).mockImplementation(async (url: string) => {
      if (url.startsWith('/products/availability') || url.includes('/availability')) {
        return { available: true, availableQuantity: 5 };
      }
      if (url.startsWith('/products')) {
        return [
          {
            _id: v2ProductId,
            name: 'Áo dài V2 Shop A',
            providerId: { _id: v2ProviderId, businessName: 'Shop A (V2)' },
            variants: [{ size: 'M', color: 'Đỏ', quantity: 5 }],
            rentalPrices: { daily: 400000 },
            depositAmount: 100000,
            images: ['/a.png'],
          },
          {
            _id: legacyProductId,
            name: 'Áo dài Legacy Shop B',
            providerId: { _id: legacyProviderId, businessName: 'Shop B' },
            variants: [{ size: 'M', color: 'Đỏ', quantity: 5 }],
            rentalPrices: { daily: 250000 },
            depositAmount: 50000,
            images: ['/b.png'],
          },
        ];
      }
      if (url.includes('vouchers')) {
        return { applicable: [], ineligible: [] };
      }
      return {};
    });

    vi.mocked(contractService.checkEligibility).mockResolvedValue({
      eligible: true,
      ineligibleItems: [],
      flow: 'CONTRACT_V2',
    } as any);
  });

  it('checks contract eligibility per shop, opens V2 modal, preserves cart before PayOS, and sends distinct per-booking allocations', async () => {
    vi.mocked(contractService.getBookingReadiness).mockImplementation(async (bookingId: string) => {
      if (bookingId === 'bk-v2-1') {
        return { requirement: 'REQUIRED', ready: false } as any;
      }
      return { requirement: 'NOT_REQUIRED', ready: true } as any;
    });

    vi.mocked(httpClient.post).mockImplementation(async (url: string, body: any) => {
      if (url === '/bookings') {
        const isV2Shop = body?.items?.[0]?.productId === v2ProductId;
        return isV2Shop
          ? {
              _id: 'bk-v2-1',
              bookingCode: 'BK_V2_1',
              contractFlowVersion: 2,
            }
          : {
              _id: 'bk-legacy-3',
              bookingCode: 'BK_LEG_3',
              contractFlowVersion: null,
            };
      }
      if (url === '/api/bookings/photography/hold') {
        return {
          bookingId: 'bk-photo-2',
          bookingCode: 'BK_PHOTO_2',
          contractFlowVersion: null,
        };
      }
      if (url === '/payments/create-link') {
        return {
          paymentCode: 'PAYCS_MIXED',
          payos: { checkoutUrl: 'https://pay.os/sim/PAYCS_MIXED' },
        };
      }
      return {};
    });

    render(
      <MemoryRouter>
        <CartPage />
      </MemoryRouter>,
    );

    const checkoutBtn = await screen.findByText(/TIẾN HÀNH THANH TOÁN/i);
    const primaryCheckout = checkoutBtn.closest('button')!;

    await act(async () => {
      fireEvent.click(primaryCheckout);
    });

    await waitFor(() => {
      expect(mockToast.error).not.toHaveBeenCalled();
      expect(screen.getByTestId('contract-review-modal')).toBeTruthy();
    });

    // Eligibility MUST be checked separately per shop (never mixing V2 and Legacy shops in one call)
    expect(contractService.checkEligibility).toHaveBeenCalledTimes(2);
    expect(contractService.checkEligibility).toHaveBeenNthCalledWith(1, [
      { productId: v2ProductId },
    ]);
    expect(contractService.checkEligibility).toHaveBeenNthCalledWith(2, [
      { productId: legacyProductId },
    ]);

    // Cart MUST remain untouched while modal is open
    expect(mockRemoveFromCart).not.toHaveBeenCalled();

    // Accept V2 contract -> triggers create-link with distinct allocations per booking
    await act(async () => {
      fireEvent.click(screen.getByTestId('accept-contract-btn'));
    });

    await waitFor(() => {
      expect(httpClient.post).toHaveBeenCalledWith(
        '/payments/create-link',
        expect.objectContaining({
          allocations: expect.arrayContaining([
            { bookingId: 'bk-photo-2', purpose: 'DEPOSIT_PAYMENT' },
            { bookingId: 'bk-v2-1', purpose: 'FULL_PAYMENT' },
            { bookingId: 'bk-legacy-3', purpose: 'FULL_PAYMENT' },
          ]),
        }),
      );
    });

    // Cart STILL preserved until CheckoutResultPage confirms payment success
    expect(mockRemoveFromCart).not.toHaveBeenCalled();
  });

  it('cancels all unaccepted bookings and preserves cart when ContractReviewModal is closed', async () => {
    vi.mocked(contractService.getBookingReadiness).mockImplementation(async (bookingId: string) => {
      if (bookingId === 'bk-v2-1') {
        return { requirement: 'REQUIRED', ready: false } as any;
      }
      return { requirement: 'NOT_REQUIRED', ready: true } as any;
    });

    vi.mocked(httpClient.post).mockImplementation(async (url: string, body: any) => {
      if (url === '/bookings') {
        const isV2Shop = body?.items?.[0]?.productId === v2ProductId;
        return isV2Shop
          ? { _id: 'bk-v2-1', bookingCode: 'BK_V2_1', contractFlowVersion: 2 }
          : { _id: 'bk-legacy-3', bookingCode: 'BK_LEG_3', contractFlowVersion: null };
      }
      if (url === '/api/bookings/photography/hold') {
        return { bookingId: 'bk-photo-2', bookingCode: 'BK_PHOTO_2', contractFlowVersion: null };
      }
      return {};
    });

    render(
      <MemoryRouter>
        <CartPage />
      </MemoryRouter>,
    );

    const checkoutBtn = await screen.findByText(/TIẾN HÀNH THANH TOÁN/i);
    await act(async () => {
      fireEvent.click(checkoutBtn.closest('button')!);
    });

    await waitFor(() => {
      expect(screen.getByTestId('contract-review-modal')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('close-contract-btn'));
    });

    await waitFor(() => {
      expect(httpClient.post).toHaveBeenCalledWith('/bookings/bk-v2-1/cancel', expect.any(Object));
      expect(httpClient.post).toHaveBeenCalledWith('/bookings/bk-photo-2/cancel', expect.any(Object));
      expect(httpClient.post).toHaveBeenCalledWith('/bookings/bk-legacy-3/cancel', expect.any(Object));
    });
    expect(mockRemoveFromCart).not.toHaveBeenCalled();
  });
});
