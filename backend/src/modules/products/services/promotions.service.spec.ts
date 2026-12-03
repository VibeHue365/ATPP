import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { DiscountType, PromotionStatus } from '../schemas/promotion.schema';
import { PromotionsService } from './promotions.service';
import { VoucherPricingService } from './voucher-pricing.service';

describe('PromotionsService', () => {
  const providerId = new Types.ObjectId();
  const promotionId = new Types.ObjectId();
  const dto = {
    code: 'tet2026',
    name: 'Tết 2026',
    discountType: DiscountType.Percentage,
    discountValue: 10,
    minOrderValue: 500000,
    startDate: '2026-01-01T00:00:00.000Z',
    endDate: '2026-12-31T23:59:59.000Z',
    usageLimit: 20,
  };

  function create() {
    const model = {
      findOne: jest.fn(),
      create: jest.fn(),
      find: jest.fn(),
      deleteOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
      findById: jest.fn(),
      findByIdAndUpdate: jest.fn(),
      updateOne: jest.fn(),
    };
    return {
      service: new PromotionsService(model as never, {} as never, {} as never),
      model,
    };
  }

  it('creates an uppercase active provider voucher', async () => {
    const { service, model } = create();
    model.findOne.mockResolvedValue(null);
    model.create.mockResolvedValue({ _id: promotionId });
    await service.createPromotion(providerId.toString(), dto);
    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'TET2026',
        providerId,
        status: PromotionStatus.Active,
        usedCount: 0,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
      }),
    );
  });

  it('rejects duplicate voucher codes case-insensitively', async () => {
    const { service, model } = create();
    model.findOne.mockResolvedValue({ _id: promotionId });
    await expect(service.createPromotion(null, dto)).rejects.toThrow(
      'Mã voucher đã tồn tại.',
    );
    expect(model.findOne).toHaveBeenCalledWith({ code: 'TET2026' });
  });

  it('updates normalized code and date fields only for the owner', async () => {
    const { service, model } = create();
    const updated = { _id: promotionId, code: 'NEWCODE' };
    model.findById.mockResolvedValue({
      _id: promotionId,
      providerId,
      usedCount: 0,
    });
    model.findByIdAndUpdate.mockResolvedValue(updated);
    await expect(
      service.updatePromotion(promotionId.toString(), providerId.toString(), {
        code: 'newcode',
        startDate: '2026-02-01T00:00:00.000Z',
      }),
    ).resolves.toBe(updated);
    expect(model.findByIdAndUpdate).toHaveBeenCalledWith(
      promotionId,
      {
        $set: {
          code: 'NEWCODE',
          startDate: new Date('2026-02-01T00:00:00.000Z'),
        },
      },
      { new: true },
    );
  });

  it('rejects update or deletion outside provider ownership', async () => {
    const { service, model } = create();
    model.findById.mockResolvedValue({
      _id: promotionId,
      providerId: new Types.ObjectId(),
      usedCount: 0,
    });
    await expect(
      service.updatePromotion(promotionId.toString(), providerId.toString(), {
        name: 'No',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.deletePromotion(promotionId.toString(), providerId.toString()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(model.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(model.deleteOne).not.toHaveBeenCalled();

    model.findById.mockResolvedValue(null);
    await expect(
      service.deletePromotion(promotionId.toString(), providerId.toString()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  function validPromotion(overrides: Record<string, unknown> = {}) {
    return {
      _id: promotionId,
      status: PromotionStatus.Active,
      startDate: new Date(Date.now() - 60_000),
      endDate: new Date(Date.now() + 60_000),
      usageLimit: 10,
      usedCount: 0,
      minOrderValue: 100000,
      providerId: null,
      ...overrides,
    };
  }

  it('returns a valid platform voucher', async () => {
    const { service, model } = create();
    const promotion = validPromotion();
    model.findOne.mockResolvedValue(promotion);
    await expect(
      service.validatePromotion('tet2026', 200000, []),
    ).resolves.toBe(promotion);
  });

  it.each([
    [null, 'Voucher code not found'],
    [
      validPromotion({ status: PromotionStatus.Inactive }),
      'Voucher is inactive',
    ],
    [
      validPromotion({ startDate: new Date(Date.now() + 60_000) }),
      'Voucher is not active yet',
    ],
    [
      validPromotion({ endDate: new Date(Date.now() - 60_000) }),
      'Voucher has expired',
    ],
    [validPromotion({ usedCount: 10 }), 'Voucher usage limit reached'],
    [validPromotion({ minOrderValue: 300000 }), 'Order value must be at least'],
  ])('rejects invalid promotion state', async (promotion, message) => {
    const { service, model } = create();
    model.findOne.mockResolvedValue(promotion);
    await expect(service.validatePromotion('code', 200000, [])).rejects.toThrow(
      message,
    );
  });

  it('enforces provider-specific voucher scope', async () => {
    const { service, model } = create();
    model.findOne.mockResolvedValue(validPromotion({ providerId }));
    await expect(
      service.validatePromotion('code', 200000, [
        new Types.ObjectId().toString(),
      ]),
    ).rejects.toThrow('not applicable');
    await expect(
      service.validatePromotion('code', 200000, [providerId.toString()]),
    ).resolves.toBeDefined();
  });

  it('increments usage atomically', async () => {
    const { service, model } = create();
    model.updateOne.mockResolvedValue(undefined);
    await service.incrementUsage(promotionId);
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: promotionId },
      { $inc: { usedCount: 1 } },
    );
  });

  it('blocks a provider from updating or deleting a platform voucher (providerId = null)', async () => {
    const { service, model } = create();
    model.findById.mockResolvedValue({
      _id: promotionId,
      providerId: null,
      usedCount: 0,
    });

    await expect(
      service.updatePromotion(promotionId.toString(), providerId.toString(), {
        name: 'Hijack platform voucher',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.deletePromotion(promotionId.toString(), providerId.toString()),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(model.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(model.deleteOne).not.toHaveBeenCalled();
  });

  it('archives instead of hard-deleting when voucher has already been used', async () => {
    const { service, model } = create();
    model.findById.mockResolvedValue({
      _id: promotionId,
      providerId,
      usedCount: 3,
    });
    model.findByIdAndUpdate.mockResolvedValue({
      _id: promotionId,
      status: PromotionStatus.Inactive,
    });

    const result = await service.deletePromotion(
      promotionId.toString(),
      providerId.toString(),
    );

    expect(result).toEqual({ action: 'archived' });
    expect(model.findByIdAndUpdate).toHaveBeenCalledWith(
      promotionId,
      { $set: { status: PromotionStatus.Inactive } },
      { new: true },
    );
    expect(model.deleteOne).not.toHaveBeenCalled();
  });

  it('hard-deletes unused voucher and returns deleted action', async () => {
    const { service, model } = create();
    model.findById.mockResolvedValue({
      _id: promotionId,
      providerId,
      usedCount: 0,
    });
    model.deleteOne.mockResolvedValue({ deletedCount: 1 });

    const result = await service.deletePromotion(
      promotionId.toString(),
      providerId.toString(),
    );

    expect(result).toEqual({ action: 'deleted' });
    expect(model.deleteOne).toHaveBeenCalledWith({ _id: promotionId });
  });

  it('strips non-whitelisted fields like usedCount and enforces provider 70% cap on update', async () => {
    const { service, model } = create();
    model.findById.mockResolvedValue({
      _id: promotionId,
      providerId,
      discountType: DiscountType.Percentage,
      discountValue: 20,
      usedCount: 5,
    });
    model.findByIdAndUpdate.mockResolvedValue({
      _id: promotionId,
      status: PromotionStatus.Inactive,
    });

    await expect(
      service.updatePromotion(
        promotionId.toString(),
        providerId.toString(),
        { discountValue: 80 },
        { enforceProviderCap: true },
      ),
    ).rejects.toThrow('70%');

    await service.updatePromotion(
      promotionId.toString(),
      providerId.toString(),
      {
        status: PromotionStatus.Inactive,
        usedCount: 0,
        providerId: null,
      } as any,
      { enforceProviderCap: true },
    );

    expect(model.findByIdAndUpdate).toHaveBeenCalledWith(
      promotionId,
      { $set: { status: PromotionStatus.Inactive } },
      { new: true },
    );
  });

  it('enriches public promotions with shop name and customer redemption usage', async () => {
    const customerId = new Types.ObjectId();
    const shopPromoId = new Types.ObjectId();
    const platformPromoId = new Types.ObjectId();
    const promoRows = [
      {
        _id: platformPromoId,
        code: 'VIBEHUE20',
        providerId: null,
        usageLimit: 100,
        usedCount: 10,
        usageLimitPerUser: 1,
      },
      {
        _id: shopPromoId,
        code: 'SHOP10',
        providerId,
        usageLimit: 20,
        usedCount: 5,
        usageLimitPerUser: 1,
      },
    ];

    const promoModel = {
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnThis(),
        limit: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue(promoRows),
      }),
    };
    const redemptionModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([{ promotionId: platformPromoId }]),
      }),
    };
    const providerModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest
          .fn()
          .mockResolvedValue([{ _id: providerId, businessName: 'Áo Dài Huế Xưa' }]),
      }),
    };

    const service = new PromotionsService(
      promoModel as never,
      redemptionModel as never,
      {} as never,
      providerModel as never,
    );

    const result = await service.getPublicPromotions(
      'SILVER',
      customerId.toString(),
    );

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
      code: 'VIBEHUE20',
      scope: 'PLATFORM',
      providerName: null,
      remainingUses: 90,
      userUsedCount: 1,
      isUsedUpByUser: true,
    });
    expect(result[1]).toMatchObject({
      code: 'SHOP10',
      scope: 'SHOP',
      providerName: 'Áo Dài Huế Xưa',
      remainingUses: 15,
      userUsedCount: 0,
      isUsedUpByUser: false,
    });
  });

  it('filters public provider promotions to active, in-date, non-depleted shop vouchers only', async () => {
    const query = {
      sort: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue([
        { _id: promotionId, code: 'HUESHOP', providerId, usedCount: 1, usageLimit: 10 },
      ]),
    };
    const promoModel = { find: jest.fn().mockReturnValue(query) };
    const providerModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([{ _id: providerId, businessName: 'Tiệm Áo Dài' }]),
      }),
    };
    const service = new PromotionsService(
      promoModel as never,
      {} as never,
      {} as never,
      providerModel as never,
    );

    const rows = await service.getPublicProviderPromotions(providerId.toString());
    const filter = promoModel.find.mock.calls[0][0];

    expect(filter.status).toBe(PromotionStatus.Active);
    expect(filter.providerId.toString()).toBe(providerId.toString());
    expect(filter.$or).toBeDefined();
    expect(rows[0]).toMatchObject({
      code: 'HUESHOP',
      scope: 'SHOP',
      providerName: 'Tiệm Áo Dài',
      remainingUses: 9,
    });
  });

  it('enriches applicable/ineligible vouchers with scope and issuing shop name', async () => {
    const shopA = new Types.ObjectId();
    const shopB = new Types.ObjectId();
    const shopPromo = {
      _id: new Types.ObjectId(),
      code: 'SHOPA10',
      name: 'Ưu đãi Shop A',
      providerId: shopA,
      discountType: DiscountType.Percentage,
      discountValue: 10,
      minOrderValue: 0,
      usedCount: 0,
      usageLimit: 10,
      status: PromotionStatus.Active,
      startDate: new Date(Date.now() - 60_000),
      endDate: new Date(Date.now() + 60_000),
    };

    const promoModel = {
      find: jest.fn().mockReturnValue({
        exec: jest.fn().mockResolvedValue([shopPromo]),
      }),
    };
    const providerModel = {
      find: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockResolvedValue([{ _id: shopA, businessName: 'Áo Dài Cố Đô' }]),
      }),
    };
    const pricingService = {
      calculatePricing: jest.fn().mockReturnValue({
        isValid: false,
        errorReason: 'NO_ELIGIBLE_ITEMS',
        errorMessage: 'Mã giảm giá này chỉ áp dụng cho sản phẩm của cửa hàng phát hành.',
        voucherDiscountTotal: 0,
        platformSubsidyAmount: 0,
        grandTotal: 300000,
      }),
    };

    const service = new PromotionsService(
      promoModel as never,
      {} as never,
      pricingService as never,
      providerModel as never,
    );

    const res = await service.getApplicablePromotions({
      bookingType: 'AODAI_RENTAL',
      items: [
        {
          id: 'item-1',
          productId: new Types.ObjectId().toString(),
          providerId: shopB.toString(),
          itemType: 'PRODUCT',
          unitPrice: 300000,
          quantity: 1,
        },
      ],
    });

    expect(res.applicable).toHaveLength(0);
    expect(res.ineligible).toHaveLength(1);
    expect(res.ineligible[0].promotion).toMatchObject({
      code: 'SHOPA10',
      scope: 'SHOP',
      providerName: 'Áo Dài Cố Đô',
    });
    expect(res.ineligible[0].reason).toContain('Áo Dài Cố Đô');
  });

  describe('anti-spam per-user limit enforcement', () => {
    const makeRedemptionFindChain = (rows: any[]) => ({
      session: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(rows),
    });

    it('allocates sequential unique slots and blocks 3rd use when usageLimitPerUser = 2', async () => {
      const customerId = new Types.ObjectId();
      const promoId = new Types.ObjectId();
      const promoModel = {
        findOneAndUpdate: jest.fn().mockResolvedValue({
          _id: promoId,
          code: 'TAGO20',
          usageLimitPerUser: 2,
          audience: 'ALL',
        }),
        updateOne: jest.fn().mockResolvedValue(undefined),
      };
      const redemptionModel = {
        find: jest
          .fn()
          .mockReturnValueOnce(makeRedemptionFindChain([]))
          .mockReturnValueOnce(
            makeRedemptionFindChain([
              { singleUseKey: `${promoId.toString()}:${customerId.toString()}:slot:1`, status: 'REDEEMED' },
            ]),
          )
          .mockReturnValueOnce(
            makeRedemptionFindChain([
              { singleUseKey: `${promoId.toString()}:${customerId.toString()}:slot:1`, status: 'REDEEMED' },
              { singleUseKey: `${promoId.toString()}:${customerId.toString()}:slot:2`, status: 'RESERVED' },
            ]),
          ),
        create: jest.fn(async (docs: any[]) => docs),
      };

      const service = new PromotionsService(
        promoModel as never,
        redemptionModel as never,
        new VoucherPricingService(),
      );

      // 1st use -> slot 1
      await service.reserveVoucher({
        bookingId: new Types.ObjectId(),
        promotionId: promoId,
        customerId,
        discountAmount: 50000,
      });
      expect(redemptionModel.create.mock.calls[0][0][0].singleUseKey).toBe(
        `${promoId.toString()}:${customerId.toString()}:slot:1`,
      );

      // 2nd use -> slot 2
      await service.reserveVoucher({
        bookingId: new Types.ObjectId(),
        promotionId: promoId,
        customerId,
        discountAmount: 50000,
      });
      expect(redemptionModel.create.mock.calls[1][0][0].singleUseKey).toBe(
        `${promoId.toString()}:${customerId.toString()}:slot:2`,
      );

      // 3rd use -> blocked with ConflictException and rolls back usedCount
      await expect(
        service.reserveVoucher({
          bookingId: new Types.ObjectId(),
          promotionId: promoId,
          customerId,
          discountAmount: 50000,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(promoModel.updateOne).toHaveBeenCalledWith(
        { _id: promoId },
        { $inc: { usedCount: -1 } },
        { session: undefined },
      );
    });

    it('counts legacy null-key redemptions toward usageLimitPerUser = 2', async () => {
      const customerId = new Types.ObjectId();
      const promoId = new Types.ObjectId();
      const promoModel = {
        findOneAndUpdate: jest.fn().mockResolvedValue({
          _id: promoId,
          usageLimitPerUser: 2,
          audience: 'ALL',
        }),
        updateOne: jest.fn().mockResolvedValue(undefined),
      };
      const redemptionModel = {
        find: jest
          .fn()
          .mockReturnValueOnce(
            makeRedemptionFindChain([{ singleUseKey: null, status: 'REDEEMED' }]),
          )
          .mockReturnValueOnce(
            makeRedemptionFindChain([
              { singleUseKey: null, status: 'REDEEMED' },
              {
                singleUseKey: `${promoId.toString()}:${customerId.toString()}:slot:1`,
                status: 'REDEEMED',
              },
            ]),
          ),
        create: jest.fn(async (docs: any[]) => docs),
      };

      const service = new PromotionsService(
        promoModel as never,
        redemptionModel as never,
        new VoucherPricingService(),
      );

      // 1 legacy redemption exists -> 1 more keyed slot allowed (slot:1)
      await service.reserveVoucher({
        bookingId: new Types.ObjectId(),
        promotionId: promoId,
        customerId,
        discountAmount: 50000,
      });
      expect(redemptionModel.create.mock.calls[0][0][0].singleUseKey).toBe(
        `${promoId.toString()}:${customerId.toString()}:slot:1`,
      );

      // Next attempt sees 2 active redemptions -> rejected
      await expect(
        service.reserveVoucher({
          bookingId: new Types.ObjectId(),
          promotionId: promoId,
          customerId,
          discountAmount: 50000,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('enforces singleUseKey on NEW_CUSTOMER voucher even when usageLimitPerUser is null', async () => {
      const customerId = new Types.ObjectId();
      const promoId = new Types.ObjectId();
      const promoModel = {
        findOneAndUpdate: jest.fn().mockResolvedValue({
          _id: promoId,
          audience: 'NEW_CUSTOMER',
          usageLimitPerUser: null,
        }),
        updateOne: jest.fn().mockResolvedValue(undefined),
      };
      const redemptionModel = {
        create: jest.fn(async (docs: any[]) => docs),
      };

      const service = new PromotionsService(
        promoModel as never,
        redemptionModel as never,
        new VoucherPricingService(),
      );

      await service.reserveVoucher({
        bookingId: new Types.ObjectId(),
        promotionId: promoId,
        customerId,
        discountAmount: 50000,
      });

      expect(redemptionModel.create.mock.calls[0][0][0].singleUseKey).toBe(
        `${promoId.toString()}:${customerId.toString()}`,
      );
    });

    it('marks exhausted per-user vouchers ineligible and computes isNewCustomer in getApplicablePromotions', async () => {
      const customerId = new Types.ObjectId();
      const tago20Id = new Types.ObjectId();
      const welcomeId = new Types.ObjectId();
      const promos = [
        {
          _id: tago20Id,
          code: 'TAGO20',
          name: 'Giảm 20%',
          providerId: null,
          discountType: DiscountType.Percentage,
          discountValue: 20,
          maxDiscountAmount: 100000,
          minOrderValue: 100000,
          usageLimit: 500,
          usedCount: 2,
          usageLimitPerUser: 2,
          audience: 'ALL',
          status: PromotionStatus.Active,
          startDate: new Date(Date.now() - 60_000),
          endDate: new Date(Date.now() + 60_000),
        },
        {
          _id: welcomeId,
          code: 'TAGOWELCOME',
          name: 'Chào bạn mới',
          providerId: null,
          discountType: DiscountType.FixedAmount,
          discountValue: 50000,
          minOrderValue: 100000,
          usageLimit: 500,
          usedCount: 0,
          usageLimitPerUser: 1,
          audience: 'NEW_CUSTOMER',
          status: PromotionStatus.Active,
          startDate: new Date(Date.now() - 60_000),
          endDate: new Date(Date.now() + 60_000),
        },
      ];

      const promoModel = {
        find: jest.fn().mockReturnValue({
          exec: jest.fn().mockResolvedValue(promos),
        }),
      };
      const redemptionModel = {
        find: jest.fn().mockReturnValue(
          makeRedemptionFindChain([
            { promotionId: tago20Id },
            { promotionId: tago20Id },
          ]),
        ),
      };
      const bookingModel = {
        countDocuments: jest.fn().mockResolvedValue(0), // brand new customer!
      };

      const service = new PromotionsService(
        promoModel as never,
        redemptionModel as never,
        new VoucherPricingService(),
        undefined,
        bookingModel as never,
      );

      const res = await service.getApplicablePromotions(
        {
          bookingType: 'AODAI_RENTAL',
          items: [
            {
              id: 'item-1',
              productId: new Types.ObjectId().toString(),
              providerId: providerId.toString(),
              itemType: 'PRODUCT',
              unitPrice: 300000,
              quantity: 1,
            },
          ],
        },
        { customerId },
      );

      expect(res.applicable.map((entry) => entry.promotion.code)).toEqual([
        'TAGOWELCOME',
      ]);
      expect(res.ineligible).toHaveLength(1);
      expect(res.ineligible[0].promotion.code).toBe('TAGO20');
      expect(res.ineligible[0].reason).toContain('2/2');
    });

    it('rejects validatePromotion when customer exceeded usageLimitPerUser or is returning on NEW_CUSTOMER voucher', async () => {
      const customerId = new Types.ObjectId();
      const promoId = new Types.ObjectId();
      const promoModel = {
        findOne: jest
          .fn()
          .mockResolvedValueOnce(
            validPromotion({
              _id: promoId,
              usageLimitPerUser: 2,
              audience: 'ALL',
            }),
          )
          .mockResolvedValueOnce(
            validPromotion({
              _id: promoId,
              usageLimitPerUser: 1,
              audience: 'NEW_CUSTOMER',
            }),
          ),
      };
      const redemptionModel = {
        find: jest
          .fn()
          .mockReturnValueOnce(
            makeRedemptionFindChain([
              { singleUseKey: 'slot1', status: 'REDEEMED' },
              { singleUseKey: 'slot2', status: 'REDEEMED' },
            ]),
          )
          .mockReturnValueOnce(makeRedemptionFindChain([])),
      };
      const bookingModel = {
        countDocuments: jest.fn().mockResolvedValue(3), // returning customer
      };

      const service = new PromotionsService(
        promoModel as never,
        redemptionModel as never,
        new VoucherPricingService(),
        undefined,
        bookingModel as never,
      );

      await expect(
        service.validatePromotion(
          'TAGO20',
          300000,
          [providerId.toString()],
          customerId.toString(),
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.validatePromotion(
          'TAGOWELCOME',
          300000,
          [providerId.toString()],
          customerId.toString(),
        ),
      ).rejects.toThrow('khách hàng mới');
    });
  });
});
