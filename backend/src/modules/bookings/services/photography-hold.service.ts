import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import {
  Booking,
  BookingStatus,
  BookingType,
  PaymentStatus as BookingPaymentStatus,
} from '../schemas/booking.schema';
import { BookingItem, BookingItemType } from '../schemas/booking-item.schema';
import { createRentalFulfillment } from '../schemas/rental-fulfillment.types';
import {
  BookingSchedule,
  BookingScheduleStatus,
  BookingScheduleType,
} from '../schemas/booking-schedule.schema';
import { ProviderScheduleLock } from '../schemas/provider-schedule-lock.schema';
import { CreatePhotographyHoldDto } from '../dto/create-photography-hold.dto';
import {
  PackageStatus,
  PhotographyPackage,
} from '../../products/schemas/photography-package.schema';
import {
  Product,
  ProductModerationStatus,
  ProductStatus,
} from '../../products/schemas/product.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import {
  ConditionStatus,
  InventoryItem,
  InventoryItemStatus,
} from '../../products/schemas/inventory-item.schema';
import {
  InventoryReservation,
  ReservationStatus,
} from '../../products/schemas/inventory-reservation.schema';
import {
  PriceTargetType,
  PriceVersion,
} from '../../products/schemas/price-version.schema';
import {
  calculatePhotographyQuote,
  PhotographyPricingPolicyError,
} from '../../photographers/services/photography-quote.pricing';
import { PhotographyQuoteService } from '../../photographers/services/photography-quote.service';
import {
  ComboAoDaiHoldItemDto,
  CreatePhotographyComboHoldDto,
} from '../dto/create-photography-combo-hold.dto';
import { PromotionsService } from '../../products/services/promotions.service';
import { VoucherPricingService } from '../../products/services/voucher-pricing.service';
import { DiscountCampaignService } from '../../products/services/discount-campaign.service';
import { applyCampaignToRate, countRentalDays, toVnDayKey } from '../../products/utils/campaign-pricing.util';
import {
  ComboPromotion,
  ComboPromotionStatus,
} from '../../products/schemas/combo-promotion.schema';
import {
  AodaiScheduleResolverService,
  parseClockToMinutes,
  toScheduleDateKey,
  validateRentalAgainstSchedule,
} from '../../products/services/aodai-schedule-resolver.service';
import { PolicyResolverService } from '../../system-policies/services/policy-resolver.service';
import { PromotionDocument } from '../../products/schemas/promotion.schema';
import {
  StaffAvailabilityService,
  type StaffAssignmentDecision,
  toIctMinutes,
} from './staff-availability.service';
import { bumpProviderAvailabilityVersion } from './provider-availability-version';

const BUSINESS_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const MAX_TRANSACTION_RETRIES = 3;

type HoldSession = {
  clientId: string;
  startsAt: Date;
  endsAt: Date;
  providerLocalDate: string;
  durationMinutes: number;
  locationAddress?: string;
  locationLatitude?: number;
  locationLongitude?: number;
};

type LockKey = { providerId: Types.ObjectId; providerLocalDate: string };

type PhotographyPackageWithId = PhotographyPackage & { _id: Types.ObjectId };

type ComboAoDaiReservation = {
  product: Product & { _id: Types.ObjectId };
  inventoryItemIds: Types.ObjectId[];
  rentalFrom: Date;
  rentalTo: Date;
  quantity: number;
  unitPrice: number;
  depositAmount: number;
  selectedSize: string;
  selectedColor: string;
  pickupReturnLocationSnapshot: {
    address: string;
    ward?: string | null;
    district?: string | null;
    city?: string | null;
    geo: { type: 'Point'; coordinates: [number, number] } | null;
  };
};

@Injectable()
export class PhotographyHoldService {
  constructor(
    @InjectModel(Booking.name) private readonly bookingModel: Model<Booking>,
    @InjectModel(BookingItem.name)
    private readonly bookingItemModel: Model<BookingItem>,
    @InjectModel(BookingSchedule.name)
    private readonly bookingScheduleModel: Model<BookingSchedule>,
    @InjectModel(ProviderScheduleLock.name)
    private readonly scheduleLockModel: Model<ProviderScheduleLock>,
    @InjectModel(PhotographyPackage.name)
    private readonly packageModel: Model<PhotographyPackage>,
    @InjectModel(PriceVersion.name)
    private readonly priceVersionModel: Model<PriceVersion>,
    @InjectModel(Provider.name) private readonly providerModel: Model<Provider>,
    @InjectModel(Product.name) private readonly productModel: Model<Product>,
    @InjectModel(InventoryItem.name)
    private readonly inventoryItemModel: Model<InventoryItem>,
    @InjectModel(InventoryReservation.name)
    private readonly inventoryReservationModel: Model<InventoryReservation>,
    @Inject(forwardRef(() => PhotographyQuoteService))
    private readonly quoteService: PhotographyQuoteService,
    private readonly promotionsService: PromotionsService,
    private readonly voucherPricingService: VoucherPricingService,
    private readonly discountCampaignService: DiscountCampaignService,
    @Optional()
    private readonly staffAvailabilityService?: StaffAvailabilityService,
    @Optional()
    private readonly scheduleResolver?: AodaiScheduleResolverService,
    @Optional()
    @InjectModel(ComboPromotion.name)
    private readonly comboPromotionModel?: Model<ComboPromotion>,
    @Optional()
    private readonly policyResolverService?: PolicyResolverService,
  ) {}

  private async getHoldDurationMs(): Promise<number> {
    const policy = this.policyResolverService
      ? await this.policyResolverService.getBookingHoldPolicy().catch(() => null)
      : null;
    return (policy?.holdMinutes ?? 15) * 60 * 1000;
  }

  async createHold(
    customerIdValue: string,
    dto: CreatePhotographyHoldDto,
    idempotencyKey: string,
  ) {
    if (!Types.ObjectId.isValid(customerIdValue)) {
      throw new BadRequestException('Tài khoản đặt lịch không hợp lệ.');
    }
    if (!Types.ObjectId.isValid(dto.packageId)) {
      throw new BadRequestException('Gói chụp không hợp lệ.');
    }
    if (idempotencyKey.length > 160) {
      throw new BadRequestException('Idempotency-Key tối đa 160 ký tự.');
    }

    const customerId = new Types.ObjectId(customerIdValue);
    const existing = await this.bookingModel
      .findOne({ customerId, holdIdempotencyKey: idempotencyKey })
      .exec();
    if (existing) return this.toHoldResponse(existing);

    const packagePreview = await this.packageModel.findOne({
      _id: new Types.ObjectId(dto.packageId),
      status: PackageStatus.Active,
      moderationStatus: ProductModerationStatus.Approved,
    });
    if (!packagePreview) {
      throw new NotFoundException('Không tìm thấy gói chụp đang hoạt động.');
    }

    // The preflight checks working hours, blocked days and existing legacy data.
    // The transaction below repeats the security-critical overlap check after lock.
    const preflight = await this.quoteService.quote(
      packagePreview.providerId.toString(),
      dto,
    );
    if (!preflight.valid) {
      throw new BadRequestException({
        message: 'Một hoặc nhiều buổi chụp không thể giữ lịch.',
        errors: preflight.errors,
      });
    }

    const sessions = this.toHoldSessions(dto);
    return this.withTransactionRetry((session) =>
      this.createHoldInTransaction(
        customerId,
        dto,
        idempotencyKey,
        sessions,
        session,
      ),
    );
  }

  /**
   * Creates one atomic hold for the photoshoot and every selected Ao Dai item.
   * No reservation is persisted unless every resource can be held.
   */
  async createComboHold(
    customerIdValue: string,
    dto: CreatePhotographyComboHoldDto,
    idempotencyKey: string,
  ) {
    if (!Types.ObjectId.isValid(customerIdValue)) {
      throw new BadRequestException('Tài khoản đặt lịch không hợp lệ.');
    }
    if (!Types.ObjectId.isValid(dto.packageId)) {
      throw new BadRequestException('Gói chụp không hợp lệ.');
    }
    if (idempotencyKey.length > 160) {
      throw new BadRequestException('Idempotency-Key tối đa 160 ký tự.');
    }

    const customerId = new Types.ObjectId(customerIdValue);
    const existing = await this.bookingModel
      .findOne({ customerId, holdIdempotencyKey: idempotencyKey })
      .exec();
    if (existing) return this.toComboHoldResponse(existing);

    const packagePreview = await this.packageModel.findOne({
      _id: new Types.ObjectId(dto.packageId),
      status: PackageStatus.Active,
      moderationStatus: ProductModerationStatus.Approved,
    });
    if (!packagePreview) {
      throw new NotFoundException('Không tìm thấy gói chụp đang hoạt động.');
    }

    const preflight = await this.quoteService.quote(
      packagePreview.providerId.toString(),
      dto,
    );
    if (!preflight.valid) {
      throw new BadRequestException({
        message: 'Một hoặc nhiều buổi chụp không thể giữ lịch.',
        errors: preflight.errors,
      });
    }

    const sessions = this.toHoldSessions(dto);
    return this.withTransactionRetry((session) =>
      this.createComboHoldInTransaction(
        customerId,
        dto,
        idempotencyKey,
        sessions,
        session,
      ),
    );
  }

  private async createComboHoldInTransaction(
    customerId: Types.ObjectId,
    dto: CreatePhotographyComboHoldDto,
    idempotencyKey: string,
    sessions: HoldSession[],
    session: ClientSession,
  ) {
    const existing = await this.bookingModel
      .findOne({ customerId, holdIdempotencyKey: idempotencyKey })
      .session(session)
      .exec();
    if (existing) return this.toComboHoldResponse(existing, session);

    const photographyPackage = await this.packageModel
      .findOne({
        _id: new Types.ObjectId(dto.packageId),
        status: PackageStatus.Active,
        moderationStatus: ProductModerationStatus.Approved,
      })
      .session(session)
      .exec();
    if (!photographyPackage) {
      throw new NotFoundException('Gói chụp không còn hoạt động.');
    }

    await this.assertProviderServiceRadius(
      photographyPackage.providerId,
      sessions,
      session,
    );

    await this.acquireLocks(
      sessions.map((item) => ({
        providerId: photographyPackage.providerId,
        providerLocalDate: item.providerLocalDate,
      })),
      session,
    );
    const staffAssignments = await this.assertCapacityAndAssignStaff(
      photographyPackage.providerId,
      sessions,
      session,
    );

    const quote = this.calculateQuote(photographyPackage, sessions);
    const holdExpiresAt = new Date(Date.now() + (await this.getHoldDurationMs()));
    const aodaiReservations: ComboAoDaiReservation[] = [];
    for (const item of dto.aodaiItems) {
      aodaiReservations.push(
        await this.reserveComboAoDaiItem(
          item,
          sessions,
          holdExpiresAt,
          session,
        ),
      );
    }

    const { resolvedComboPromotionId, comboDiscountPercent } =
      await this.resolveComboPromotionDiscount(dto.comboPromotionId, session);
    const comboDiscountRate = comboDiscountPercent / 100;

    const photoDeposit = quote.totalAmount; // 100% thanh toán trước cho thợ chụp
    const photoDiscount = Math.round(quote.totalAmount * comboDiscountRate);
    const productRentalTotal = aodaiReservations.reduce(
      (sum, item) => sum + item.unitPrice * item.quantity,
      0,
    );
    const productDepositTotal = aodaiReservations.reduce(
      (sum, item) => sum + item.depositAmount * item.quantity,
      0,
    );
    const reservationItemDiscounts = aodaiReservations.map((reservation) =>
      this.allocateReservationComboDiscount(reservation, comboDiscountRate),
    );
    const productDiscountTotal = reservationItemDiscounts.reduce(
      (sum, itemDiscounts) =>
        sum + itemDiscounts.reduce((inner, value) => inner + value, 0),
      0,
    );
    const comboDiscountTotal = photoDiscount + productDiscountTotal;
    const subTotal = quote.totalAmount + productRentalTotal;
    const providerIds = [
      photographyPackage.providerId,
      ...aodaiReservations.map((item) => item.product.providerId),
    ].filter(
      (id, index, ids) =>
        ids.findIndex((candidate) => candidate.toString() === id.toString()) ===
        index,
    );

    const aodaiPricingItems: Array<{
      id: string;
      productId: string;
      providerId: string;
      itemType: 'PRODUCT';
      unitPrice: number;
      quantity: number;
      depositAmount: number;
      comboDiscountAmount: number;
    }> = [];

    for (const [reservationIndex, reservation] of aodaiReservations.entries()) {
      const perUnitDiscounts = reservationItemDiscounts[reservationIndex] ?? [];
      for (const [
        index,
        inventoryItemId,
      ] of reservation.inventoryItemIds.entries()) {
        aodaiPricingItems.push({
          id: `aodai_${inventoryItemId.toString()}`,
          productId: reservation.product._id.toString(),
          providerId: reservation.product.providerId.toString(),
          itemType: 'PRODUCT',
          unitPrice: reservation.unitPrice,
          quantity: 1,
          depositAmount: reservation.depositAmount,
          comboDiscountAmount: perUnitDiscounts[index] ?? 0,
        });
      }
    }

    const allPricingItems = [
      {
        id: 'combo_photo_package',
        photographyPackageId: photographyPackage._id.toString(),
        providerId: photographyPackage.providerId.toString(),
        itemType: 'PHOTOGRAPHY_PACKAGE' as const,
        unitPrice: quote.totalAmount,
        quantity: 1,
        depositAmount: 0,
        comboDiscountAmount: photoDiscount,
      },
      ...aodaiPricingItems,
    ];

    let promotion: PromotionDocument | null = null;
    if (dto.promoCode) {
      promotion = await this.promotionsService.findByCode(dto.promoCode);
      if (!promotion) {
        throw new BadRequestException('Mã khuyến mãi không tồn tại.');
      }
    }

    const isNewCustomer =
      (await this.bookingModel
        .countDocuments({
          customerId,
          status: {
            $in: [
              BookingStatus.Confirmed,
              BookingStatus.Completed,
              BookingStatus.DepositPaid,
              BookingStatus.PickedUp,
              BookingStatus.Returned,
            ],
          },
        })
        .session(session)) === 0;

    const pricingResult = this.voucherPricingService.calculatePricing({
      bookingType: BookingType.Combo,
      items: allPricingItems,
      promotion,
      userContext: {
        customerId,
        isNewCustomer,
      },
      travelFee: 0,
      serviceFee: 0,
    });

    if (!pricingResult.isValid) {
      throw new BadRequestException(
        pricingResult.errorMessage || 'Mã khuyến mãi không hợp lệ.',
      );
    }

    let contractFlowVersion: 2 | null = null;
    const rentalProvIds = aodaiReservations.map((r) =>
      r.product.providerId.toString(),
    );
    const rentalProvIdsSet = new Set(rentalProvIds);
    if (rentalProvIdsSet.size > 0) {
      const statuses = new Set<
        'LEGACY' | 'CONTRACT_ACTIVE' | 'CONTRACT_SUSPENDED'
      >();
      for (const provIdStr of rentalProvIdsSet) {
        const provStatus = await this.determineShopContractStatus(
          new Types.ObjectId(provIdStr),
          session,
        );
        statuses.add(provStatus);
      }
      if (statuses.has('CONTRACT_SUSPENDED')) {
        throw new BadRequestException(
          'PROVIDER_CONTRACT_SUSPENDED: Shop đang tạm ngưng nhận đơn thuê do cần cập nhật lại quy chế sàn giao dịch điện tử. Vui lòng liên hệ Shop.',
        );
      }
      if (statuses.has('LEGACY') && statuses.has('CONTRACT_ACTIVE')) {
        throw new BadRequestException(
          'MIXED_CONTRACT_FLOW_UNSUPPORTED: Đơn hàng không thể kết hợp giữa Shop truyền thống và Shop áp dụng Hợp đồng điện tử. Quý khách vui lòng đặt hàng riêng cho từng Shop.',
        );
      }
      contractFlowVersion =
        statuses.has('CONTRACT_ACTIVE') ||
        process.env.CONTRACTS_V2_ENABLED === 'true'
          ? 2
          : null;
    } else if (process.env.CONTRACTS_V2_ENABLED === 'true') {
      contractFlowVersion = 2;
    }

    // A shared checkout for an ao dai and a photoshoot is not automatically a
    // commercial Combo. Only the cart's explicit comboPromotionId may create
    // that relationship (and its discount/labeling side effects).

    const booking = new this.bookingModel({
      bookingCode: this.createBookingCode(),
      customerId,
      providerIds,
      bookingType: BookingType.Combo,
      comboPromotionId: resolvedComboPromotionId,
      contractFlowVersion,
      status: BookingStatus.PendingPayment,
      holdIdempotencyKey: idempotencyKey,
      holdExpiresAt,
      pricingSummary: {
        subTotal,
        depositTotal: productDepositTotal,
        discountAmount: comboDiscountTotal + pricingResult.voucherDiscountTotal,
        comboDiscountTotal,
        voucherDiscountTotal: pricingResult.voucherDiscountTotal,
        platformSubsidyAmount: pricingResult.platformSubsidyAmount,
        amountDueNow: pricingResult.amountDueNow,
        travelFee: 0,
        overtimeFee: quote.overtimeAmount,
        lateFee: 0,
        damageFee: 0,
        grandTotal: pricingResult.grandTotal,
      },
      voucherSnapshot: pricingResult.voucherSnapshot,
      paymentSummary: {
        totalPaid: 0,
        totalRefunded: 0,
        paymentStatus: BookingPaymentStatus.Unpaid,
      },
      statusTimeline: [
        {
          status: BookingStatus.PendingPayment,
          changedAt: new Date(),
          note: 'Đã giữ lịch chụp và áo dài, chờ thanh toán.',
        },
      ],
    });
    await booking.save({ session });

    if (promotion && pricingResult.voucherDiscountTotal > 0) {
      await this.promotionsService.reserveVoucher(
        {
          bookingId: booking._id,
          promotionId: promotion._id,
          customerId,
          discountAmount: pricingResult.voucherDiscountTotal,
        },
        session,
      );
    }

    const photographyPriceVersion = await this.findOrCreatePriceVersion(
      photographyPackage,
      quote.totalAmount,
      session,
    );
    const firstSession = sessions[0];
    const photographyItem = new this.bookingItemModel({
      bookingId: booking._id,
      providerId: photographyPackage.providerId,
      itemType: BookingItemType.PhotographyPackage,
      photographyPackageId: photographyPackage._id,
      comboPromotionId: resolvedComboPromotionId,
      priceVersionId: photographyPriceVersion._id,
      unitPrice: quote.totalAmount,
      depositAmount: photoDeposit,
      quantity: 1,
      shootDate: null,
      shootTimeSlot: null,
      shootLocation: firstSession.locationAddress ?? null,
      shootLocationSnapshot: this.toLocationSnapshot(firstSession),
      shootConcept: dto.concept ?? null,
      referenceImage: dto.referenceImage ?? null,
      rentalType: 'DAILY',
      customRequests: dto.customRequests ?? null,
      packageSnapshot: {
        name: photographyPackage.name,
        basePrice: photographyPackage.price,
        pricingUnit: photographyPackage.pricingUnit ?? 'PER_SESSION',
        includedDurationMinutes:
          photographyPackage.includedDurationMinutes ??
          Math.round(photographyPackage.durationHours * 60),
        includedSessionCount: photographyPackage.includedSessionCount,
        includedDayCount: photographyPackage.includedDayCount,
        overtimeFeePerHour: photographyPackage.overtimeFeePerHour ?? 0,
        overtimeIncrementMinutes:
          photographyPackage.overtimeIncrementMinutes ?? 30,
        maxOvertimeMinutes: photographyPackage.maxOvertimeMinutes ?? 240,
      },
      priceBreakdown: quote.breakdown,
      scheduleSchemaVersion: 2,
      comboDiscountPercent,
      comboDiscountAmount: photoDiscount,
      shopVoucherDiscountAmount:
        pricingResult.itemAllocations[0]?.shopVoucherDiscountAmount || 0,
      platformVoucherDiscountAmount:
        pricingResult.itemAllocations[0]?.platformVoucherDiscountAmount || 0,
    });
    await photographyItem.save({ session });

    await this.bookingScheduleModel.insertMany(
      sessions.map((item) => {
        const assignment = staffAssignments.get(item.clientId);
        return {
          bookingId: booking._id,
          bookingItemId: photographyItem._id,
          providerId: photographyPackage.providerId,
          scheduleType: BookingScheduleType.Photoshoot,
          startsAt: item.startsAt,
          endsAt: item.endsAt,
          providerLocalDate: item.providerLocalDate,
          holdExpiresAt,
          assignedStaffId: assignment?.assignedStaffId ?? null,
          assignedStaffSnapshot: assignment?.assignedStaffSnapshot ?? null,
          locationAddress: item.locationAddress ?? null,
          locationSnapshot: this.toLocationSnapshot(item),
          includedDurationMinutes:
            photographyPackage.includedDurationMinutes ??
            Math.round(photographyPackage.durationHours * 60),
          overtimeMinutes: quote.overtimeMinutesByClientId[item.clientId] ?? 0,
          scheduleSchemaVersion: 2,
          status: BookingScheduleStatus.Held,
        };
      }),
      { session },
    );
    bumpProviderAvailabilityVersion(photographyPackage.providerId.toString());

    let aodaiAllocationIndex = 1;
    for (const [reservationIndex, reservation] of aodaiReservations.entries()) {
      const perUnitDiscounts = reservationItemDiscounts[reservationIndex] ?? [];
      if (reservation.inventoryItemIds.length !== reservation.quantity) {
        throw new ConflictException(
          'Số đơn vị tồn kho được giữ không khớp số lượng áo dài yêu cầu.',
        );
      }
      const productPriceVersion = await this.findOrCreateProductPriceVersion(
        reservation.product,
        session,
      );
      for (const [
        index,
        inventoryItemId,
      ] of reservation.inventoryItemIds.entries()) {
        const itemDiscount = perUnitDiscounts[index] ?? 0;
        const allocation =
          pricingResult.itemAllocations[aodaiAllocationIndex++];
        const bookingItem = new this.bookingItemModel({
          bookingId: booking._id,
          providerId: reservation.product.providerId,
          itemType: BookingItemType.Product,
          productId: reservation.product._id,
          comboPromotionId: resolvedComboPromotionId,
          inventoryItemId,
          priceVersionId: productPriceVersion._id,
          unitPrice: reservation.unitPrice,
          depositAmount: reservation.depositAmount,
          quantity: 1,
          rentalFrom: reservation.rentalFrom,
          rentalTo: reservation.rentalTo,
          rentalType: 'DAILY',
          selectedSize: reservation.selectedSize,
          selectedColor: reservation.selectedColor,
          pickupReturnLocationSnapshot:
            reservation.pickupReturnLocationSnapshot,
          rentalFulfillment: createRentalFulfillment(
            reservation.rentalTo,
            reservation.rentalFrom,
          ),
          customRequests: null,
          priceBreakdown: [],
          comboDiscountPercent,
          comboDiscountAmount: itemDiscount,
          shopVoucherDiscountAmount: allocation?.shopVoucherDiscountAmount || 0,
          platformVoucherDiscountAmount:
            allocation?.platformVoucherDiscountAmount || 0,
        });
        await bookingItem.save({ session });
        await this.inventoryReservationModel.create(
          [
            {
              inventoryItemId,
              bookingId: booking._id,
              bookingItemId: bookingItem._id,
              reservedFrom: reservation.rentalFrom,
              reservedTo: reservation.rentalTo,
              status: ReservationStatus.TempReserved,
              expiresAt: holdExpiresAt,
            },
          ],
          { session },
        );
      }
    }

    // Increment usedCount on ComboPromotion
    if (resolvedComboPromotionId) {
      const comboModel = this.getComboPromotionModel();
      if (comboModel) {
        try {
          await comboModel
            .updateOne(
              { _id: resolvedComboPromotionId },
              { $inc: { usedCount: 1 } },
            )
            .session(session)
            .exec();
        } catch (e) {
          console.warn('Failed to increment ComboPromotion usedCount:', e);
        }
      }
    }

    return this.toComboHoldResponse(booking, session);
  }

  private getComboPromotionModel(): Model<ComboPromotion> | null {
    if (this.comboPromotionModel) {
      return this.comboPromotionModel;
    }
    try {
      return (
        (this.bookingModel.db?.model?.(
          ComboPromotion.name,
        ) as Model<ComboPromotion>) ?? null
      );
    } catch {
      return null;
    }
  }

  private async resolveComboPromotionDiscount(
    comboPromotionId: string | undefined,
    session: ClientSession,
  ): Promise<{
    resolvedComboPromotionId: Types.ObjectId | null;
    comboDiscountPercent: number;
  }> {
    if (!comboPromotionId) {
      return {
        resolvedComboPromotionId: null,
        comboDiscountPercent: 10,
      };
    }
    if (!Types.ObjectId.isValid(comboPromotionId)) {
      throw new BadRequestException('Gói combo khuyến mãi không hợp lệ.');
    }

    const resolvedComboPromotionId = new Types.ObjectId(comboPromotionId);
    const comboModel = this.getComboPromotionModel();
    if (!comboModel) {
      return {
        resolvedComboPromotionId,
        comboDiscountPercent: 10,
      };
    }

    const comboPromotion = await comboModel
      .findById(resolvedComboPromotionId)
      .session(session)
      .exec();
    if (!comboPromotion) {
      throw new NotFoundException('Không tìm thấy gói combo khuyến mãi.');
    }
    if (comboPromotion.status !== ComboPromotionStatus.Active) {
      throw new BadRequestException('Gói combo khuyến mãi hiện không khả dụng.');
    }

    const todayVnKey = toVnDayKey(new Date());
    if (
      (comboPromotion.validFrom &&
        todayVnKey < toVnDayKey(comboPromotion.validFrom)) ||
      (comboPromotion.validTo &&
        todayVnKey > toVnDayKey(comboPromotion.validTo))
    ) {
      throw new BadRequestException(
        'Gói combo khuyến mãi đã hết hạn hoặc chưa đến thời gian áp dụng.',
      );
    }

    if (
      comboPromotion.maxUsage != null &&
      (comboPromotion.usedCount ?? 0) >= comboPromotion.maxUsage
    ) {
      throw new ConflictException('Gói combo khuyến mãi đã hết lượt sử dụng.');
    }

    const comboDiscountPercent = Math.max(
      0,
      Math.min(100, Number(comboPromotion.discountPercent ?? 0)),
    );
    return {
      resolvedComboPromotionId,
      comboDiscountPercent,
    };
  }

  private allocateReservationComboDiscount(
    reservation: ComboAoDaiReservation,
    comboDiscountRate: number,
  ): number[] {
    if (reservation.inventoryItemIds.length !== reservation.quantity) {
      throw new ConflictException(
        'Số đơn vị tồn kho được giữ không khớp số lượng áo dài yêu cầu.',
      );
    }

    const totalDiscount = Math.round(
      reservation.unitPrice * reservation.quantity * comboDiscountRate,
    );
    let distributedDiscount = 0;
    return reservation.inventoryItemIds.map((_, index) => {
      const itemDiscount =
        index === reservation.inventoryItemIds.length - 1
          ? totalDiscount - distributedDiscount
          : Math.round(totalDiscount / reservation.quantity);
      distributedDiscount += itemDiscount;
      return itemDiscount;
    });
  }

  private async reserveComboAoDaiItem(
    dto: ComboAoDaiHoldItemDto,
    sessions: HoldSession[],
    holdExpiresAt: Date,
    session: ClientSession,
  ): Promise<ComboAoDaiReservation> {
    if (!Types.ObjectId.isValid(dto.productId)) {
      throw new BadRequestException('Sản phẩm áo dài không hợp lệ.');
    }

    const product = await this.productModel
      .findOne({
        _id: new Types.ObjectId(dto.productId),
        status: ProductStatus.Active,
      })
      .session(session)
      .exec();
    if (!product) {
      throw new NotFoundException('Không tìm thấy áo dài đang hoạt động.');
    }

    const provider = await this.providerModel
      .findById(product.providerId)
      .select('address rentalSettings')
      .session(session)
      .lean()
      .exec();
    const pickupReturnLocationSnapshot =
      this.toPickupReturnLocationSnapshot(provider);

    const selectedSize = dto.selectedSize.trim().toUpperCase();
    const selectedColor = this.normalizeInventoryColor(dto.selectedColor);
    if (
      product.sizes.length &&
      !product.sizes.some((size) => size.trim().toUpperCase() === selectedSize)
    ) {
      throw new BadRequestException('Kích cỡ áo dài đã chọn không khả dụng.');
    }
    if (
      product.colors.length &&
      !product.colors.some(
        (color) => this.normalizeInventoryColor(color) === selectedColor,
      )
    ) {
      throw new BadRequestException('Màu sắc áo dài đã chọn không khả dụng.');
    }

    let { rentalFrom, rentalTo } = this.toRentalRange(
      dto.rentalFrom,
      dto.rentalTo,
    );
    const rentalFromKey = this.toBusinessDateKey(rentalFrom);
    const rentalToKey = this.toBusinessDateKey(rentalTo);

    if (rentalToKey < rentalFromKey) {
      throw new BadRequestException(
        'Ngày trả áo dài phải sau hoặc bằng ngày nhận.',
      );
    }

    if (this.scheduleResolver && product.providerId) {
      const resolved = await this.scheduleResolver.resolveForProvider(
        product.providerId,
        session,
      );
      const check = validateRentalAgainstSchedule(resolved, {
        rentalType: 'DAILY',
        fromDateKey: rentalFromKey,
        toDateKey: rentalToKey,
      });
      if (!check.valid) {
        throw new BadRequestException(check.message);
      }
      const openMin = parseClockToMinutes(check.startDay.pickupTime || '07:00') ?? 420;
      const closeMin = parseClockToMinutes(check.endDay.returnTime || '21:00') ?? 1260;
      const [fy, fm, fd] = rentalFromKey.split('-').map(Number);
      const [ty, tm, td] = rentalToKey.split('-').map(Number);
      rentalFrom = new Date(
        Date.UTC(fy, fm - 1, fd, Math.floor(openMin / 60) - 7, openMin % 60, 0, 0),
      );
      rentalTo = new Date(
        Date.UTC(ty, tm - 1, td, Math.floor(closeMin / 60) - 7, closeMin % 60, 0, 0),
      );
    }

    const rentalDurationDays = countRentalDays(rentalFrom, rentalTo);
    if (rentalDurationDays > 30) {
      throw new BadRequestException('Thời gian thuê áo dài tối đa là 30 ngày.');
    }

    if (
      sessions.some(
        (item) =>
          item.providerLocalDate < rentalFromKey ||
          item.providerLocalDate > rentalToKey,
      )
    ) {
      throw new BadRequestException(
        'Mọi ngày chụp phải nằm trong khoảng thời gian thuê áo dài.',
      );
    }

    const quantity = dto.quantity ?? 1;
    // Same rule as regular rentals and the availability check: an Ao Dai still
    // being cleaned can be reserved for a later rental day, but not for today.
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const isTodayOrPast = rentalFrom <= today;
    const inventoryItems = await this.inventoryItemModel
      .find({
        productId: product._id,
        size: selectedSize,
        color: selectedColor,
        status: isTodayOrPast
          ? InventoryItemStatus.Available
          : { $ne: InventoryItemStatus.Maintenance },
        conditionStatus: {
          $nin: [ConditionStatus.Locked, ConditionStatus.Retired],
        },
      })
      .sort({ _id: 1 })
      .session(session)
      .exec();
    if (!inventoryItems.length) {
      throw new ConflictException(
        'Không còn áo dài phù hợp với kích cỡ và màu sắc đã chọn.',
      );
    }

    const activeReservations = await this.inventoryReservationModel
      .find({
        inventoryItemId: { $in: inventoryItems.map((item) => item._id) },
        $or: [
          { status: ReservationStatus.Confirmed },
          {
            status: ReservationStatus.TempReserved,
            expiresAt: { $gt: new Date() },
          },
        ],
        reservedFrom: { $lte: rentalTo },
        reservedTo: { $gte: rentalFrom },
      })
      .session(session)
      .exec();
    const busyIds = new Set(
      activeReservations.map((item) => item.inventoryItemId.toString()),
    );
    const selectedInventory = inventoryItems
      .filter((item) => !busyIds.has(item._id.toString()))
      .slice(0, quantity);
    if (selectedInventory.length < quantity) {
      throw new ConflictException(
        'Áo dài đã hết trong khoảng thời gian thuê đã chọn.',
      );
    }

    // This write is the transaction conflict boundary for one physical Ao Dai.
    // A competing request selecting the same item retries the whole transaction.
    for (const item of selectedInventory) {
      await this.inventoryItemModel
        .updateOne({ _id: item._id }, { $set: { updatedAt: new Date() } })
        .session(session)
        .exec();
    }

    const selectedIds = selectedInventory.map((item) => item._id);
    const conflictAfterLock = await this.inventoryReservationModel
      .exists({
        inventoryItemId: { $in: selectedIds },
        $or: [
          { status: ReservationStatus.Confirmed },
          {
            status: ReservationStatus.TempReserved,
            expiresAt: { $gt: new Date() },
          },
        ],
        reservedFrom: { $lte: rentalTo },
        reservedTo: { $gte: rentalFrom },
      })
      .session(session);
    if (conflictAfterLock) {
      throw new ConflictException(
        'Áo dài vừa được khách khác giữ. Vui lòng chọn sản phẩm hoặc thời gian khác.',
      );
    }

    return {
      product: product,
      inventoryItemIds: selectedIds,
      rentalFrom,
      rentalTo,
      quantity,
      unitPrice: await this.calculateComboRentalPrice(
        product,
        rentalFrom,
        rentalDurationDays,
      ),
      depositAmount: product.depositAmount,
      selectedSize,
      selectedColor,
      pickupReturnLocationSnapshot,
    };
  }
  async confirmForBooking(
    bookingIdValue: Types.ObjectId | string,
    externalSession?: ClientSession,
  ): Promise<{
    hasPhotographyHold: boolean;
    confirmed: boolean;
    paymentReviewRequired: boolean;
  }> {
    const bookingId = this.toObjectId(
      bookingIdValue,
      'Đơn đặt lịch không hợp lệ.',
    );
    const confirm = async (session: ClientSession) => {
      const initialSchedules = await this.bookingScheduleModel
        .find({
          bookingId,
          scheduleType: BookingScheduleType.Photoshoot,
          status: {
            $in: [
              BookingScheduleStatus.Held,
              BookingScheduleStatus.Confirmed,
              BookingScheduleStatus.Expired,
            ],
          },
        })
        .session(session)
        .exec();

      if (!initialSchedules.length) {
        return {
          hasPhotographyHold: false,
          confirmed: true,
          paymentReviewRequired: false,
        };
      }

      const lockKeys = this.getLockKeys(initialSchedules);
      await this.acquireLocks(lockKeys, session);

      // Re-read after acquiring the deterministic provider/day locks. An expiry
      // job or another confirmation may have changed a schedule since the first
      // read, so the transition below must only operate on this fresh view.
      const schedules = await this.bookingScheduleModel
        .find({
          bookingId,
          scheduleType: BookingScheduleType.Photoshoot,
          status: {
            $in: [
              BookingScheduleStatus.Held,
              BookingScheduleStatus.Confirmed,
              BookingScheduleStatus.Expired,
            ],
          },
        })
        .session(session)
        .exec();

      if (!schedules.length) {
        await this.bookingModel.updateOne(
          { _id: bookingId },
          {
            $set: {
              holdExpiresAt: null,
              paymentReviewRequired: true,
              paymentReviewReason:
                'Lịch giữ chỗ không còn hiệu lực khi thanh toán được ghi nhận.',
            },
          },
          { session },
        );
        return {
          hasPhotographyHold: true,
          confirmed: false,
          paymentReviewRequired: true,
        };
      }

      const heldSchedules = schedules.filter(
        (schedule) => schedule.status === BookingScheduleStatus.Held,
      );
      const expiredSchedules = schedules.filter(
        (schedule) => schedule.status === BookingScheduleStatus.Expired,
      );
      const inventoryReservations = await this.inventoryReservationModel
        .find({
          bookingId,
          status: {
            $in: [ReservationStatus.TempReserved, ReservationStatus.Expired],
          },
        })
        .session(session)
        .exec();
      const heldInventoryReservations = inventoryReservations.filter(
        (reservation) => reservation.status === ReservationStatus.TempReserved,
      );
      const expiredInventoryReservations = inventoryReservations.filter(
        (reservation) => reservation.status === ReservationStatus.Expired,
      );
      const now = new Date();
      const hasExpiredHold = heldSchedules.some(
        (schedule) =>
          !schedule.holdExpiresAt ||
          schedule.holdExpiresAt.getTime() <= now.getTime(),
      );
      const hasExpiredInventoryHold = heldInventoryReservations.some(
        (reservation) =>
          !reservation.expiresAt ||
          reservation.expiresAt.getTime() <= now.getTime(),
      );
      if (
        expiredSchedules.length ||
        hasExpiredHold ||
        expiredInventoryReservations.length ||
        hasExpiredInventoryHold
      ) {
        if (heldSchedules.length) {
          await this.bookingScheduleModel.updateMany(
            {
              _id: { $in: heldSchedules.map((schedule) => schedule._id) },
              status: BookingScheduleStatus.Held,
            },
            {
              $set: { status: BookingScheduleStatus.Expired },
            },
            { session },
          );
        }
        if (heldInventoryReservations.length) {
          await this.inventoryReservationModel.updateMany(
            {
              _id: {
                $in: heldInventoryReservations.map(
                  (reservation) => reservation._id,
                ),
              },
              status: ReservationStatus.TempReserved,
            },
            {
              $set: { status: ReservationStatus.Expired },
              $unset: { expiresAt: 1 },
            },
            { session },
          );
        }
        await this.bookingModel.updateOne(
          { _id: bookingId },
          {
            $set: {
              holdExpiresAt: null,
              paymentReviewRequired: true,
              paymentReviewReason:
                'Thanh toán được ghi nhận sau khi thời hạn giữ lịch đã kết thúc.',
            },
          },
          { session },
        );
        return {
          hasPhotographyHold: true,
          confirmed: false,
          paymentReviewRequired: true,
        };
      }

      if (heldInventoryReservations.length) {
        const inventoryTransition =
          await this.inventoryReservationModel.updateMany(
            {
              _id: {
                $in: heldInventoryReservations.map(
                  (reservation) => reservation._id,
                ),
              },
              status: ReservationStatus.TempReserved,
              expiresAt: { $gt: now },
            },
            {
              $set: { status: ReservationStatus.Confirmed },
              $unset: { expiresAt: 1 },
            },
            { session },
          );
        if (
          inventoryTransition.modifiedCount !== heldInventoryReservations.length
        ) {
          await this.bookingModel.updateOne(
            { _id: bookingId },
            {
              $set: {
                holdExpiresAt: null,
                paymentReviewRequired: true,
                paymentReviewReason:
                  'Không thể xác nhận toàn bộ áo dài đang giữ khi thanh toán được ghi nhận.',
              },
            },
            { session },
          );
          return {
            hasPhotographyHold: true,
            confirmed: false,
            paymentReviewRequired: true,
          };
        }
      }

      if (heldSchedules.length) {
        const transition = await this.bookingScheduleModel.updateMany(
          {
            _id: { $in: heldSchedules.map((schedule) => schedule._id) },
            status: BookingScheduleStatus.Held,
            holdExpiresAt: { $gt: now },
          },
          {
            $set: { status: BookingScheduleStatus.Confirmed },
            $unset: { holdExpiresAt: 1 },
          },
          { session },
        );
        // The status/expiry predicates make the state transition atomic. If it
        // did not update every held schedule, payment must go to review rather
        // than confirming a partly expired reservation.
        if (transition.modifiedCount !== heldSchedules.length) {
          if (heldInventoryReservations.length) {
            await this.inventoryReservationModel.updateMany(
              {
                _id: {
                  $in: heldInventoryReservations.map(
                    (reservation) => reservation._id,
                  ),
                },
                status: ReservationStatus.Confirmed,
              },
              {
                $set: { status: ReservationStatus.Expired },
                $unset: { expiresAt: 1 },
              },
              { session },
            );
          }
          await this.bookingModel.updateOne(
            { _id: bookingId },
            {
              $set: {
                holdExpiresAt: null,
                paymentReviewRequired: true,
                paymentReviewReason:
                  'Không thể xác nhận toàn bộ lịch giữ chỗ khi thanh toán được ghi nhận.',
              },
            },
            { session },
          );
          return {
            hasPhotographyHold: true,
            confirmed: false,
            paymentReviewRequired: true,
          };
        }
      }
      await this.bookingModel.updateOne(
        { _id: bookingId },
        {
          $set: {
            holdExpiresAt: null,
            paymentReviewRequired: false,
            paymentReviewReason: null,
          },
        },
        { session },
      );
      return {
        hasPhotographyHold: true,
        confirmed: true,
        paymentReviewRequired: false,
      };
    };
    return externalSession
      ? confirm(externalSession)
      : this.withTransactionRetry(confirm);
  }

  async expireExpiredHolds(): Promise<number> {
    const now = new Date();
    const expiredSchedules = await this.bookingScheduleModel
      .find({
        scheduleType: BookingScheduleType.Photoshoot,
        status: BookingScheduleStatus.Held,
        holdExpiresAt: { $lte: now },
      })
      .select('_id bookingId')
      .lean()
      .exec();
    if (!expiredSchedules.length) return 0;

    const expiredBookingIds = new Set<string>();
    let expiredCount = 0;
    for (const schedule of expiredSchedules) {
      // V2 expiry is claimed on Booking by BookingStatusService. The legacy
      // photography worker must not change its schedule before that CAS wins.
      if (
        await this.bookingModel.exists({
          _id: schedule.bookingId,
          contractFlowVersion: 2,
        })
      )
        continue;
      // The payment row may already be SUCCESS while booking finalization is
      // still pending. In that case the payment recovery path owns the hold.
      if (
        await this.bookingModel.db
          .model('Payment')
          .exists({ bookingId: schedule.bookingId, status: 'SUCCESS' })
      )
        continue;
      const claimed = await this.bookingScheduleModel.findOneAndUpdate(
        {
          _id: schedule._id,
          status: BookingScheduleStatus.Held,
          holdExpiresAt: { $lte: now },
        },
        { $set: { status: BookingScheduleStatus.Expired } },
        { new: true },
      );
      if (!claimed) continue;
      expiredCount++;
      expiredBookingIds.add(schedule.bookingId.toString());
    }
    if (!expiredCount) return 0;
    const bookingIds = [...expiredBookingIds].map(
      (id) => new Types.ObjectId(id),
    );
    await this.inventoryReservationModel.updateMany(
      {
        bookingId: { $in: bookingIds },
        status: ReservationStatus.TempReserved,
        expiresAt: { $lte: now },
      },
      {
        $set: { status: ReservationStatus.Expired },
        $unset: { expiresAt: 1 },
      },
    );
    for (const bId of bookingIds) {
      if (
        await this.bookingModel.db
          .model('Payment')
          .exists({ bookingId: bId, status: 'SUCCESS' })
      )
        continue;
      const changed = await this.bookingModel.updateOne(
        {
          _id: bId,
          status: BookingStatus.PendingPayment,
          holdExpiresAt: { $lte: now },
        },
        {
          $set: { status: BookingStatus.Cancelled, holdExpiresAt: null },
          $push: {
            statusTimeline: {
              status: BookingStatus.Cancelled,
              changedAt: now,
              note: 'PAYMENT_EXPIRED',
            },
          },
        },
      );
      if (changed.modifiedCount !== 1) continue;
      try {
        await this.promotionsService.releaseVoucher(bId);
      } catch {
        // Ignore if booking had no active voucher reservation
      }
    }
    return expiredCount;
  }

  private async createHoldInTransaction(
    customerId: Types.ObjectId,
    dto: CreatePhotographyHoldDto,
    idempotencyKey: string,
    sessions: HoldSession[],
    session: ClientSession,
  ) {
    const existing = await this.bookingModel
      .findOne({ customerId, holdIdempotencyKey: idempotencyKey })
      .session(session)
      .exec();
    if (existing) return this.toHoldResponse(existing, session);

    const photographyPackage = await this.packageModel
      .findOne({
        _id: new Types.ObjectId(dto.packageId),
        status: PackageStatus.Active,
        moderationStatus: ProductModerationStatus.Approved,
      })
      .session(session)
      .exec();
    if (!photographyPackage) {
      throw new NotFoundException('Gói chụp không còn hoạt động.');
    }

    await this.assertProviderServiceRadius(
      photographyPackage.providerId,
      sessions,
      session,
    );

    const lockKeys = sessions.map((item) => ({
      providerId: photographyPackage.providerId,
      providerLocalDate: item.providerLocalDate,
    }));
    await this.acquireLocks(lockKeys, session);
    const staffAssignments = await this.assertCapacityAndAssignStaff(
      photographyPackage.providerId,
      sessions,
      session,
    );

    const quote = this.calculateQuote(photographyPackage, sessions);
    const holdExpiresAt = new Date(Date.now() + (await this.getHoldDurationMs()));
    const priceVersion = await this.findOrCreatePriceVersion(
      photographyPackage,
      quote.totalAmount,
      session,
    );
    const depositTotal = quote.totalAmount; // 100% thanh toán trước cho thợ chụp

    let promotion: PromotionDocument | null = null;
    if (dto.promoCode) {
      promotion = await this.promotionsService.findByCode(dto.promoCode);
      if (!promotion) {
        throw new BadRequestException('Mã khuyến mãi không tồn tại.');
      }
    }

    const isNewCustomer =
      (await this.bookingModel
        .countDocuments({
          customerId,
          status: {
            $in: [
              BookingStatus.Confirmed,
              BookingStatus.Completed,
              BookingStatus.DepositPaid,
              BookingStatus.PickedUp,
              BookingStatus.Returned,
            ],
          },
        })
        .session(session)) === 0;

    const pricingResult = this.voucherPricingService.calculatePricing({
      bookingType: BookingType.Photography,
      items: [
        {
          id: 'photo_package',
          photographyPackageId: photographyPackage._id.toString(),
          providerId: photographyPackage.providerId.toString(),
          itemType: 'PHOTOGRAPHY_PACKAGE',
          unitPrice: quote.totalAmount,
          quantity: 1,
          depositAmount: 0,
          comboDiscountAmount: 0,
        },
      ],
      promotion,
      userContext: {
        customerId,
        isNewCustomer,
      },
      travelFee: 0,
      serviceFee: 0,
    });

    if (!pricingResult.isValid) {
      throw new BadRequestException(
        pricingResult.errorMessage || 'Mã khuyến mãi không hợp lệ.',
      );
    }

    const booking = new this.bookingModel({
      bookingCode: this.createBookingCode(),
      customerId,
      providerIds: [photographyPackage.providerId],
      bookingType: BookingType.Photography,
      contractFlowVersion:
        process.env.CONTRACTS_V2_ENABLED === 'true' ? 2 : null,
      status: BookingStatus.PendingPayment,
      holdIdempotencyKey: idempotencyKey,
      holdExpiresAt,
      pricingSummary: {
        subTotal: quote.baseAmount + quote.surchargeAmount,
        depositTotal,
        discountAmount: pricingResult.voucherDiscountTotal,
        comboDiscountTotal: 0,
        voucherDiscountTotal: pricingResult.voucherDiscountTotal,
        platformSubsidyAmount: pricingResult.platformSubsidyAmount,
        amountDueNow: pricingResult.amountDueNow,
        travelFee: 0,
        overtimeFee: quote.overtimeAmount,
        lateFee: 0,
        damageFee: 0,
        grandTotal: pricingResult.grandTotal,
      },
      voucherSnapshot: pricingResult.voucherSnapshot,
      paymentSummary: {
        totalPaid: 0,
        totalRefunded: 0,
        paymentStatus: BookingPaymentStatus.Unpaid,
      },
      statusTimeline: [
        {
          status: BookingStatus.PendingPayment,
          changedAt: new Date(),
          note: 'Đã giữ lịch chụp, chờ thanh toán.',
        },
      ],
    });
    await booking.save({ session });

    if (promotion && pricingResult.voucherDiscountTotal > 0) {
      await this.promotionsService.reserveVoucher(
        {
          bookingId: booking._id,
          promotionId: promotion._id,
          customerId,
          discountAmount: pricingResult.voucherDiscountTotal,
        },
        session,
      );
    }

    const firstSession = sessions[0];
    const bookingItem = new this.bookingItemModel({
      bookingId: booking._id,
      providerId: photographyPackage.providerId,
      itemType: BookingItemType.PhotographyPackage,
      photographyPackageId: photographyPackage._id,
      priceVersionId: priceVersion._id,
      unitPrice: quote.totalAmount,
      depositAmount: depositTotal,
      quantity: 1,
      // New multi-session bookings use BookingSchedule as their only schedule
      // source; keeping these null avoids legacy availability blocking expired holds.
      shootDate: null,
      shootTimeSlot: null,
      shootLocation: firstSession.locationAddress ?? null,
      shootLocationSnapshot: this.toLocationSnapshot(firstSession),
      shootConcept: dto.concept ?? null,
      referenceImage: dto.referenceImage ?? null,
      rentalType: 'DAILY',
      customRequests: dto.customRequests ?? null,
      packageSnapshot: {
        name: photographyPackage.name,
        basePrice: photographyPackage.price,
        pricingUnit: photographyPackage.pricingUnit ?? 'PER_SESSION',
        includedDurationMinutes:
          photographyPackage.includedDurationMinutes ??
          Math.round(photographyPackage.durationHours * 60),
        includedSessionCount: photographyPackage.includedSessionCount,
        includedDayCount: photographyPackage.includedDayCount,
        overtimeFeePerHour: photographyPackage.overtimeFeePerHour ?? 0,
        overtimeIncrementMinutes:
          photographyPackage.overtimeIncrementMinutes ?? 30,
        maxOvertimeMinutes: photographyPackage.maxOvertimeMinutes ?? 240,
      },
      priceBreakdown: quote.breakdown,
      scheduleSchemaVersion: 2,
      shopVoucherDiscountAmount:
        pricingResult.itemAllocations[0]?.shopVoucherDiscountAmount || 0,
      platformVoucherDiscountAmount:
        pricingResult.itemAllocations[0]?.platformVoucherDiscountAmount || 0,
    });
    await bookingItem.save({ session });

    await this.bookingScheduleModel.insertMany(
      sessions.map((item) => {
        const assignment = staffAssignments.get(item.clientId);
        return {
          bookingId: booking._id,
          bookingItemId: bookingItem._id,
          providerId: photographyPackage.providerId,
          scheduleType: BookingScheduleType.Photoshoot,
          startsAt: item.startsAt,
          endsAt: item.endsAt,
          providerLocalDate: item.providerLocalDate,
          holdExpiresAt,
          assignedStaffId: assignment?.assignedStaffId ?? null,
          assignedStaffSnapshot: assignment?.assignedStaffSnapshot ?? null,
          locationAddress: item.locationAddress ?? null,
          locationSnapshot: this.toLocationSnapshot(item),
          includedDurationMinutes:
            photographyPackage.includedDurationMinutes ??
            Math.round(photographyPackage.durationHours * 60),
          overtimeMinutes: quote.overtimeMinutesByClientId[item.clientId] ?? 0,
          scheduleSchemaVersion: 2,
          status: BookingScheduleStatus.Held,
        };
      }),
      { session },
    );
    bumpProviderAvailabilityVersion(photographyPackage.providerId.toString());

    return this.toHoldResponse(booking, session);
  }

  private calculateQuote(
    photographyPackage: PhotographyPackageWithId,
    sessions: HoldSession[],
  ) {
    try {
      return calculatePhotographyQuote(
        {
          name: photographyPackage.name,
          price: photographyPackage.price,
          pricingUnit: photographyPackage.pricingUnit,
          includedDurationMinutes:
            photographyPackage.includedDurationMinutes ??
            Math.round(photographyPackage.durationHours * 60),
          includedSessionCount: photographyPackage.includedSessionCount,
          includedDayCount: photographyPackage.includedDayCount,
          additionalSessionFee: photographyPackage.additionalSessionFee,
          overtimeFeePerHour: photographyPackage.overtimeFeePerHour,
          overtimeIncrementMinutes: photographyPackage.overtimeIncrementMinutes,
          maxOvertimeMinutes: photographyPackage.maxOvertimeMinutes,
        },
        sessions,
      );
    } catch (error) {
      if (error instanceof PhotographyPricingPolicyError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  private async assertCapacityAndAssignStaff(
    providerId: Types.ObjectId,
    requested: HoldSession[],
    session: ClientSession,
  ): Promise<Map<string, StaffAssignmentDecision>> {
    if (!this.staffAvailabilityService) {
      await this.assertNoActiveOverlap(providerId, requested, session);
      return new Map();
    }

    const evaluation = await this.staffAvailabilityService.evaluateSessions(
      providerId,
      requested.map((item) => {
        const startMin = toIctMinutes(item.startsAt);
        const rawEnd = toIctMinutes(item.endsAt);
        const endMin =
          rawEnd === 0 && item.endsAt.getTime() > item.startsAt.getTime()
            ? 24 * 60
            : rawEnd;
        return {
          clientId: item.clientId,
          dateKey: item.providerLocalDate,
          startMin,
          endMin,
        };
      }),
      {
        preferredStaffId: null,
        deferStaffAssignment: true,
        session,
      },
    );

    if (!evaluation.valid) {
      throw new ConflictException(
        evaluation.errors[0]?.message ||
          'Khung giờ chụp vừa được khách khác giữ hoặc đã hết thợ trống. Vui lòng chọn giờ khác.',
      );
    }

    return evaluation.assignmentsByClientId;
  }

  private async assertNoActiveOverlap(
    providerId: Types.ObjectId,
    requested: HoldSession[],
    session: ClientSession,
  ): Promise<void> {
    const now = new Date();
    const dateKeys = [
      ...new Set(requested.map((item) => item.providerLocalDate)),
    ];
    const schedules = await this.bookingScheduleModel
      .find({
        providerId,
        providerLocalDate: { $in: dateKeys },
        scheduleType: BookingScheduleType.Photoshoot,
        $or: [
          { status: BookingScheduleStatus.Confirmed },
          { status: BookingScheduleStatus.Held, holdExpiresAt: { $gt: now } },
        ],
      })
      .session(session)
      .select('startsAt endsAt providerLocalDate')
      .lean()
      .exec();

    for (const request of requested) {
      const overlaps = schedules.some(
        (schedule) =>
          schedule.providerLocalDate === request.providerLocalDate &&
          schedule.startsAt &&
          schedule.endsAt &&
          new Date(schedule.startsAt) < request.endsAt &&
          new Date(schedule.endsAt) > request.startsAt,
      );
      if (overlaps) {
        throw new ConflictException(
          'Khung giờ chụp vừa được khách khác giữ hoặc xác nhận. Vui lòng chọn giờ khác.',
        );
      }
    }
  }

  private async acquireLocks(
    input: LockKey[],
    session: ClientSession,
  ): Promise<void> {
    const keys = this.getLockKeys(input).sort((left, right) => {
      const providerOrder = left.providerId
        .toString()
        .localeCompare(right.providerId.toString());
      return (
        providerOrder ||
        left.providerLocalDate.localeCompare(right.providerLocalDate)
      );
    });
    for (const key of keys) {
      await this.scheduleLockModel
        .findOneAndUpdate(
          key,
          {
            $setOnInsert: key,
            $inc: { version: 1 },
          },
          { upsert: true, new: true, session },
        )
        .exec();
    }
  }

  private getLockKeys(
    input: Array<{
      providerId?: Types.ObjectId | null;
      providerLocalDate?: string | null;
    }>,
  ): LockKey[] {
    const map = new Map<string, LockKey>();
    for (const item of input) {
      if (!item.providerId || !item.providerLocalDate) continue;
      const key = `${item.providerId.toString()}:${item.providerLocalDate}`;
      map.set(key, {
        providerId: new Types.ObjectId(item.providerId),
        providerLocalDate: item.providerLocalDate,
      });
    }
    return [...map.values()];
  }

  private async findOrCreateProductPriceVersion(
    product: Product & { _id: Types.ObjectId },
    session: ClientSession,
  ) {
    const latest = await this.priceVersionModel
      .findOne({
        targetId: product._id,
        targetType: PriceTargetType.Product,
      })
      .sort({ effectiveFrom: -1 })
      .session(session)
      .exec();

    if (
      latest &&
      latest.price === product.basePrice &&
      latest.depositAmount === product.depositAmount
    ) {
      return latest;
    }

    const priceVersion = new this.priceVersionModel({
      targetType: PriceTargetType.Product,
      targetId: product._id,
      price: product.basePrice,
      depositAmount: product.depositAmount,
      effectiveFrom: new Date(),
      note: 'Tự động tạo khi giữ combo áo dài và gói chụp',
    });
    await priceVersion.save({ session });
    return priceVersion;
  }
  private async findOrCreatePriceVersion(
    photographyPackage: PhotographyPackageWithId,
    price: number,
    session: ClientSession,
  ) {
    let priceVersion = await this.priceVersionModel
      .findOne({
        targetId: photographyPackage._id,
        targetType: PriceTargetType.PhotographyPackage,
      })
      .sort({ effectiveFrom: -1 })
      .session(session)
      .exec();
    if (!priceVersion) {
      priceVersion = new this.priceVersionModel({
        targetType: PriceTargetType.PhotographyPackage,
        targetId: photographyPackage._id,
        price,
        depositAmount: price, // 100% thanh toán trước cho thợ chụp
        effectiveFrom: new Date(),
        note: 'Tự động tạo khi giữ lịch gói chụp',
      });
      await priceVersion.save({ session });
    }
    return priceVersion;
  }

  private async toHoldResponse(
    booking: Booking & { _id: Types.ObjectId },
    session?: ClientSession,
  ) {
    const scheduleQuery = this.bookingScheduleModel
      .find({
        bookingId: booking._id,
        scheduleType: BookingScheduleType.Photoshoot,
      })
      .sort({ startsAt: 1 });
    if (session) scheduleQuery.session(session);
    const schedules = await scheduleQuery.lean().exec();
    return {
      bookingId: booking._id.toString(),
      bookingCode: booking.bookingCode,
      status: schedules.some(
        (schedule) => schedule.status === BookingScheduleStatus.Held,
      )
        ? BookingScheduleStatus.Held
        : schedules.every(
              (schedule) => schedule.status === BookingScheduleStatus.Confirmed,
            )
          ? BookingScheduleStatus.Confirmed
          : BookingScheduleStatus.Expired,
      holdExpiresAt: booking.holdExpiresAt?.toISOString() ?? null,
      paymentRequiredAmount: booking.pricingSummary.depositTotal,
      schedules: schedules.map((schedule: any) => ({
        id: schedule._id.toString(),
        startsAt: schedule.startsAt?.toISOString() ?? null,
        endsAt: schedule.endsAt?.toISOString() ?? null,
        status: schedule.status,
        assignedStaffId: schedule.assignedStaffId?.toString?.() ?? null,
        assignedStaff: schedule.assignedStaffSnapshot ?? null,
      })),
    };
  }

  private async toComboHoldResponse(
    booking: Booking & { _id: Types.ObjectId },
    session?: ClientSession,
  ) {
    const response = await this.toHoldResponse(booking, session);
    const reservationQuery = this.inventoryReservationModel
      .find({ bookingId: booking._id })
      .sort({ reservedFrom: 1, inventoryItemId: 1 });
    if (session) reservationQuery.session(session);
    const aodaiReservations = await reservationQuery.lean().exec();

    return {
      ...response,
      bookingType: BookingType.Combo,
      aodaiReservations: aodaiReservations.map((reservation) => ({
        inventoryItemId: reservation.inventoryItemId.toString(),
        bookingItemId: reservation.bookingItemId.toString(),
        reservedFrom: reservation.reservedFrom.toISOString(),
        reservedTo: reservation.reservedTo.toISOString(),
        status: reservation.status,
        holdExpiresAt: reservation.expiresAt?.toISOString() ?? null,
      })),
    };
  }
  private toHoldSessions(dto: CreatePhotographyHoldDto): HoldSession[] {
    return dto.sessions.map((item) => {
      const startsAt = new Date(item.startsAt);
      const endsAt = new Date(item.endsAt);
      return {
        clientId: item.clientId,
        startsAt,
        endsAt,
        providerLocalDate: this.toBusinessDateKey(startsAt),
        durationMinutes: Math.round(
          (endsAt.getTime() - startsAt.getTime()) / 60000,
        ),
        locationAddress: item.locationAddress,
        locationLatitude: item.locationLatitude,
        locationLongitude: item.locationLongitude,
      };
    });
  }

  private async assertProviderServiceRadius(
    providerId: Types.ObjectId,
    sessions: HoldSession[],
    session: ClientSession,
  ): Promise<void> {
    const provider = await this.providerModel
      .findById(providerId)
      .select('address.geo photographySettings.serviceRadiusKm')
      .session(session)
      .lean()
      .exec();
    if (!provider) {
      throw new NotFoundException('Photography provider was not found.');
    }

    const radiusKm = provider.photographySettings?.serviceRadiusKm;
    const coordinates = provider.address?.geo?.coordinates;
    if (
      radiusKm === null ||
      radiusKm === undefined ||
      !coordinates ||
      coordinates.length !== 2
    ) {
      throw new BadRequestException(
        'The photography provider must configure a service radius and base location before accepting bookings.',
      );
    }

    const [providerLongitude, providerLatitude] = coordinates;
    for (const item of sessions) {
      if (
        !Number.isFinite(item.locationLatitude) ||
        !Number.isFinite(item.locationLongitude)
      ) {
        throw new BadRequestException(
          'A precise shoot location is required before creating a photography hold.',
        );
      }
      const distanceKm = this.distanceKm(
        providerLatitude,
        providerLongitude,
        item.locationLatitude as number,
        item.locationLongitude as number,
      );
      if (distanceKm > radiusKm) {
        throw new BadRequestException(
          "The shoot location is outside this photographer's service radius.",
        );
      }
    }
  }

  private toLocationSnapshot(item: HoldSession): {
    address: string | null;
    geo: { type: 'Point'; coordinates: [number, number] } | null;
  } {
    const hasCoordinates =
      Number.isFinite(item.locationLatitude) &&
      Number.isFinite(item.locationLongitude);
    return {
      address: item.locationAddress?.trim() || null,
      geo: hasCoordinates
        ? {
            type: 'Point',
            coordinates: [
              item.locationLongitude as number,
              item.locationLatitude as number,
            ],
          }
        : null,
    };
  }

  private toPickupReturnLocationSnapshot(provider: Provider | null): {
    address: string;
    ward?: string | null;
    district?: string | null;
    city?: string | null;
    geo: { type: 'Point'; coordinates: [number, number] } | null;
  } {
    if (!provider) {
      throw new NotFoundException('Ao Dai provider was not found.');
    }
    const source =
      provider.rentalSettings?.useBusinessAddressForPickup === false
        ? provider.rentalSettings.pickupLocation
        : provider.address;
    if (!source?.addressLine?.trim()) {
      throw new BadRequestException(
        'The Ao Dai provider must configure a pickup and return location before accepting bookings.',
      );
    }
    const coordinates = source.geo?.coordinates;
    return {
      address: source.addressLine.trim(),
      ward: source.ward ?? null,
      district: source.district ?? null,
      city: source.city ?? null,
      geo:
        coordinates && coordinates.length === 2
          ? { type: 'Point', coordinates: [coordinates[0], coordinates[1]] }
          : null,
    };
  }

  private distanceKm(
    latitudeA: number,
    longitudeA: number,
    latitudeB: number,
    longitudeB: number,
  ): number {
    const toRadians = (value: number) => (value * Math.PI) / 180;
    const latitudeDelta = toRadians(latitudeB - latitudeA);
    const longitudeDelta = toRadians(longitudeB - longitudeA);
    const a =
      Math.sin(latitudeDelta / 2) ** 2 +
      Math.cos(toRadians(latitudeA)) *
        Math.cos(toRadians(latitudeB)) *
        Math.sin(longitudeDelta / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(a));
  }
  // Giá áo trong combo áp chiến dịch giá của shop theo từng ngày thuê (VIB-43),
  // giống thuê lẻ; giảm 10% combo tính sau trên giá này.
  private async calculateComboRentalPrice(
    product: Product,
    rentalFrom: Date,
    rentalDurationDays: number,
  ): Promise<number> {
    const campaign = await this.discountCampaignService.getActiveCampaign(
      product.providerId,
    );
    let total = 0;
    for (let day = 0; day < rentalDurationDays; day += 1) {
      total += applyCampaignToRate(
        product.basePrice,
        campaign,
        new Date(rentalFrom.getTime() + day * 86_400_000),
      );
    }
    return total;
  }

  private toRentalRange(
    rentalFromValue: string,
    rentalToValue: string,
  ): { rentalFrom: Date; rentalTo: Date } {
    const toDateKey = (value: string, fieldLabel: string) => {
      const key = value.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) {
        throw new BadRequestException(fieldLabel + ' không hợp lệ.');
      }
      return key;
    };
    const fromKey = toDateKey(rentalFromValue, 'Ngày nhận áo dài');
    const toKey = toDateKey(rentalToValue, 'Ngày trả áo dài');
    return {
      rentalFrom: new Date(fromKey + 'T00:00:00.000+07:00'),
      rentalTo: new Date(toKey + 'T23:59:59.999+07:00'),
    };
  }

  private normalizeInventoryColor(value: string): string {
    const normalized = value.trim().toUpperCase();
    if (normalized === 'ĐỎ' || normalized === 'RED') return 'RED';
    if (normalized === 'TRẮNG' || normalized === 'WHITE') return 'WHITE';
    if (normalized === 'VÀNG' || normalized === 'GOLD') return 'GOLD';
    if (normalized === 'ĐEN' || normalized === 'BLACK') return 'BLACK';
    return normalized;
  }
  private toBusinessDateKey(value: Date): string {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: BUSINESS_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(value);
    const part = (type: string) =>
      parts.find((item) => item.type === type)?.value;
    return `${part('year')}-${part('month')}-${part('day')}`;
  }

  private async determineShopContractStatus(
    providerId: Types.ObjectId,
    session?: ClientSession,
  ): Promise<'LEGACY' | 'CONTRACT_ACTIVE' | 'CONTRACT_SUSPENDED'> {
    if (!this.bookingModel?.db?.collection) return 'LEGACY';
    const records = await this.bookingModel.db
      .collection('provider_contract_acceptances')
      .find({ providerId, scope: 'AO_DAI_RENTAL' }, { session })
      .toArray();
    if (!records || records.length === 0) return 'LEGACY';
    const active = records.find(
      (r: any) =>
        r.status === 'ACTIVE' &&
        (!r.revokedAt || new Date(r.revokedAt) > new Date()) &&
        new Date(r.acceptedAt) <= new Date(),
    );
    if (!active) return 'CONTRACT_SUSPENDED';
    return 'CONTRACT_ACTIVE';
  }

  private createBookingCode(): string {
    return `BK${Date.now().toString().slice(-8)}${Math.floor(
      10 + Math.random() * 90,
    )}`;
  }

  private toObjectId(
    value: Types.ObjectId | string,
    message: string,
  ): Types.ObjectId {
    if (!Types.ObjectId.isValid(value)) throw new BadRequestException(message);
    return new Types.ObjectId(value);
  }

  private async withTransactionRetry<T>(
    callback: (session: ClientSession) => Promise<T>,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < MAX_TRANSACTION_RETRIES; attempt += 1) {
      const session = await this.bookingModel.db.startSession();
      try {
        let result!: T;
        await session.withTransaction(async () => {
          result = await callback(session);
        });
        return result;
      } catch (error) {
        lastError = error;
        const retryable =
          (typeof (error as { hasErrorLabel?: unknown })?.hasErrorLabel ===
            'function' &&
            (
              error as { hasErrorLabel: (label: string) => boolean }
            ).hasErrorLabel('TransientTransactionError')) ||
          (error as { code?: number })?.code === 11000;
        if (!retryable || attempt === MAX_TRANSACTION_RETRIES - 1) throw error;
      } finally {
        await session.endSession();
      }
    }
    throw lastError;
  }
}
