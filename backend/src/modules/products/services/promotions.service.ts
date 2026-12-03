import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import {
  Promotion,
  PromotionDocument,
  PromotionStatus,
  DiscountType,
} from '../schemas/promotion.schema';
import {
  PromotionRedemption,
  PromotionRedemptionDocument,
  RedemptionStatus,
} from '../schemas/promotion-redemption.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import { Booking, BookingStatus } from '../../bookings/schemas/booking.schema';
import { VoucherPricingService } from './voucher-pricing.service';
import { GetApplicablePromotionsDto } from '../dto/get-applicable-promotions.dto';

const RETURNING_CUSTOMER_BOOKING_STATUSES = [
  BookingStatus.Confirmed,
  BookingStatus.Completed,
  BookingStatus.DepositPaid,
  BookingStatus.PickupPending,
  BookingStatus.PickedUp,
  BookingStatus.ReturnPending,
  BookingStatus.Returned,
  BookingStatus.InProgress,
  BookingStatus.AwaitingReview,
  BookingStatus.ComboPhotosApproved,
  BookingStatus.Overdue,
];

export interface CreatePromotionDto {
  code: string;
  name: string;
  description?: string | null;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountAmount?: number | null;
  minOrderValue?: number;
  startDate: string;
  endDate: string;
  usageLimit?: number | null;
  usageLimitPerUser?: number | null;
  audience?: 'ALL' | 'NEW_CUSTOMER';
  applicableBookingTypes?: string[];
  requiredTiers?: string[];
  status?: PromotionStatus.Active | PromotionStatus.Inactive;
}

export type UpdatePromotionInput = Partial<CreatePromotionDto>;

@Injectable()
export class PromotionsService {
  constructor(
    @InjectModel(Promotion.name)
    private readonly promotionModel: Model<Promotion>,
    @InjectModel(PromotionRedemption.name)
    private readonly redemptionModel: Model<PromotionRedemption>,
    private readonly voucherPricingService: VoucherPricingService,
    @Optional()
    @InjectModel(Provider.name)
    private readonly providerModel?: Model<Provider>,
    @Optional()
    @InjectModel(Booking.name)
    private readonly bookingModel?: Model<Booking>,
  ) {}

  private getEffectiveUsageLimitPerUser(promo: {
    usageLimitPerUser?: number | null;
    audience?: string;
  }): number | null {
    const rawLimit =
      promo.usageLimitPerUser !== null && promo.usageLimitPerUser !== undefined
        ? Number(promo.usageLimitPerUser)
        : null;
    if (promo.audience === 'NEW_CUSTOMER') {
      return rawLimit !== null && rawLimit > 0 ? Math.min(rawLimit, 1) : 1;
    }
    return rawLimit !== null && rawLimit > 0 ? rawLimit : null;
  }

  private async isCustomerNew(customerId: Types.ObjectId): Promise<boolean> {
    if (
      !this.bookingModel ||
      typeof this.bookingModel.countDocuments !== 'function'
    ) {
      return false;
    }
    const existingCount = await this.bookingModel.countDocuments({
      customerId,
      status: { $in: RETURNING_CUSTOMER_BOOKING_STATUSES },
    });
    return existingCount === 0;
  }

  private async findActiveUserRedemptions(
    promotionId: Types.ObjectId,
    customerId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<Array<{ singleUseKey?: string | null; status?: string }>> {
    if (
      !this.redemptionModel ||
      typeof this.redemptionModel.find !== 'function'
    ) {
      return [];
    }
    const query: any = this.redemptionModel.find({
      promotionId,
      customerId,
      status: {
        $in: [RedemptionStatus.Reserved, RedemptionStatus.Redeemed],
      },
    });
    if (session && typeof query?.session === 'function') {
      query.session(session);
    }
    if (typeof query?.select === 'function') {
      query.select('singleUseKey status');
    }
    const rows =
      typeof query?.lean === 'function' ? await query.lean() : await query;
    return Array.isArray(rows) ? rows : [];
  }

  private validatePromotionRules(
    dto: Partial<CreatePromotionDto>,
    existing?: Partial<Promotion> | null,
    enforceProviderCap = false,
  ): void {
    const effectiveDiscountType = dto.discountType ?? existing?.discountType;
    const effectiveDiscountValue =
      dto.discountValue !== undefined
        ? dto.discountValue
        : existing?.discountValue;

    if (
      effectiveDiscountType === DiscountType.Percentage ||
      effectiveDiscountType === ('PERCENTAGE' as any)
    ) {
      if (effectiveDiscountValue !== undefined) {
        if (effectiveDiscountValue <= 0 || effectiveDiscountValue > 100) {
          throw new BadRequestException(
            'Phần trăm giảm giá phải lớn hơn 0 và không quá 100%.',
          );
        }
        if (enforceProviderCap && effectiveDiscountValue > 70) {
          throw new BadRequestException(
            'Mức chiết khấu theo phần trăm tối đa là 70%.',
          );
        }
      }
    } else if (
      dto.discountValue !== undefined &&
      dto.discountValue <= 0
    ) {
      throw new BadRequestException('Giá trị giảm giá phải lớn hơn 0.');
    }

    const effectiveStart = dto.startDate
      ? new Date(dto.startDate)
      : existing?.startDate
        ? new Date(existing.startDate)
        : null;
    const effectiveEnd = dto.endDate
      ? new Date(dto.endDate)
      : existing?.endDate
        ? new Date(existing.endDate)
        : null;

    if (effectiveStart && effectiveEnd) {
      if (effectiveEnd <= effectiveStart) {
        throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu.');
      }
    }
  }

  private async enrichPromotions(
    promos: any[],
    customerId?: Types.ObjectId,
  ): Promise<any[]> {
    if (!Array.isArray(promos) || promos.length === 0) {
      return [];
    }

    const plainList = promos.map((p) =>
      typeof p?.toObject === 'function' ? p.toObject() : { ...p },
    );

    // 1. Batched provider businessName resolution (avoids N+1 and keeps lean mocks safe)
    const providerIdSet = new Set<string>();
    for (const p of plainList) {
      if (p.providerId) {
        providerIdSet.add(p.providerId.toString());
      }
    }

    const providerNameMap = new Map<string, string>();
    if (
      providerIdSet.size > 0 &&
      this.providerModel &&
      typeof this.providerModel.find === 'function'
    ) {
      const validIds = Array.from(providerIdSet)
        .filter((id) => Types.ObjectId.isValid(id))
        .map((id) => new Types.ObjectId(id));
      if (validIds.length > 0) {
        const providers = await this.providerModel
          .find({ _id: { $in: validIds } })
          .select('businessName')
          .lean();
        for (const prov of providers) {
          providerNameMap.set(
            prov._id.toString(),
            (prov as any).businessName || 'Cửa hàng đối tác',
          );
        }
      }
    }

    // 2. Optional batched redemption count for logged-in customer
    const userUsedMap = new Map<string, number>();
    if (
      customerId &&
      this.redemptionModel &&
      typeof this.redemptionModel.find === 'function'
    ) {
      const promoIds = plainList
        .map((p) => p._id)
        .filter((id) => id && Types.ObjectId.isValid(id.toString()))
        .map((id) => new Types.ObjectId(id.toString()));

      if (promoIds.length > 0) {
        const redemptions = await this.redemptionModel
          .find({
            customerId,
            promotionId: { $in: promoIds },
            status: {
              $in: [RedemptionStatus.Reserved, RedemptionStatus.Redeemed],
            },
          })
          .select('promotionId')
          .lean();

        for (const r of redemptions) {
          const key = r.promotionId?.toString();
          if (key) {
            userUsedMap.set(key, (userUsedMap.get(key) || 0) + 1);
          }
        }
      }
    }

    return plainList.map((p) => {
      const pidStr = p.providerId ? p.providerId.toString() : null;
      const scope: 'PLATFORM' | 'SHOP' = pidStr ? 'SHOP' : 'PLATFORM';
      const usageLimit =
        p.usageLimit !== null && p.usageLimit !== undefined
          ? Number(p.usageLimit)
          : null;
      const usedCount = Number(p.usedCount || 0);
      const remainingUses =
        usageLimit !== null ? Math.max(0, usageLimit - usedCount) : null;
      const promoIdStr = p._id ? p._id.toString() : '';
      const userUsedCount = customerId
        ? userUsedMap.get(promoIdStr) || 0
        : undefined;
      const usageLimitPerUser = this.getEffectiveUsageLimitPerUser(p);
      const isUsedUpByUser =
        customerId && usageLimitPerUser !== null
          ? (userUsedCount || 0) >= usageLimitPerUser
          : false;

      return {
        ...p,
        scope,
        providerName: pidStr
          ? providerNameMap.get(pidStr) || 'Cửa hàng đối tác'
          : null,
        remainingUses,
        ...(customerId ? { userUsedCount, isUsedUpByUser } : {}),
      };
    });
  }

  async createPromotion(
    providerIdStr: string | null,
    dto: CreatePromotionDto,
  ): Promise<PromotionDocument> {
    this.validatePromotionRules(dto, null, false);

    const providerId = providerIdStr ? new Types.ObjectId(providerIdStr) : null;
    const existing = await this.promotionModel.findOne({
      code: dto.code.toUpperCase().trim(),
    });
    if (existing) {
      throw new BadRequestException('Mã voucher đã tồn tại.');
    }

    return this.promotionModel.create({
      ...dto,
      code: dto.code.toUpperCase().trim(),
      providerId,
      minOrderValue: dto.minOrderValue ?? 0,
      status: dto.status ?? PromotionStatus.Active,
      usedCount: 0,
      startDate: new Date(dto.startDate),
      endDate: new Date(dto.endDate),
    });
  }

  async getAllPromotions(): Promise<any[]> {
    const cursor = this.promotionModel.find().sort({ createdAt: -1 });
    const rows =
      typeof (cursor as any).lean === 'function'
        ? await (cursor as any).lean()
        : await cursor;
    return this.enrichPromotions(rows);
  }

  async getProviderPromotions(
    providerIdStr: string,
  ): Promise<PromotionDocument[]> {
    const providerId = new Types.ObjectId(providerIdStr);
    return this.promotionModel.find({ providerId }).sort({ createdAt: -1 });
  }

  async getPublicProviderPromotions(
    providerIdStr: string,
    customerIdStr?: string,
  ): Promise<any[]> {
    if (!Types.ObjectId.isValid(providerIdStr)) {
      return [];
    }
    const now = new Date();
    const providerId = new Types.ObjectId(providerIdStr);
    const cursor = this.promotionModel
      .find({
        providerId,
        status: PromotionStatus.Active,
        startDate: { $lte: now },
        endDate: { $gte: now },
        $or: [
          { usageLimit: null },
          { usageLimit: { $exists: false } },
          { $expr: { $lt: ['$usedCount', '$usageLimit'] } },
        ],
      })
      .sort({ discountValue: -1, createdAt: -1 });
    const rows =
      typeof (cursor as any).lean === 'function'
        ? await (cursor as any).lean()
        : await cursor;
    const customerObjId =
      customerIdStr && Types.ObjectId.isValid(customerIdStr)
        ? new Types.ObjectId(customerIdStr)
        : undefined;
    return this.enrichPromotions(rows, customerObjId);
  }

  async findByCode(code: string): Promise<PromotionDocument | null> {
    return this.promotionModel.findOne({ code: code.toUpperCase().trim() });
  }

  async getPublicPromotions(
    tier?: string,
    customerIdStr?: string,
  ): Promise<any[]> {
    const now = new Date();
    const query: any = {
      status: PromotionStatus.Active,
      startDate: { $lte: now },
      endDate: { $gte: now },
      $and: [
        {
          $or: [
            { usageLimit: null },
            { usageLimit: { $exists: false } },
            { $expr: { $lt: ['$usedCount', '$usageLimit'] } },
          ],
        },
      ],
    };
    if (tier) {
      const upperTier = tier.toUpperCase();
      query.$or = [
        { requiredTiers: { $exists: false } },
        { requiredTiers: { $size: 0 } },
        { requiredTiers: upperTier },
      ];
    }
    const rows = await this.promotionModel
      .find(query)
      .sort({ discountValue: -1, createdAt: -1 })
      .limit(10)
      .lean();

    const customerObjId =
      customerIdStr && Types.ObjectId.isValid(customerIdStr)
        ? new Types.ObjectId(customerIdStr)
        : undefined;

    return this.enrichPromotions(rows, customerObjId);
  }

  async deletePromotion(
    promotionIdStr: string,
    providerIdStr?: string,
  ): Promise<{ action: 'deleted' | 'archived' }> {
    const promotionId = new Types.ObjectId(promotionIdStr);
    const existing = await this.promotionModel.findById(promotionId);
    if (!existing) {
      throw new NotFoundException('Voucher not found');
    }

    if (
      providerIdStr &&
      (!existing.providerId || existing.providerId.toString() !== providerIdStr)
    ) {
      throw new ForbiddenException(
        'Bạn không có quyền xóa voucher của hệ thống hoặc đối tác khác.',
      );
    }

    if ((existing.usedCount || 0) > 0) {
      await this.promotionModel.findByIdAndUpdate(
        promotionId,
        { $set: { status: PromotionStatus.Inactive } },
        { new: true },
      );
      return { action: 'archived' };
    }

    await this.promotionModel.deleteOne({ _id: promotionId });
    return { action: 'deleted' };
  }

  async updatePromotion(
    promotionIdStr: string,
    providerIdStr: string | undefined,
    dto: UpdatePromotionInput,
    options?: { enforceProviderCap?: boolean },
  ): Promise<PromotionDocument> {
    const promotionId = new Types.ObjectId(promotionIdStr);
    const existing = await this.promotionModel.findById(promotionId);
    if (!existing) {
      throw new NotFoundException('Voucher not found');
    }

    if (
      providerIdStr &&
      (!existing.providerId || existing.providerId.toString() !== providerIdStr)
    ) {
      throw new ForbiddenException(
        'Bạn không có quyền chỉnh sửa voucher của hệ thống hoặc đối tác khác.',
      );
    }

    this.validatePromotionRules(
      dto,
      existing,
      Boolean(options?.enforceProviderCap && providerIdStr),
    );

    if (dto.usageLimit !== undefined && dto.usageLimit !== null) {
      if (dto.usageLimit < (existing.usedCount || 0)) {
        throw new BadRequestException(
          `Giới hạn sử dụng (${dto.usageLimit}) không được nhỏ hơn số lượt đã dùng (${existing.usedCount}).`,
        );
      }
    }

    const allowedKeys: Array<keyof UpdatePromotionInput> = [
      'code',
      'name',
      'description',
      'discountType',
      'discountValue',
      'maxDiscountAmount',
      'minOrderValue',
      'usageLimit',
      'startDate',
      'endDate',
      'usageLimitPerUser',
      'audience',
      'applicableBookingTypes',
      'requiredTiers',
      'status',
    ];

    const updateData: Record<string, any> = {};
    for (const key of allowedKeys) {
      if (dto[key] !== undefined) {
        updateData[key] = dto[key];
      }
    }

    if (dto.code) {
      const normalizedCode = dto.code.toUpperCase().trim();
      const duplicate = await this.promotionModel.findOne({
        code: normalizedCode,
        _id: { $ne: promotionId },
      });
      if (duplicate) {
        throw new BadRequestException('Mã voucher đã tồn tại.');
      }
      updateData.code = normalizedCode;
    }
    if (dto.startDate) {
      updateData.startDate = new Date(dto.startDate);
    }
    if (dto.endDate) {
      updateData.endDate = new Date(dto.endDate);
    }

    const updated = await this.promotionModel.findByIdAndUpdate(
      promotionId,
      { $set: updateData },
      { new: true },
    );

    return updated!;
  }

  async validatePromotion(
    code: string,
    orderValue: number,
    providerIdsStr: string[],
    customerIdStr?: string,
  ): Promise<PromotionDocument> {
    const promotion = await this.promotionModel.findOne({
      code: code.toUpperCase().trim(),
    });
    if (!promotion) {
      throw new NotFoundException('Voucher code not found');
    }

    if (promotion.status !== PromotionStatus.Active) {
      throw new BadRequestException('Voucher is inactive');
    }

    const now = new Date();
    if (now < promotion.startDate) {
      throw new BadRequestException('Voucher is not active yet');
    }
    if (now > promotion.endDate) {
      throw new BadRequestException('Voucher has expired');
    }

    if (
      promotion.usageLimit !== null &&
      promotion.usageLimit !== undefined &&
      promotion.usedCount >= promotion.usageLimit
    ) {
      throw new BadRequestException('Voucher usage limit reached');
    }

    if (orderValue < promotion.minOrderValue) {
      throw new BadRequestException(
        `Order value must be at least ${promotion.minOrderValue.toLocaleString()}đ to use this voucher`,
      );
    }

    // If it's a provider-specific voucher, make sure at least one of the items matches this provider
    if (promotion.providerId) {
      const match = providerIdsStr.some((id) =>
        promotion.providerId?.equals(new Types.ObjectId(id)),
      );
      if (!match) {
        throw new BadRequestException(
          'This voucher is not applicable for these service providers',
        );
      }
    }

    if (customerIdStr && Types.ObjectId.isValid(customerIdStr)) {
      const customerObjId = new Types.ObjectId(customerIdStr);
      const effectivePerUserLimit =
        this.getEffectiveUsageLimitPerUser(promotion);

      if (effectivePerUserLimit !== null) {
        const activeRedemptions = await this.findActiveUserRedemptions(
          promotion._id,
          customerObjId,
        );
        if (activeRedemptions.length >= effectivePerUserLimit) {
          throw new BadRequestException(
            effectivePerUserLimit > 1
              ? `Bạn đã sử dụng hết ${activeRedemptions.length}/${effectivePerUserLimit} lượt áp dụng mã khuyến mãi này.`
              : 'Bạn đã sử dụng hoặc đang giữ chỗ mã khuyến mãi này rồi.',
          );
        }
      }

      if (promotion.audience === 'NEW_CUSTOMER' && this.bookingModel) {
        const isNew = await this.isCustomerNew(customerObjId);
        if (!isNew) {
          throw new BadRequestException(
            'Mã khuyến mãi chỉ dành cho khách hàng mới đặt đơn lần đầu.',
          );
        }
      }
    }

    return promotion;
  }

  async incrementUsage(promotionId: Types.ObjectId): Promise<void> {
    await this.promotionModel.updateOne(
      { _id: promotionId },
      { $inc: { usedCount: 1 } },
    );
  }

  async reserveVoucher(
    params: {
      bookingId: Types.ObjectId;
      promotionId: Types.ObjectId;
      customerId: Types.ObjectId;
      discountAmount: number;
      holdDurationMinutes?: number;
    },
    session?: ClientSession,
  ): Promise<PromotionRedemptionDocument> {
    const now = new Date();
    // 1. Atomic conditional increment of usedCount
    const promo = await this.promotionModel.findOneAndUpdate(
      {
        _id: params.promotionId,
        status: PromotionStatus.Active,
        startDate: { $lte: now },
        endDate: { $gte: now },
        $or: [
          { usageLimit: null },
          { usageLimit: { $exists: false } },
          { $expr: { $lt: ['$usedCount', '$usageLimit'] } },
        ],
      },
      { $inc: { usedCount: 1 } },
      { new: true, session },
    );

    if (!promo) {
      throw new ConflictException(
        'Mã khuyến mãi đã hết lượt sử dụng hoặc không còn hiệu lực.',
      );
    }

    const rollbackUsage = async () => {
      await this.promotionModel.updateOne(
        { _id: promo._id },
        { $inc: { usedCount: -1 } },
        { session },
      );
    };

    const effectivePerUserLimit = this.getEffectiveUsageLimitPerUser(promo);
    let singleUseKey: string | null = null;

    if (effectivePerUserLimit === 1) {
      singleUseKey = `${promo._id.toString()}:${params.customerId.toString()}`;
    } else if (effectivePerUserLimit !== null && effectivePerUserLimit > 1) {
      const activeRedemptions = await this.findActiveUserRedemptions(
        promo._id,
        params.customerId,
        session,
      );

      if (activeRedemptions.length >= effectivePerUserLimit) {
        await rollbackUsage();
        throw new ConflictException(
          `Bạn đã sử dụng hết lượt cho mã khuyến mãi này (tối đa ${effectivePerUserLimit} lượt/tài khoản).`,
        );
      }

      const legacyNullCount = activeRedemptions.filter(
        (r) => !r.singleUseKey,
      ).length;
      const occupiedKeys = new Set(
        activeRedemptions
          .map((r) => r.singleUseKey)
          .filter((key): key is string => Boolean(key)),
      );
      const maxKeyedSlots = Math.max(
        0,
        effectivePerUserLimit - legacyNullCount,
      );

      for (let slot = 1; slot <= maxKeyedSlots; slot++) {
        const candidateKey = `${promo._id.toString()}:${params.customerId.toString()}:slot:${slot}`;
        if (!occupiedKeys.has(candidateKey)) {
          singleUseKey = candidateKey;
          break;
        }
      }

      if (!singleUseKey) {
        await rollbackUsage();
        throw new ConflictException(
          `Bạn đã sử dụng hết lượt cho mã khuyến mãi này (tối đa ${effectivePerUserLimit} lượt/tài khoản).`,
        );
      }
    }

    const expiresAt = new Date(
      Date.now() + (params.holdDurationMinutes || 15) * 60 * 1000,
    );

    try {
      const [redemption] = await this.redemptionModel.create(
        [
          {
            bookingId: params.bookingId,
            promotionId: promo._id,
            customerId: params.customerId,
            singleUseKey,
            status: RedemptionStatus.Reserved,
            discountAmount: params.discountAmount,
            expiresAt,
            reservedAt: now,
          },
        ],
        { session },
      );
      return redemption;
    } catch (err: any) {
      // Rollback usedCount if duplicate key (e.g. singleUseKey race condition)
      await rollbackUsage();
      if (err.code === 11000) {
        throw new ConflictException(
          'Bạn đã sử dụng hoặc đang giữ chỗ mã khuyến mãi này ở một đơn hàng khác.',
        );
      }
      throw err;
    }
  }

  async releaseVoucher(
    bookingId: Types.ObjectId | string,
    optionsOrSession?: { fullRefund?: boolean } | ClientSession,
    maybeSession?: ClientSession,
  ): Promise<PromotionRedemptionDocument | null> {
    const bookingObjId =
      typeof bookingId === 'string' ? new Types.ObjectId(bookingId) : bookingId;

    let isFullRefund = true;
    let session: ClientSession | undefined = maybeSession;

    if (
      optionsOrSession &&
      typeof (optionsOrSession as any).startTransaction === 'function'
    ) {
      session = optionsOrSession as ClientSession;
    } else if (optionsOrSession && typeof optionsOrSession === 'object') {
      const opts = optionsOrSession as { fullRefund?: boolean };
      if (opts.fullRefund !== undefined) {
        isFullRefund = opts.fullRefund;
      }
    }

    // 1. Nếu đang ở trạng thái Reserved: luôn nhả voucher và giảm usedCount
    const reservedRedemption = await this.redemptionModel.findOneAndUpdate(
      { bookingId: bookingObjId, status: RedemptionStatus.Reserved },
      {
        $set: { status: RedemptionStatus.Released, releasedAt: new Date() },
        $unset: { singleUseKey: 1 },
      },
      { new: true, session },
    );

    if (reservedRedemption) {
      await this.promotionModel.updateOne(
        { _id: reservedRedemption.promotionId },
        { $inc: { usedCount: -1 } },
        { session },
      );
      return reservedRedemption;
    }

    // 2. Nếu đã Redeemed (đã thanh toán rồi hủy đơn):
    if (isFullRefund) {
      // Khách được hoàn tiền 100% -> Nhả lại voucher (chuyển sang Refunded, xóa singleUseKey để dùng lại, giảm usedCount)
      const redeemedRedemption = await this.redemptionModel.findOneAndUpdate(
        { bookingId: bookingObjId, status: RedemptionStatus.Redeemed },
        {
          $set: { status: RedemptionStatus.Refunded, refundedAt: new Date() },
          $unset: { singleUseKey: 1 },
        },
        { new: true, session },
      );

      if (redeemedRedemption) {
        await this.promotionModel.updateOne(
          { _id: redeemedRedemption.promotionId },
          { $inc: { usedCount: -1 } },
          { session },
        );
        return redeemedRedemption;
      }
    }

    return null;
  }

  async redeemVoucher(
    bookingId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<PromotionRedemptionDocument | null> {
    const bookingObjId =
      typeof bookingId === 'string' ? new Types.ObjectId(bookingId) : bookingId;
    return this.redemptionModel.findOneAndUpdate(
      { bookingId: bookingObjId, status: RedemptionStatus.Reserved },
      {
        $set: { status: RedemptionStatus.Redeemed, redeemedAt: new Date() },
      },
      { new: true, session },
    );
  }

  async findRedemptionByBooking(
    bookingId: Types.ObjectId | string,
    session?: ClientSession,
  ): Promise<PromotionRedemptionDocument | null> {
    const bookingObjId =
      typeof bookingId === 'string' ? new Types.ObjectId(bookingId) : bookingId;
    return this.redemptionModel
      .findOne({ bookingId: bookingObjId })
      .session(session || null);
  }

  async getApplicablePromotions(
    dto: GetApplicablePromotionsDto,
    userContext?: { customerId?: Types.ObjectId; isNewCustomer?: boolean },
  ): Promise<{
    applicable: Array<{
      promotion: any;
      discountAmount: number;
      platformSubsidyAmount: number;
      finalGrandTotal: number;
      isBestDeal: boolean;
    }>;
    ineligible: Array<{
      promotion: any;
      reason: string;
    }>;
  }> {
    const now = new Date();
    const activePromotions = await this.promotionModel
      .find({
        status: PromotionStatus.Active,
        startDate: { $lte: now },
        endDate: { $gte: now },
      })
      .exec();

    const customerObjId = userContext?.customerId
      ? typeof userContext.customerId === 'string'
        ? Types.ObjectId.isValid(userContext.customerId)
          ? new Types.ObjectId(userContext.customerId)
          : undefined
        : userContext.customerId
      : undefined;

    const resolvedIsNewCustomer =
      userContext?.isNewCustomer !== undefined
        ? userContext.isNewCustomer
        : customerObjId && this.bookingModel
          ? await this.isCustomerNew(customerObjId)
          : undefined;

    const effectiveUserContext =
      userContext || customerObjId || resolvedIsNewCustomer !== undefined
        ? {
            ...userContext,
            ...(customerObjId ? { customerId: customerObjId } : {}),
            ...(resolvedIsNewCustomer !== undefined
              ? { isNewCustomer: resolvedIsNewCustomer }
              : {}),
          }
        : undefined;

    const enrichedPromotions = await this.enrichPromotions(
      activePromotions,
      customerObjId,
    );

    const applicableList: Array<{
      promotion: any;
      discountAmount: number;
      platformSubsidyAmount: number;
      finalGrandTotal: number;
      isBestDeal: boolean;
    }> = [];

    const ineligibleList: Array<{
      promotion: any;
      reason: string;
    }> = [];

    for (const promo of enrichedPromotions) {
      if (promo.usageLimit && promo.usedCount >= promo.usageLimit) {
        ineligibleList.push({
          promotion: promo,
          reason: 'Mã khuyến mãi đã hết lượt sử dụng',
        });
        continue;
      }

      if (promo.isUsedUpByUser) {
        const perUserLimit = this.getEffectiveUsageLimitPerUser(promo);
        ineligibleList.push({
          promotion: promo,
          reason:
            perUserLimit && perUserLimit > 1
              ? `Bạn đã sử dụng hết ${promo.userUsedCount}/${perUserLimit} lượt áp dụng mã này`
              : 'Bạn đã sử dụng hoặc đang giữ chỗ mã khuyến mãi này rồi',
        });
        continue;
      }

      const pricingResult = this.voucherPricingService.calculatePricing({
        bookingType:
          (dto.bookingType as 'AODAI_RENTAL' | 'PHOTOGRAPHY' | 'COMBO') ||
          'AODAI_RENTAL',
        items: dto.items.map((item, idx) => ({
          id: item.id || `item_${idx}`,
          productId: item.productId,
          photographyPackageId: item.photographyPackageId,
          providerId: item.providerId ?? '',
          itemType: item.itemType,
          unitPrice: item.unitPrice,
          quantity: item.quantity,
          depositAmount: item.depositAmount || 0,
          comboDiscountAmount: item.comboDiscountAmount || 0,
        })),
        promotion: promo,
        userContext: effectiveUserContext,
        travelFee: dto.travelFee || 0,
        serviceFee: dto.serviceFee || 0,
      });

      if (pricingResult.isValid && pricingResult.voucherDiscountTotal > 0) {
        applicableList.push({
          promotion: promo,
          discountAmount: pricingResult.voucherDiscountTotal,
          platformSubsidyAmount: pricingResult.platformSubsidyAmount,
          finalGrandTotal: pricingResult.grandTotal,
          isBestDeal: false,
        });
      } else {
        const shopSpecificReason =
          pricingResult.errorReason === 'NO_ELIGIBLE_ITEMS' &&
          promo.scope === 'SHOP' &&
          promo.providerName
            ? `Mã giảm giá này chỉ áp dụng cho sản phẩm của cửa hàng ${promo.providerName}.`
            : pricingResult.errorMessage ||
              'Không đủ điều kiện áp dụng cho đơn hàng này';

        ineligibleList.push({
          promotion: promo,
          reason: shopSpecificReason,
        });
      }
    }

    // Sort applicable promotions descending by discountAmount
    applicableList.sort((a, b) => b.discountAmount - a.discountAmount);
    if (applicableList.length > 0) {
      applicableList[0].isBestDeal = true;
    }

    return {
      applicable: applicableList,
      ineligible: ineligibleList,
    };
  }
}
