import { buildEvidenceImageUri } from '@/components/booking/AuthorizedEvidenceImage';
import type { CartItem } from '@/types/cart';
import { calculateDailyRentalTotal, countRentalDays } from '@/utils/campaignPricing';
import { planMobileCheckoutUnits } from '@/utils/cartBookingUnits';
import {
  DEFAULT_PROVIDER_POLICY_PAYLOAD,
  normalizePolicyPayloadForSave,
  validatePolicyPayload,
  validateProviderTermsNoDepositControl,
} from '@/utils/contractPolicy';
import { buildCleanProviderUpdatePayload } from '@/utils/providerProfile';

describe('mobile audit fixes regression suite', () => {
  describe('countRentalDays (VN UTC+7 calendar day alignment)', () => {
    it('does not add a phantom +1 day when endDate has 23:59:59.999 timestamp on same VN day', () => {
      expect(
        countRentalDays(
          '2026-06-10T00:00:00.000+07:00',
          '2026-06-10T23:59:59.999+07:00',
        ),
      ).toBe(1);

      expect(
        countRentalDays(
          '2026-06-10T00:00:00.000+07:00',
          '2026-06-12T23:59:59.999+07:00',
        ),
      ).toBe(3);

      expect(
        calculateDailyRentalTotal(
          200000,
          null,
          '2026-06-10T00:00:00.000+07:00',
          '2026-06-10T23:59:59.999+07:00',
        ),
      ).toEqual({ total: 200000, days: 1 });
    });
  });

  describe('planMobileCheckoutUnits (multi-provider & multi-schedule splitting)', () => {
    const makeProductItem = (
      providerId: string,
      overrides: Partial<CartItem> = {},
    ): CartItem => ({
      id: 'item-1',
      itemType: 'PRODUCT',
      productId: 'prod-1',
      name: 'Áo dài Nhật Bình',
      image: '',
      basePrice: 250000,
      depositAmount: 500000,
      quantity: 1,
      rentalType: 'DAILY',
      rentalFrom: '2026-06-10',
      rentalTo: '2026-06-11',
      metadata: { providerId },
      ...overrides,
    });

    const makePhotoItem = (
      providerId: string,
      overrides: Partial<CartItem> = {},
    ): CartItem => ({
      id: 'photo-1',
      itemType: 'PHOTOGRAPHY_PACKAGE',
      photographyPackageId: 'pkg-1',
      name: 'Gói chụp Đại Nội',
      image: '',
      basePrice: 900000,
      depositAmount: 0,
      quantity: 1,
      shootDate: '2026-06-10',
      shootTimeSlot: '08:00-10:00',
      metadata: { providerId },
      ...overrides,
    });

    it('splits rental items across different providers or schedules into distinct booking units', () => {
      const units = planMobileCheckoutUnits([
        makeProductItem('prov-1', { id: 'a', rentalFrom: '2026-06-10', rentalTo: '2026-06-11' }),
        makeProductItem('prov-1', { id: 'b', rentalFrom: '2026-06-15', rentalTo: '2026-06-16' }),
        makeProductItem('prov-2', { id: 'c', rentalFrom: '2026-06-10', rentalTo: '2026-06-11' }),
      ]);

      expect(units).toHaveLength(3);
      expect(units.every((u) => u.type === 'STANDALONE_RENTAL')).toBe(true);
    });

    it('keeps standalone rental + standalone photography separate unless linked by comboPromotionId', () => {
      const standaloneUnits = planMobileCheckoutUnits([
        makeProductItem('prov-1', { id: 'a' }),
        makePhotoItem('prov-1', { id: 'p' }),
      ]);

      expect(standaloneUnits).toHaveLength(2);
      expect(standaloneUnits.map((u) => u.type)).toEqual([
        'STANDALONE_PHOTO',
        'STANDALONE_RENTAL',
      ]);

      const comboId = '64b0f0000000000000009999';
      const comboUnits = planMobileCheckoutUnits([
        makeProductItem('prov-1', {
          id: 'a',
          comboId,
          metadata: { providerId: 'prov-1', comboPromotionId: comboId, comboDiscountPercent: 15 },
        }),
        makePhotoItem('prov-1', {
          id: 'p',
          comboId,
          metadata: { providerId: 'prov-1', comboPromotionId: comboId, comboDiscountPercent: 15 },
        }),
      ]);

      expect(comboUnits).toHaveLength(1);
      expect(comboUnits[0].type).toBe('COMBO');
      if (comboUnits[0].type === 'COMBO') {
        expect(comboUnits[0].comboPromotionId).toBe(comboId);
        expect(comboUnits[0].comboDiscountPercent).toBe(15);
        expect(comboUnits[0].rentalItems).toHaveLength(1);
        expect(comboUnits[0].photoItem.id).toBe('p');
      }
    });
  });

  describe('Contract V2 policy guardrails', () => {
    it('blocks forbidden provider deposit-control wording matching backend validator', () => {
      const forbiddenPayload = normalizePolicyPayloadForSave(
        {
          ...DEFAULT_PROVIDER_POLICY_PAYLOAD,
          customTermsText: 'Shop có quyền giữ lại 50% tiền cọc nếu khách hủy sát giờ.',
        },
        '0901234567',
      );
      expect(validateProviderTermsNoDepositControl(forbiddenPayload)).toBeTruthy();

      const validPayload = normalizePolicyPayloadForSave(
        {
          ...DEFAULT_PROVIDER_POLICY_PAYLOAD,
          customTermsText: 'Cửa hàng hỗ trợ đổi size miễn phí tại tiệm trước giờ chụp.',
        },
        '0901234567',
      );
      expect(validateProviderTermsNoDepositControl(validPayload)).toBeNull();
    });

    it('allows empty cancellationPolicy.refundRules since platform owns deposit/cancellation rules', () => {
      const payload = normalizePolicyPayloadForSave(
        {
          ...DEFAULT_PROVIDER_POLICY_PAYLOAD,
          cancellationPolicy: { refundRules: [], cancellationNotes: '' },
        },
        '0901234567',
      );
      expect(validatePolicyPayload(payload, 'SUBMIT')).toBeNull();
    });
  });

  describe('Private dispute evidence URL', () => {
    it('routes private:// references to /api/disputes/incidents/evidence?ref=...', () => {
      const uri = buildEvidenceImageUri('bk-123', 'private://incidents/abc.jpg');
      expect(uri).toContain('/api/disputes/incidents/evidence?ref=');
      expect(uri).not.toContain('/api/disputes/evidence?');
    });
  });

  describe('Provider profile city priority', () => {
    it('preserves user-selected city instead of overwriting with stale profile city', () => {
      const payload = buildCleanProviderUpdatePayload({
        profile: {
          _id: 'p1',
          businessName: 'Tiệm Cổ Phục',
          address: { city: 'Thừa Thiên Huế', addressLine: '1 Lê Lợi' },
        },
        businessName: 'Tiệm Cổ Phục Đà Nẵng',
        contactPhone: '0905111222',
        addressLine: '20 Bạch Đằng, Đà Nẵng',
        city: 'Đà Nẵng',
        storeLat: 16.0678,
        storeLng: 108.2208,
        serviceRadiusKm: 25,
        logoUrl: '',
        coverUrl: '',
        rentalPolicy: '',
      });

      expect(payload.address.city).toBe('Đà Nẵng');
    });
  });

  describe('Provider notification routing', () => {
    it('routes provider contract and payment notifications to provider screens instead of customer screens', async () => {
      const pushMock = jest.fn();

      await jest.isolateModulesAsync(async () => {
        jest.doMock('expo-router', () => ({
          router: { push: pushMock },
        }));
        jest.doMock('@/utils/navigation', () => ({
          getCurrentPortalMode: () => 'provider',
        }));

        const { openNotificationData } = require('@/utils/notificationNavigation');

        openNotificationData({ contractId: 'ctr-1', targetRole: 'provider' });
        expect(pushMock).toHaveBeenLastCalledWith({
          pathname: '/provider/store-hub',
          params: { tab: 'CONTRACTS' },
        });

        openNotificationData({ paymentCode: 'PAY-999', targetRole: 'provider' });
        expect(pushMock).toHaveBeenLastCalledWith('/provider/(tabs)/orders');
      });
    });
  });
});
