import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Inject,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import {
  Booking,
  BookingDocument,
  BookingStatus,
  BookingType,
  PaymentStatus,
} from '../schemas/booking.schema';
import { BookingItem, BookingItemType, RentalScheduleSnapshot } from '../schemas/booking-item.schema';
import { Product } from '../../products/schemas/product.schema';
import { PhotographyPackage } from '../../products/schemas/photography-package.schema';
import { PromotionsService } from '../../products/services/promotions.service';
import { VoucherPricingService } from '../../products/services/voucher-pricing.service';
import {
  DiscountType,
  PromotionDocument,
} from '../../products/schemas/promotion.schema';
import { PaymentsService } from '../../payments/services/payments.service';
import { ProductsService } from '../../products/services/products.service';
import { DiscountCampaignService } from '../../products/services/discount-campaign.service';
import {
  calculateDailyRentalTotal,
  calculateHourlyRentalTotal,
  countRentalDays,
  toVnDayKey,
} from '../../products/utils/campaign-pricing.util';
import {
  Provider,
  ProviderStatus,
} from '../../providers/schemas/provider.schema';
import {
  PriceVersion,
  PriceTargetType,
} from '../../products/schemas/price-version.schema';
import {
  BookingScheduleType,
  BookingScheduleStatus,
} from '../schemas/booking-schedule.schema';
import {
  InventoryItem,
  ConditionStatus,
  InventoryItemStatus,
} from '../../products/schemas/inventory-item.schema';
import {
  InventoryReservation,
  InventoryReservationDocument,
  ReservationStatus,
} from '../../products/schemas/inventory-reservation.schema';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationType } from '../../notifications/schemas/notification.schema';
import { CreateBookingDto } from '../dto/create-booking.dto';
import { buildReservationOverlapFilter } from './reservation-overlap-filter';
import { CreateProductBookingDto } from '../dto/create-product-booking.dto';
import { CreatePhotographyBookingDto } from '../dto/create-photography-booking.dto';
import { BookingsRepository } from '../repositories/bookings.repository';
import { ContractPolicyService } from '../../contracts/contract-policy.service';
import { InventorySlotLeaseService } from './inventory-slot-lease.service';
import { ProductBusyCacheService } from './product-busy-cache.service';
import {
  ProviderSchedule,
  ScheduleType,
  ScheduleCapability,
} from '../../products/schemas/provider-schedule.schema';
import {
  ShopScheduleConfig,
  TimeSlotEngineService,
} from './time-slot-engine.service';
import {
  InventorySlotLease,
  InventorySlotLeaseDocument,
  SlotLeaseStatus,
} from '../schemas/inventory-slot-lease.schema';
import {
  TurnaroundStatus,
  createRentalFulfillment,
} from '../schemas/rental-fulfillment.types';
import { PolicyResolverService } from '../../system-policies/services/policy-resolver.service';
import {
  AodaiScheduleResolverService,
  enumerateVnDateKeys,
  parseClockToMinutes,
  ResolvedProviderSchedule,
  resolveAodaiScheduleFromRecords,
  toScheduleDateKey,
  validateRentalAgainstSchedule,
} from '../../products/services/aodai-schedule-resolver.service';

export interface BookingCreationServiceDeps {
  bookingsRepository: BookingsRepository;
  bookingModel: Model<BookingDocument>;
  productModel: Model<Product>;
  photoPackageModel?: Model<PhotographyPackage>;
  priceVersionModel?: Model<PriceVersion>;
  inventoryItemModel: Model<InventoryItem>;
  inventoryReservationModel: Model<InventoryReservation>;
  promotionsService?: PromotionsService;
  paymentsService?: PaymentsService;
  productsService?: ProductsService;
  notificationsService?: NotificationsService;
  providerModel: Model<Provider>;
  voucherPricingService: VoucherPricingService;
  leaseModel?: Model<InventorySlotLeaseDocument>;
  slotLeaseService: InventorySlotLeaseService;
  timeEngineService: TimeSlotEngineService;
  contractPolicyService?: ContractPolicyService;
  providerScheduleModel?: Model<ProviderSchedule>;
  productBusyCacheService?: ProductBusyCacheService;
  campaignService?: DiscountCampaignService;
  policyResolverService?: PolicyResolverService;
  scheduleResolver?: AodaiScheduleResolverService;
}

export function createBookingCreationServiceForTest(
  deps: BookingCreationServiceDeps,
): BookingCreationService {
  return new BookingCreationService(
    deps.bookingsRepository,
    deps.bookingModel,
    deps.productModel,
    deps.photoPackageModel || ({} as any),
    deps.priceVersionModel || ({} as any),
    deps.inventoryItemModel,
    deps.inventoryReservationModel,
    deps.promotionsService || ({} as any),
    deps.paymentsService || ({} as any),
    deps.productsService || ({} as any),
    deps.notificationsService || ({} as any),
    deps.providerModel,
    deps.voucherPricingService,
    deps.leaseModel || ({} as any),
    deps.slotLeaseService,
    deps.timeEngineService,
    deps.contractPolicyService,
    deps.providerScheduleModel,
    deps.productBusyCacheService,
    deps.campaignService,
    deps.policyResolverService,
    deps.scheduleResolver,
  );
}

@Injectable()
export class BookingCreationService {
  constructor(
    private readonly bookingsRepository: BookingsRepository,
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<BookingDocument>,
    @InjectModel(Product.name)
    private readonly productModel: Model<Product>,
    @InjectModel(PhotographyPackage.name)
    private readonly photoPackageModel: Model<PhotographyPackage>,
    @InjectModel(PriceVersion.name)
    private readonly priceVersionModel: Model<PriceVersion>,
    @InjectModel(InventoryItem.name)
    private readonly inventoryItemModel: Model<InventoryItem>,
    @InjectModel(InventoryReservation.name)
    private readonly inventoryReservationModel: Model<InventoryReservation>,
    private readonly promotionsService: PromotionsService,
    @Inject(forwardRef(() => PaymentsService))
    private readonly paymentsService: PaymentsService,
    private readonly productsService: ProductsService,
    private readonly notificationsService: NotificationsService,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<Provider>,
    private readonly voucherPricingService: VoucherPricingService,
    @InjectModel(InventorySlotLease.name)
    private readonly leaseModel: Model<InventorySlotLeaseDocument>,
    private readonly slotLeaseService: InventorySlotLeaseService,
    private readonly timeEngineService: TimeSlotEngineService,
    @Optional() private readonly contractPolicyService?: ContractPolicyService,
    @Optional()
    @InjectModel(ProviderSchedule.name)
    private readonly providerScheduleModel?: Model<ProviderSchedule>,
    @Optional()
    private readonly productBusyCacheService?: ProductBusyCacheService,
    @Optional()
    private readonly campaignService?: DiscountCampaignService,
    @Optional()
    private readonly policyResolverService?: PolicyResolverService,
    @Optional()
    private readonly scheduleResolver?: AodaiScheduleResolverService,
  ) {}

  private async getBookingHoldExpiresAt(): Promise<Date> {
    const holdPolicy = this.policyResolverService
      ? await this.policyResolverService.getBookingHoldPolicy().catch(() => null)
      : null;
    const holdMinutes = holdPolicy?.holdMinutes ?? 15;
    return new Date(Date.now() + holdMinutes * 60 * 1000);
  }

  private async getCancellationPolicySnapshot(
    providerId: Types.ObjectId,
    session?: any,
  ): Promise<
    | {
        refundRules: Array<{ noticeDays: number; refundPercent: number }>;
        additionalNotes?: string | null;
      }
    | undefined
  > {
    const query = this.providerModel
      .findById(providerId)
      .select('policies.cancellationPolicyConfig');
    if (session) query.session(session);
    const provider = await query.lean();
    const config = (provider as any)?.policies?.cancellationPolicyConfig;
    if (!Array.isArray(config?.refundRules) || config.refundRules.length === 0) {
      return undefined;
    }
    const refundRules = config.refundRules
      .filter(
        (rule: any) =>
          Number.isInteger(rule?.noticeDays) &&
          rule.noticeDays >= 0 &&
          rule.noticeDays <= 365 &&
          Number.isFinite(rule?.refundPercent) &&
          rule.refundPercent >= 0 &&
          rule.refundPercent <= 100,
      )
      .map((rule: any) => ({
        noticeDays: rule.noticeDays,
        refundPercent: rule.refundPercent,
      }));
    return refundRules.length
      ? { refundRules, additionalNotes: config.additionalNotes || null }
      : undefined;
  }

  private async resolveAodaiProviderSchedule(
    providerId: Types.ObjectId,
    session?: any,
  ): Promise<ResolvedProviderSchedule | null> {
    if (this.scheduleResolver) {
      return this.scheduleResolver.resolveForProvider(providerId, session);
    }
    if (!this.providerScheduleModel) return null;
    const query = this.providerScheduleModel.find({
      providerId,
      $or: [
        { capability: null },
        { capability: ScheduleCapability.AodaiRental },
      ],
    });
    const sessionQuery =
      session && typeof query.session === 'function'
        ? query.session(session) || query
        : query;
    const leanOrQuery =
      sessionQuery && typeof sessionQuery.lean === 'function'
        ? sessionQuery.lean()
        : sessionQuery;
    const schedules =
      leanOrQuery && typeof leanOrQuery.exec === 'function'
        ? await leanOrQuery.exec()
        : await leanOrQuery;
    return resolveAodaiScheduleFromRecords(schedules || []);
  }

  private async getProviderScheduleConfig(
    providerId: Types.ObjectId,
    session?: any,
  ): Promise<ShopScheduleConfig | undefined> {
    try {
      const resolved = await this.resolveAodaiProviderSchedule(
        providerId,
        session,
      );
      if (!resolved || !resolved.hasSchedule) return undefined;
      return resolved.toShopScheduleConfig();
    } catch {
      return undefined;
    }
  }

  private async validateAndResolveRentalWindow(params: {
    providerId: Types.ObjectId | null;
    rentalType: 'DAILY' | 'HOURLY';
    fromDateInput: string | Date;
    toDateInput?: string | Date | null;
    timeSlot?: string | null;
    turnaroundSlots: number;
    session?: any;
  }): Promise<{
    reservedFrom: Date;
    contractualRentalTo: Date;
    reservedTo: Date;
    reservedToForTurnaround: Date;
    scheduleConfig?: ShopScheduleConfig;
    scheduleSnapshot: RentalScheduleSnapshot;
    startSlotIndex: number;
    rentalSlotCount: number;
    rentalDurationHours: number;
    dateKey: string;
  }> {
    const {
      providerId,
      rentalType,
      fromDateInput,
      toDateInput,
      timeSlot,
      turnaroundSlots,
      session,
    } = params;

    const resolved = providerId
      ? await this.resolveAodaiProviderSchedule(providerId, session)
      : null;

    if (rentalType === 'HOURLY') {
      if (!timeSlot || !timeSlot.includes('-')) {
        throw new BadRequestException(
          'Thuê theo giờ yêu cầu khung giờ hợp lệ (ví dụ "07:00-09:00").',
        );
      }
      const { startSlotIndex, rentalSlotCount } = this.timeEngineService
        ? this.timeEngineService.parseAndValidateTimeSlot(timeSlot)
        : { startSlotIndex: 1, rentalSlotCount: 1 };

      const [startStr, endStr] = timeSlot.split('-').map((s) => s.trim());
      const [sh, sm] = startStr.split(':').map(Number);
      const [eh, em] = endStr.split(':').map(Number);
      const dateKey = toScheduleDateKey(fromDateInput);

      if (resolved) {
        const check = validateRentalAgainstSchedule(resolved, {
          rentalType: 'HOURLY',
          fromDateKey: dateKey,
          toDateKey: dateKey,
          startTime: startStr,
          endTime: endStr,
        });
        if (!check.valid) {
          throw new BadRequestException(check.message);
        }
      }

      const { year, month, day } = this.timeEngineService.parseDateStr(dateKey);
      const reservedFrom = this.timeEngineService.makeVnDate(
        year,
        month,
        day,
        sh,
        sm,
      );
      const contractualRentalTo = this.timeEngineService.makeVnDate(
        year,
        month,
        day,
        eh,
        em,
      );
      const rentalDurationHours = (contractualRentalTo.getTime() - reservedFrom.getTime()) / (60 * 60 * 1000);

      const workingHoursByDate = resolved
        ? { [dateKey]: resolved.getDaySchedule(dateKey).workingHours }
        : undefined;
      const scheduleConfig = resolved?.hasSchedule
        ? resolved.toShopScheduleConfig()
        : undefined;
      const reservedToForTurnaround = this.timeEngineService
        .calculateTurnaroundAvailableFromExact(contractualRentalTo, turnaroundSlots, scheduleConfig);

      const scheduleSnapshot: RentalScheduleSnapshot = {
        capability: 'AODAI_RENTAL',
        rentalType: 'HOURLY',
        startDateKey: dateKey,
        endDateKey: dateKey,
        pickupTime: `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}`,
        returnTime: `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`,
        pickupAt: reservedFrom,
        returnAt: contractualRentalTo,
        timeSlot: `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}-${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`,
        workingHoursByDate,
        turnaroundSlotsSnapshot: turnaroundSlots,
        capturedAt: new Date(),
      };

      return {
        reservedFrom,
        contractualRentalTo,
        reservedTo: contractualRentalTo,
        reservedToForTurnaround,
        scheduleConfig,
        scheduleSnapshot,
        startSlotIndex,
        rentalSlotCount,
        rentalDurationHours,
        dateKey,
      };
    }

    // DAILY
    const fromDateKey = toScheduleDateKey(fromDateInput);
    const toDateKey = toDateInput
      ? toScheduleDateKey(toDateInput)
      : fromDateKey;
    if (toDateKey < fromDateKey) {
      throw new BadRequestException(
        'Ngày trả đồ không thể nhỏ hơn ngày nhận đồ.',
      );
    }

    let pickupTime = '07:00';
    let returnTime = '21:00';
    let workingHoursByDate:
      | Record<string, Array<{ start: string; end: string }>>
      | undefined;

    if (resolved) {
      const check = validateRentalAgainstSchedule(resolved, {
        rentalType: 'DAILY',
        fromDateKey,
        toDateKey,
      });
      if (!check.valid) {
        throw new BadRequestException(check.message);
      }
      pickupTime = check.startDay.pickupTime || '07:00';
      returnTime = check.endDay.returnTime || '21:00';
      workingHoursByDate = {};
      for (const key of enumerateVnDateKeys(fromDateKey, toDateKey)) {
        workingHoursByDate[key] = resolved.getDaySchedule(key).workingHours;
      }
    }

    const openMin = parseClockToMinutes(pickupTime) ?? 420;
    const closeMin = parseClockToMinutes(returnTime) ?? 1260;

    const { year: fy, month: fm, day: fd } =
      this.timeEngineService.parseDateStr(fromDateKey);
    const { year: ty, month: tm, day: td } =
      this.timeEngineService.parseDateStr(toDateKey);

    const reservedFrom = this.timeEngineService.makeVnDate(
      fy,
      fm,
      fd,
      Math.floor(openMin / 60),
      openMin % 60,
    );
    const contractualRentalTo = this.timeEngineService.makeVnDate(
      ty,
      tm,
      td,
      Math.floor(closeMin / 60),
      closeMin % 60,
    );

    const turnaroundDayUtc = new Date(Date.UTC(ty, tm - 1, td + 1));
    const reservedToForTurnaround = new Date(
      `${turnaroundDayUtc.toISOString().slice(0, 10)}T23:59:59.999+07:00`,
    );

    const scheduleSnapshot: RentalScheduleSnapshot = {
      capability: 'AODAI_RENTAL',
      rentalType: 'DAILY',
      startDateKey: fromDateKey,
      endDateKey: toDateKey,
      pickupTime,
      returnTime,
      pickupAt: reservedFrom,
      returnAt: contractualRentalTo,
      timeSlot: null,
      workingHoursByDate,
      turnaroundSlotsSnapshot: turnaroundSlots,
      capturedAt: new Date(),
    };

    return {
      reservedFrom,
      contractualRentalTo,
      reservedTo: contractualRentalTo,
      reservedToForTurnaround,
      scheduleConfig: resolved?.hasSchedule
        ? resolved.toShopScheduleConfig()
        : undefined,
      scheduleSnapshot,
      startSlotIndex: 1,
      rentalSlotCount: 1,
      rentalDurationHours: (contractualRentalTo.getTime() - reservedFrom.getTime()) / (60 * 60 * 1000),
      dateKey: fromDateKey,
    };
  }

  private buildProviderPickupLocationSnapshot(provider: any) {
    if (!provider) return undefined;
    const useBusiness =
      provider?.rentalSettings?.useBusinessAddressForPickup !== false;
    const customLoc = provider?.rentalSettings?.pickupLocation;
    const loc = !useBusiness && customLoc ? customLoc : provider?.address;
    if (!loc) return undefined;
    // Preserve atomic address parts.  Concatenating ward/district/city here
    // and storing them again as fields caused duplicated contract addresses.
    const address =
      (loc.addressLine || loc.address || loc.fullAddress || '').trim() ||
      'Tại cửa hàng đối tác';
    const hasValidGeo =
      Array.isArray(loc?.geo?.coordinates) && loc.geo.coordinates.length === 2;
    return {
      // There is currently one business and one optional custom pickup point
      // per provider.  The key is server-derived and is forward-compatible
      // with a future ProviderRentalLocation collection.
      locationKey: `${useBusiness ? 'BUSINESS_ADDRESS' : 'CUSTOM_PICKUP_LOCATION'}:${provider?._id?.toString?.() || provider?.id || 'UNKNOWN'}`,
      address,
      ...(loc.ward ? { ward: loc.ward } : {}),
      ...(loc.district ? { district: loc.district } : {}),
      ...(loc.city ? { city: loc.city } : {}),
      geo: hasValidGeo
        ? {
            type: 'Point' as const,
            coordinates: [
              Number(loc.geo.coordinates[0]),
              Number(loc.geo.coordinates[1]),
            ] as [number, number],
          }
        : null,
    };
  }

  private async determineShopContractStatus(
    providerId: Types.ObjectId,
    session?: any,
  ): Promise<'LEGACY' | 'CONTRACT_ACTIVE' | 'CONTRACT_SUSPENDED'> {
    if (
      this.contractPolicyService &&
      typeof this.contractPolicyService
        .getProviderContractParticipationStatus === 'function'
    ) {
      const res =
        await this.contractPolicyService.getProviderContractParticipationStatus(
          providerId,
          session,
        );
      return res.status;
    }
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

  private normalizeColor(colorStr?: string | null): string {
    if (!colorStr) return 'WHITE';
    const norm = colorStr.trim().toUpperCase();
    if (norm === 'ĐỎ' || norm === 'RED') return 'RED';
    if (norm === 'TRẮNG' || norm === 'WHITE') return 'WHITE';
    if (norm === 'VÀNG' || norm === 'GOLD') return 'GOLD';
    if (norm === 'ĐEN' || norm === 'BLACK') return 'BLACK';
    return norm;
  }

  private parseTimeSlot(slot: string): { start: number; end: number } {
    const dashIdx = slot.indexOf('-');
    const startHour = parseInt(slot.substring(0, dashIdx).split(':')[0]);
    const endHour = parseInt(slot.substring(dashIdx + 1).split(':')[0]);
    return { start: startHour, end: endHour };
  }

  private isTimeSlotOverlap(slot1: string, slot2: string): boolean {
    try {
      const t1 = this.parseTimeSlot(slot1);
      const t2 = this.parseTimeSlot(slot2);
      return t1.start < t2.end && t2.start < t1.end;
    } catch {
      return false;
    }
  }

  private async getBusySchedulesForProduct(productId: string): Promise<{
    bookedDates: string[];
    bookedSlots: { date: string; timeSlot: string }[];
    variantBookedDates: Record<string, string[]>;
    variantBookedSlots: Record<string, { date: string; timeSlot: string }[]>;
  }> {
    const activeBookings = await this.bookingsRepository.findBookings({
      status: {
        $nin: [
          BookingStatus.Cancelled,
          BookingStatus.Completed,
          BookingStatus.Returned,
          BookingStatus.Refunded,
        ],
      },
    });
    const activeBookingIds = activeBookings.map((b) => b._id);

    const items = await this.bookingsRepository.findBookingItems({
      bookingId: { $in: activeBookingIds },
      productId: new Types.ObjectId(productId),
    });

    const bookedDates = new Set<string>();
    const bookedSlots: { date: string; timeSlot: string }[] = [];
    const variantDates = new Map<string, Set<string>>();
    const variantSlots = new Map<
      string,
      { date: string; timeSlot: string }[]
    >();

    items.forEach((item) => {
      if (item.rentalType === 'DAILY') {
        if (item.rentalFrom && item.rentalTo) {
          const start = new Date(item.rentalFrom);
          const end = new Date(item.rentalTo);
          const current = new Date(start);
          while (current <= end) {
            const dateStr = current.toLocaleDateString('en-CA', {
              timeZone: 'Asia/Ho_Chi_Minh',
            });
            bookedDates.add(dateStr);
            const key = `${String(item.selectedSize || 'M')
              .trim()
              .toUpperCase()}_${this.normalizeColor(item.selectedColor)}`;
            if (!variantDates.has(key)) variantDates.set(key, new Set());
            variantDates.get(key)!.add(dateStr);
            current.setDate(current.getDate() + 1);
          }
        }
      } else if (item.rentalType === 'HOURLY') {
        if (item.shootDate && item.shootTimeSlot) {
          const dateStr = new Date(item.shootDate).toLocaleDateString('en-CA', {
            timeZone: 'Asia/Ho_Chi_Minh',
          });
          bookedSlots.push({ date: dateStr, timeSlot: item.shootTimeSlot });
          const key = `${String(item.selectedSize || 'M')
            .trim()
            .toUpperCase()}_${this.normalizeColor(item.selectedColor)}`;
          if (!variantSlots.has(key)) variantSlots.set(key, []);
          variantSlots
            .get(key)!
            .push({ date: dateStr, timeSlot: item.shootTimeSlot });
        }
      }
    });

    return {
      bookedDates: Array.from(bookedDates),
      bookedSlots,
      variantBookedDates: Object.fromEntries(
        Array.from(variantDates.entries()).map(([key, dates]) => [
          key,
          Array.from(dates),
        ]),
      ),
      variantBookedSlots: Object.fromEntries(variantSlots.entries()),
    };
  }

  private async getBusySchedulesForProvider(providerId: string): Promise<{
    bookedDates: string[];
    bookedSlots: { date: string; timeSlot: string }[];
  }> {
    const activeBookings = await this.bookingsRepository.findBookings({
      status: {
        $nin: [
          BookingStatus.Cancelled,
          BookingStatus.Completed,
          BookingStatus.Returned,
          BookingStatus.Refunded,
        ],
      },
    });
    const activeBookingIds = activeBookings.map((b) => b._id);

    const items = await this.bookingsRepository.findBookingItems({
      bookingId: { $in: activeBookingIds },
      providerId: new Types.ObjectId(providerId),
      itemType: BookingItemType.PhotographyPackage,
    });

    const bookedDates = new Set<string>();
    const bookedSlots: { date: string; timeSlot: string }[] = [];

    items.forEach((item) => {
      if (item.shootDate && item.shootTimeSlot) {
        const dateStr = new Date(item.shootDate).toLocaleDateString('en-CA', {
          timeZone: 'Asia/Ho_Chi_Minh',
        });
        bookedSlots.push({ date: dateStr, timeSlot: item.shootTimeSlot });
      }
    });

    return {
      bookedDates: Array.from(bookedDates),
      bookedSlots,
    };
  }

  async createBooking(
    userIdStr: string,
    dto: CreateBookingDto,
    idempotencyKey?: string,
  ): Promise<BookingDocument> {
    if (!Array.isArray(dto?.items) || dto.items.length === 0) {
      throw new BadRequestException('Đơn hàng phải có ít nhất 1 sản phẩm.');
    }
    if (dto.items.length > 20) {
      throw new BadRequestException(
        'Mỗi đơn hàng chỉ hỗ trợ tối đa 20 mục sản phẩm.',
      );
    }

    const todayStr = new Date().toISOString().split('T')[0];
    for (const item of dto.items) {
      if (item.quantity !== undefined) {
        if (
          typeof item.quantity !== 'number' ||
          !Number.isInteger(item.quantity) ||
          item.quantity < 1 ||
          item.quantity > 10
        ) {
          throw new BadRequestException(
            'Số lượng sản phẩm phải là số nguyên từ 1 đến 10.',
          );
        }
      }
      if (item.productId && !Types.ObjectId.isValid(item.productId)) {
        throw new BadRequestException(
          `Mã sản phẩm không hợp lệ: ${item.productId}`,
        );
      }
      if (
        item.photographyPackageId &&
        !Types.ObjectId.isValid(item.photographyPackageId)
      ) {
        throw new BadRequestException(
          `Mã gói chụp không hợp lệ: ${item.photographyPackageId}`,
        );
      }
      if (item.rentalFrom) {
        const parsedFrom = new Date(item.rentalFrom);
        if (Number.isNaN(parsedFrom.getTime())) {
          throw new BadRequestException('Ngày nhận đồ không hợp lệ.');
        }
        const itemDateStr = parsedFrom.toISOString().split('T')[0];
        if (itemDateStr < todayStr) {
          throw new BadRequestException(
            'Ngày bắt đầu thuê áo dài không thể nằm trong quá khứ.',
          );
        }
      }
      if (item.rentalTo) {
        const parsedTo = new Date(item.rentalTo);
        if (Number.isNaN(parsedTo.getTime())) {
          throw new BadRequestException('Ngày trả đồ không hợp lệ.');
        }
        if (item.rentalFrom && parsedTo < new Date(item.rentalFrom)) {
          throw new BadRequestException(
            'Ngày trả đồ không thể nhỏ hơn ngày nhận đồ.',
          );
        }
      }
      if (item.shootDate) {
        const parsedShoot = new Date(item.shootDate);
        if (Number.isNaN(parsedShoot.getTime())) {
          throw new BadRequestException('Ngày chụp ảnh không hợp lệ.');
        }
        const itemDateStr = parsedShoot.toISOString().split('T')[0];
        if (itemDateStr < todayStr) {
          throw new BadRequestException(
            'Ngày đặt lịch chụp ảnh không thể nằm trong quá khứ.',
          );
        }
      }
    }

    const customerId = new Types.ObjectId(userIdStr);
    const normalizedIdempotencyKey = idempotencyKey?.trim() || undefined;
    if (normalizedIdempotencyKey && normalizedIdempotencyKey.length > 160) {
      throw new BadRequestException('Idempotency-Key tối đa 160 ký tự.');
    }
    if (normalizedIdempotencyKey) {
      const existing = await this.bookingsRepository.findOneBooking({
        customerId,
        rentalCheckoutIdempotencyKey: normalizedIdempotencyKey,
      });
      if (existing) return existing;
    }
    await this.assertCustomerNotRestricted(customerId);

    const session = await this.bookingsRepository.startSession();
    session.startTransaction();

    const bookingCode = `B${Date.now().toString().slice(-8)}${Math.floor(10 + Math.random() * 90)}`;

    let subTotal = 0;
    const itemDetails: Array<Partial<BookingItem>> = [];
    const providerIdsSet = new Set<string>();
    const rentalProviderIdsSet = new Set<string>();
    const reservationsCreated: InventoryReservationDocument[] = [];
    let booking: BookingDocument | null = null;
    const promotionId: Types.ObjectId | null = null;

    try {
      for (const item of dto.items) {
        let unitPrice = 0;
        let depositAmount = 0;
        let providerId: Types.ObjectId | null = null;
        let itemType: BookingItemType;
        let reservedFrom: Date | null = null;
        let reservedTo: Date | null = null;

        if (item.productId) {
          const product = await this.productModel
            .findById(item.productId)
            .session(session);
          if (!product) {
            throw new NotFoundException(`Product not found: ${item.productId}`);
          }
          providerId = product.providerId;
          itemType = BookingItemType.Product;
          depositAmount = product.depositAmount;

          let providerInfo = null;
          if (providerId) {
            providerIdsSet.add(providerId.toString());
            rentalProviderIdsSet.add(providerId.toString());
            providerInfo = await this.providerModel
              .findById(providerId)
              .session(session);
            if (
              !providerInfo ||
              providerInfo.status !== ProviderStatus.Active
            ) {
              throw new BadRequestException(
                'Cửa hàng đối tác hoặc nhiếp ảnh gia hiện không hoạt động hoặc đang bị tạm đình chỉ.',
              );
            }
          }

          const campaign =
            this.campaignService && providerId
              ? await this.campaignService.getActiveCampaign(providerId)
              : null;

          const rType = item.rentalType === 'HOURLY' ? 'HOURLY' : 'DAILY';
          if (rType === 'HOURLY') {
            let durationHours = 2;
            if (item.shootTimeSlot) {
              const parts = item.shootTimeSlot.split('-');
              const startSlot = parts[0]?.trim();
              const endSlot = parts[1]?.trim();
              if (startSlot && endSlot) {
                const [sh, sm] = startSlot.split(':').map(Number);
                const [eh, em] = endSlot.split(':').map(Number);
                const sDate = new Date();
                sDate.setHours(sh, sm, 0, 0);
                const eDate = new Date();
                eDate.setHours(eh, em, 0, 0);
                durationHours = Math.max(
                  (eDate.getTime() - sDate.getTime()) / (1000 * 60 * 60),
                  2,
                );
              }
            }
            unitPrice = calculateHourlyRentalTotal(
              product.basePrice,
              product.hourlyPrice,
              campaign,
              item.shootDate ?? new Date(),
              durationHours,
            ).total;
          } else {
            let rentalStart = new Date();
            let rentalEnd = rentalStart;
            let durationDays = 1;
            if (item.rentalFrom && item.rentalTo) {
              const start = new Date(item.rentalFrom);
              const end = new Date(item.rentalTo);
              if (
                !isNaN(start.getTime()) &&
                !isNaN(end.getTime()) &&
                end >= start
              ) {
                rentalStart = start;
                rentalEnd = end;
                durationDays = countRentalDays(rentalStart, rentalEnd);
              }
            }
            unitPrice = campaign
              ? calculateDailyRentalTotal(
                  product.basePrice,
                  campaign,
                  rentalStart,
                  rentalEnd,
                ).total
              : product.basePrice * durationDays;
          }

          let upfrontBlock: any = null;
          const turnaroundSlots =
            providerInfo?.rentalSettings?.turnaroundSlots ?? 1;
          let useSlotLeases = !!providerInfo?.useSlotLeases;

          let contractualRentalTo: Date | null = null;
          let reservedToForTurnaround: Date | null = null;
          let scheduleSnapshot: RentalScheduleSnapshot | undefined = undefined;

          if (rType === 'HOURLY') {
            const hourlyDateInput = item.shootDate || item.rentalFrom;
            if (!hourlyDateInput) {
              throw new BadRequestException(
                'Thuê theo giờ yêu cầu ngày thuê hợp lệ.',
              );
            }
            let effectiveTimeSlot = item.shootTimeSlot;
            if (!effectiveTimeSlot && item.rentalFrom && item.rentalTo) {
              const sParts = this.timeEngineService.getVnParts(
                new Date(item.rentalFrom),
              );
              const eParts = this.timeEngineService.getVnParts(
                new Date(item.rentalTo),
              );
              effectiveTimeSlot = `${String(sParts.hour).padStart(2, '0')}:${String(sParts.minute).padStart(2, '0')}-${String(eParts.hour).padStart(2, '0')}:${String(eParts.minute).padStart(2, '0')}`;
            }
            // Existing lease rows encode only the old 07:00-21:00, two-hour grid.
            // Dynamic slots rely on the exact InventoryReservation overlap guard instead.
            useSlotLeases = useSlotLeases && /^(07|09|11|13|15|17|19):00-(09|11|13|15|17|19|21):00$/.test((effectiveTimeSlot || '').replace(/\s/g, ''));

            const windowRes = await this.validateAndResolveRentalWindow({
              providerId,
              rentalType: 'HOURLY',
              fromDateInput: hourlyDateInput,
              timeSlot: effectiveTimeSlot,
              turnaroundSlots,
              session,
            });

            reservedFrom = windowRes.reservedFrom;
            reservedTo = windowRes.reservedTo;
            contractualRentalTo = windowRes.contractualRentalTo;
            reservedToForTurnaround = windowRes.reservedToForTurnaround;
            scheduleSnapshot = windowRes.scheduleSnapshot;

            unitPrice = calculateHourlyRentalTotal(
              product.basePrice,
              product.hourlyPrice,
              campaign,
              reservedFrom,
              windowRes.rentalDurationHours,
            ).total;

            if (useSlotLeases) {
              if (!this.timeEngineService || !this.slotLeaseService) {
                throw new BadRequestException(
                  'Hệ thống slot lease chưa sẵn sàng để xử lý đơn hàng.',
                );
              }
              if (!reservedFrom || !providerId) {
                throw new BadRequestException(
                  'Thiếu thông tin thời gian hoặc nhà cung cấp cho đơn thuê slot.',
                );
              }
              upfrontBlock = this.timeEngineService.calculateUpfrontBlock(
                windowRes.dateKey,
                windowRes.startSlotIndex,
                windowRes.rentalSlotCount,
                turnaroundSlots,
                windowRes.scheduleConfig,
              );
              if (!upfrontBlock) {
                throw new BadRequestException(
                  'Không thể tính toán khung giờ thuê (upfront block).',
                );
              }
            }
          } else {
            if (!item.rentalFrom || !item.rentalTo) {
              throw new BadRequestException(
                'Thuê theo ngày yêu cầu ngày nhận và ngày trả đồ.',
              );
            }
            const windowRes = await this.validateAndResolveRentalWindow({
              providerId,
              rentalType: 'DAILY',
              fromDateInput: item.rentalFrom,
              toDateInput: item.rentalTo,
              turnaroundSlots,
              session,
            });
            reservedFrom = windowRes.reservedFrom;
            reservedTo = windowRes.reservedTo;
            contractualRentalTo = windowRes.contractualRentalTo;
            reservedToForTurnaround = windowRes.reservedToForTurnaround;
            scheduleSnapshot = windowRes.scheduleSnapshot;
          }

          if (reservedFrom && reservedTo) {
            const sizeVal = item.selectedSize
              ? item.selectedSize.toUpperCase()
              : 'M';
            const colorVal = this.normalizeColor(item.selectedColor);

            if (product.sizes && product.sizes.length > 0) {
              const isSizeSupported = product.sizes.some(
                (s) => s.trim().toUpperCase() === sizeVal,
              );
              if (!isSizeSupported) {
                throw new BadRequestException(
                  `Kích cỡ ${item.selectedSize || 'M'} không khả dụng cho sản phẩm ${product.name}. Các kích cỡ khả dụng: ${product.sizes.join(', ')}`,
                );
              }
            }
            if (product.colors && product.colors.length > 0) {
              const isColorSupported = product.colors.some(
                (c) => this.normalizeColor(c) === colorVal,
              );
              if (!isColorSupported) {
                throw new BadRequestException(
                  `Màu sắc ${item.selectedColor || 'WHITE'} không khả dụng cho sản phẩm ${product.name}. Các màu khả dụng: ${product.colors.join(', ')}`,
                );
              }
            }

            const inventoryItems = await this.inventoryItemModel
              .find({
                productId: new Types.ObjectId(item.productId),
                size: sizeVal,
                color: colorVal,
                conditionStatus: {
                  $nin: [ConditionStatus.Locked, ConditionStatus.Retired],
                },
                $or: [
                  { status: InventoryItemStatus.Available },
                  {
                    status: InventoryItemStatus.Cleaning,
                    operationalAvailableFrom: { $ne: null, $lte: reservedFrom },
                  },
                ],
              })
              .session(session);

            const qty = item.quantity || 1;
            const allowAutoInventory =
              process.env.NODE_ENV === 'development' ||
              process.env.ALLOW_DEMO_INVENTORY_AUTO_CREATE === 'true';
            if (inventoryItems.length < qty) {
              if (allowAutoInventory && qty <= 10) {
                const needed = qty - inventoryItems.length;
                for (let k = 0; k < needed; k++) {
                  const sku =
                    `AD-${item.productId.toString().slice(-6)}-${sizeVal}-${colorVal}-${Math.floor(100 + Math.random() * 900)}`.toUpperCase();
                  const newItem = new this.inventoryItemModel({
                    productId: new Types.ObjectId(item.productId),
                    sku,
                    size: sizeVal,
                    color: colorVal,
                    conditionStatus: ConditionStatus.Good,
                    status: InventoryItemStatus.Available,
                  });
                  await newItem.save({ session });
                  inventoryItems.push(newItem);
                }
              } else {
                throw new BadRequestException(
                  `Sản phẩm ${product.name} chỉ còn ${inventoryItems.length} chiếc khả dụng.`,
                );
              }
            }

            const isHourly = rType === 'HOURLY';
            const targetEnd = reservedToForTurnaround || reservedTo;
            const now = new Date();
            const overlapFilter = buildReservationOverlapFilter(
              reservedFrom,
              targetEnd,
              isHourly,
              now,
            );

            const conflictingReservations = await this.inventoryReservationModel
              .find({
                inventoryItemId: { $in: inventoryItems.map((i) => i._id) },
                ...overlapFilter,
              })
              .session(session);

            const busyInventoryItemIds = new Set(
              conflictingReservations.map((res) =>
                res.inventoryItemId.toString(),
              ),
            );

            if (useSlotLeases && upfrontBlock && this.leaseModel) {
              const allSlotFilters = [
                ...upfrontBlock.rentalSlots.map((s: any) => ({
                  dateStr: s.dateStr,
                  slotIndex: s.slotIndex,
                })),
                ...upfrontBlock.turnaroundSlots.map((s: any) => ({
                  dateStr: s.dateStr,
                  slotIndex: s.slotIndex,
                })),
              ];
              if (allSlotFilters.length > 0) {
                const busyLeases =
                  (await this.leaseModel
                    .find({
                      inventoryItemId: {
                        $in: inventoryItems.map((i) => i._id),
                      },
                      $or: allSlotFilters,
                      $and: [
                        {
                          $or: [
                            { status: SlotLeaseStatus.Confirmed },
                            {
                              status: SlotLeaseStatus.Temp,
                              expiresAt: { $gt: new Date() },
                            },
                          ],
                        },
                      ],
                    })
                    .session(session)
                    .lean()) || [];
                for (const bl of busyLeases) {
                  busyInventoryItemIds.add(bl.inventoryItemId.toString());
                }
              }
            } else if (
              !upfrontBlock &&
              this.leaseModel &&
              reservedFrom &&
              targetEnd
            ) {
              const dateStrs: string[] = [];
              const cur = new Date(reservedFrom);
              const end = new Date(targetEnd);
              while (cur <= end) {
                const dStr = cur.toLocaleDateString('en-CA', {
                  timeZone: 'Asia/Ho_Chi_Minh',
                });
                if (!dateStrs.includes(dStr)) dateStrs.push(dStr);
                cur.setDate(cur.getDate() + 1);
              }
              const endStr = end.toLocaleDateString('en-CA', {
                timeZone: 'Asia/Ho_Chi_Minh',
              });
              if (!dateStrs.includes(endStr)) dateStrs.push(endStr);

              if (dateStrs.length > 0) {
                const busyDailyLeases =
                  (await this.leaseModel
                    .find({
                      inventoryItemId: {
                        $in: inventoryItems.map((i) => i._id),
                      },
                      dateStr: { $in: dateStrs },
                      $and: [
                        {
                          $or: [
                            { status: SlotLeaseStatus.Confirmed },
                            {
                              status: SlotLeaseStatus.Temp,
                              expiresAt: { $gt: new Date() },
                            },
                          ],
                        },
                      ],
                    })
                    .session(session)
                    .lean()) || [];
                for (const bl of busyDailyLeases) {
                  busyInventoryItemIds.add(bl.inventoryItemId.toString());
                }
              }
            }

            const availableItems = inventoryItems.filter(
              (i) => !busyInventoryItemIds.has(i._id.toString()),
            );

            if (availableItems.length < qty) {
              throw new BadRequestException(
                `Sản phẩm ${product.name} đã được đặt kín lịch hoặc không đủ số lượng trong khoảng thời gian này. (Yêu cầu: ${qty}, Sẵn sàng: ${availableItems.length})`,
              );
            }

            const selectedItems = availableItems.slice(0, qty);
            const itemReservations: InventoryReservationDocument[] = [];

            for (const availableItem of selectedItems) {
              if (typeof this.inventoryItemModel.updateOne === 'function') {
                await this.inventoryItemModel.updateOne(
                  { _id: availableItem._id },
                  { $inc: { reservationLockVersion: 1 } },
                  { session },
                );
              }

              const itemReservation = new this.inventoryReservationModel({
                inventoryItemId: availableItem._id,
                bookingId: new Types.ObjectId(),
                bookingItemId: new Types.ObjectId(),
                reservedFrom,
                reservedTo: reservedToForTurnaround || reservedTo,
                status: ReservationStatus.TempReserved,
                expiresAt: new Date(Date.now() + 30 * 60 * 1000),
              });
              await itemReservation.save({ session });

              const allOverlapping = await this.inventoryReservationModel
                .find({
                  inventoryItemId: availableItem._id,
                  ...overlapFilter,
                })
                .session(session)
                .sort({ _id: 1 });

              if (allOverlapping.length > 1) {
                const winner = allOverlapping[0];
                if (winner._id.toString() !== itemReservation._id.toString()) {
                  for (const res of itemReservations) {
                    await this.inventoryReservationModel
                      .deleteOne({ _id: res._id })
                      .session(session);
                  }
                  for (const res of reservationsCreated) {
                    await this.inventoryReservationModel
                      .deleteOne({ _id: res._id })
                      .session(session);
                  }
                  await this.inventoryReservationModel
                    .deleteOne({ _id: itemReservation._id })
                    .session(session);
                  throw new BadRequestException(
                    `Sản phẩm ${product.name} vừa bị người khác nhanh tay đặt trước. Vui lòng thử lại!`,
                  );
                }
              }
              itemReservations.push(itemReservation);
              reservationsCreated.push(itemReservation);
            }

            const comboDiscountPercent =
              dto.bookingType === BookingType.Combo && providerInfo
                ? providerInfo.comboDiscountPercent !== undefined
                  ? providerInfo.comboDiscountPercent
                  : 10
                : 0;

            const pickupLocationSnapshot =
              this.buildProviderPickupLocationSnapshot(providerInfo);

            for (const availableItem of selectedItems) {
              subTotal += unitPrice;
              const comboDiscountAmount = Math.round(
                unitPrice * (comboDiscountPercent / 100),
              );

              itemDetails.push({
                providerId,
                itemType,
                productId: new Types.ObjectId(item.productId),
                inventoryItemId: availableItem._id,
                photographyPackageId: null,
                priceVersionId: new Types.ObjectId(),
                unitPrice,
                depositAmount,
                replacementValue: product.replacementValue ?? null,
                quantity: 1,
                rentalFrom: reservedFrom,
                rentalTo: contractualRentalTo || reservedTo,
                shootDate: item.shootDate ? new Date(item.shootDate) : null,
                shootTimeSlot: item.shootTimeSlot || null,
                customRequests: item.customRequests || '',
                referenceImage: item.referenceImage || null,
                selectedSize: sizeVal,
                selectedColor: colorVal,
                rentalType: rType,
                comboDiscountPercent,
                comboDiscountAmount,
                ...(pickupLocationSnapshot
                  ? { pickupReturnLocationSnapshot: pickupLocationSnapshot }
                  : {}),
                ...(scheduleSnapshot ? { scheduleSnapshot } : {}),
                ...(upfrontBlock
                  ? { upfrontBlock, turnaroundSlots, useSlotLeases: true }
                  : {}),
              } as any);
            }
          }
        } else if (item.photographyPackageId) {
          const pkg = await this.photoPackageModel
            .findById(item.photographyPackageId)
            .session(session);
          if (!pkg) {
            throw new NotFoundException(
              `Photography package not found: ${item.photographyPackageId}`,
            );
          }
          providerId = pkg.providerId;
          itemType = BookingItemType.PhotographyPackage;
          unitPrice = pkg.price;
          depositAmount = pkg.price; // 100% thanh toán trước cho gói chụp

          let providerInfo = null;
          if (providerId) {
            providerIdsSet.add(providerId.toString());
            providerInfo = await this.providerModel
              .findById(providerId)
              .session(session);
            if (
              !providerInfo ||
              providerInfo.status !== ProviderStatus.Active
            ) {
              throw new BadRequestException(
                'Cửa hàng đối tác hoặc nhiếp ảnh gia hiện không hoạt động hoặc đang bị tạm đình chỉ.',
              );
            }
          }

          const qty = item.quantity || 1;
          subTotal += unitPrice * qty;

          const comboDiscountPercent =
            dto.bookingType === BookingType.Combo && providerInfo
              ? providerInfo.comboDiscountPercent !== undefined
                ? providerInfo.comboDiscountPercent
                : 10
              : 0;
          const comboDiscountAmount = Math.round(
            unitPrice * qty * (comboDiscountPercent / 100),
          );

          itemDetails.push({
            providerId,
            itemType,
            productId: null,
            inventoryItemId: null,
            photographyPackageId: new Types.ObjectId(item.photographyPackageId),
            priceVersionId: new Types.ObjectId(),
            unitPrice,
            depositAmount,
            quantity: qty,
            rentalFrom: null,
            rentalTo: null,
            shootDate: item.shootDate ? new Date(item.shootDate) : null,
            shootTimeSlot: item.shootTimeSlot || null,
            customRequests: item.customRequests || '',
            referenceImage: item.referenceImage || null,
            selectedSize: null,
            selectedColor: null,
            rentalType: 'DAILY',
            comboDiscountPercent,
            comboDiscountAmount,
          });
        } else {
          throw new BadRequestException(
            'Each item must contain either productId or photographyPackageId',
          );
        }
      }

      for (const detail of itemDetails) {
        if (
          detail.itemType === BookingItemType.PhotographyPackage &&
          detail.photographyPackageId
        ) {
          if (detail.shootDate && detail.providerId) {
            const busySchedules = await this.getBusySchedulesForProvider(
              detail.providerId.toString(),
            );
            const dateStr = new Date(detail.shootDate)
              .toISOString()
              .split('T')[0];
            const isSlotConflict =
              detail.shootTimeSlot != null &&
              busySchedules.bookedSlots.some(
                (slot) =>
                  slot.date === dateStr &&
                  slot.timeSlot &&
                  this.isTimeSlotOverlap(slot.timeSlot, detail.shootTimeSlot!),
              );
            if (isSlotConflict) {
              throw new BadRequestException(
                `Nhiếp ảnh gia đã có lịch chụp vào ngày ${dateStr} khung giờ ${detail.shootTimeSlot}. Vui lòng chọn khung giờ khác.`,
              );
            }
          }
        }
      }

      if (dto.bookingType !== BookingType.Combo && providerIdsSet.size > 1) {
        throw new BadRequestException(
          'Đơn hàng không thể chứa sản phẩm từ nhiều đối tác hoặc cửa hàng khác nhau. Vui lòng tách đơn theo từng cửa hàng.',
        );
      }

      // Each operational Booking corresponds to one shop, pickup location,
      // rental period and rental type so provider fulfillment stays isolated
      // per schedule; CheckoutContractsReviewModal groups display/signing by shop.
      if (dto.bookingType === BookingType.AoDaiRental) {
        const rentalDetails = itemDetails.filter(
          (detail) => detail.itemType === BookingItemType.Product,
        ) as any[];
        const groupKeys = new Set(
          rentalDetails.map((detail) => {
            const locKey = detail.pickupReturnLocationSnapshot?.locationKey || '';
            const rType = detail.rentalType || 'DAILY';
            const from = detail.rentalFrom
              ? rType === 'HOURLY'
                ? new Date(detail.rentalFrom).toISOString()
                : toVnDayKey(new Date(detail.rentalFrom))
              : '';
            const to = detail.rentalTo
              ? rType === 'HOURLY'
                ? new Date(detail.rentalTo).toISOString()
                : toVnDayKey(new Date(detail.rentalTo))
              : '';
            return `${detail.providerId?.toString() || ''}|${locKey}|${from}|${to}|${rType}`;
          }),
        );
        if (groupKeys.size > 1) {
          throw new BadRequestException(
            'BOOKING_GROUP_MISMATCH: Mỗi đơn thuê chỉ chứa các trang phục cùng cửa hàng, điểm nhận/trả, lịch thuê và loại thuê.',
          );
        }
      }

      // Do not trust client-supplied travelFee/serviceFee; server sets fees from verified policies only.
      const travelFee = 0;
      const comboDiscountTotal = itemDetails.reduce(
        (sum, item) => sum + (item.comboDiscountAmount || 0),
        0,
      );
      const voucherDiscountTotal = 0;

      let promotion: PromotionDocument | null = null;
      if (dto.promoCode) {
        promotion = await this.promotionsService.findByCode(dto.promoCode);
        if (!promotion) {
          throw new BadRequestException('Mã khuyến mãi không tồn tại.');
        }
      }

      const isNewCustomer =
        (await this.bookingModel.countDocuments({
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
        })) === 0;

      const pricingResult = this.voucherPricingService.calculatePricing({
        bookingType: dto.bookingType || 'AODAI_RENTAL',
        items: itemDetails.map((item, idx) => ({
          id: `item_${idx}`,
          productId: item.productId?.toString(),
          providerId: item.providerId ? item.providerId.toString() : '',
          itemType:
            item.itemType === BookingItemType.Product
              ? 'PRODUCT'
              : 'PHOTOGRAPHY_PACKAGE',
          unitPrice: item.unitPrice ?? 0,
          quantity: item.quantity || 1,
          depositAmount: item.depositAmount || 0,
          comboDiscountAmount: item.comboDiscountAmount || 0,
        })),
        promotion,
        userContext: {
          customerId,
          isNewCustomer,
        },
        travelFee,
        serviceFee: 0,
      });

      if (!pricingResult.isValid) {
        throw new BadRequestException(
          pricingResult.errorMessage || 'Mã khuyến mãi không hợp lệ.',
        );
      }

      // Determine contract flow version based on rental providers
      let contractFlowVersion: 2 | null = null;
      const bType = dto.bookingType || BookingType.AoDaiRental;
      const isRentalType =
        bType === BookingType.AoDaiRental || bType === BookingType.Combo;

      if (isRentalType && rentalProviderIdsSet.size > 0) {
        const statuses = new Set<
          'LEGACY' | 'CONTRACT_ACTIVE' | 'CONTRACT_SUSPENDED'
        >();
        for (const provIdStr of rentalProviderIdsSet) {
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

        if (statuses.has('CONTRACT_ACTIVE')) {
          contractFlowVersion = 2;
        } else {
          contractFlowVersion = null;
        }
      }

      // Every unpaid rental must release inventory on the same deadline shown
      // to the customer; legacy bookings use this persisted deadline too.
      const holdExpiresAt = await this.getBookingHoldExpiresAt();
      const cancellationPolicySnapshot =
        providerIdsSet.size === 1
          ? await this.getCancellationPolicySnapshot(
              new Types.ObjectId(Array.from(providerIdsSet)[0]),
              session,
            )
          : undefined;

      booking = await this.bookingsRepository.createBooking(
        {
          bookingCode,
          customerId,
          providerIds: Array.from(providerIdsSet).map(
            (id) => new Types.ObjectId(id),
          ),
          bookingType: dto.bookingType || BookingType.AoDaiRental,
          ...(normalizedIdempotencyKey
            ? { rentalCheckoutIdempotencyKey: normalizedIdempotencyKey }
            : {}),
          status: BookingStatus.PendingPayment,
          contractFlowVersion,
          ...(holdExpiresAt ? { holdExpiresAt } : {}),
          ...(cancellationPolicySnapshot ? { cancellationPolicySnapshot } : {}),
          pricingSummary: {
            subTotal: pricingResult.subTotal,
            depositTotal: pricingResult.depositTotal,
            discountAmount:
              pricingResult.comboDiscountTotal +
              pricingResult.voucherDiscountTotal,
            comboDiscountTotal: pricingResult.comboDiscountTotal,
            voucherDiscountTotal: pricingResult.voucherDiscountTotal,
            platformSubsidyAmount: pricingResult.platformSubsidyAmount,
            amountDueNow: pricingResult.amountDueNow,
            travelFee: pricingResult.travelFee,
            overtimeFee: 0,
            lateFee: 0,
            damageFee: 0,
            serviceFee: pricingResult.serviceFee,
            grandTotal: pricingResult.grandTotal,
          },
          voucherSnapshot: pricingResult.voucherSnapshot,
          paymentSummary: {
            totalPaid: 0,
            totalRefunded: 0,
            paymentStatus: PaymentStatus.Unpaid,
          },
          statusTimeline: [
            {
              status: BookingStatus.PendingPayment,
              changedAt: new Date(),
              note: 'Đơn hàng được khởi tạo',
            },
          ],
        },
        session,
      );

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

      for (let i = 0; i < itemDetails.length; i++) {
        const detail = itemDetails[i];
        const allocation = pricingResult.itemAllocations[i];
        const savedItem = await this.bookingsRepository.createBookingItem(
          {
            ...detail,
            shopVoucherDiscountAmount:
              allocation?.shopVoucherDiscountAmount || 0,
            platformVoucherDiscountAmount:
              allocation?.platformVoucherDiscountAmount || 0,
            bookingId: booking._id,
          },
          session,
        );

        if (detail.inventoryItemId) {
          const matchedRes = reservationsCreated.find(
            (r) =>
              r.inventoryItemId.toString() ===
              detail.inventoryItemId!.toString(),
          );
          if (matchedRes) {
            matchedRes.bookingId = booking._id;
            matchedRes.bookingItemId = savedItem._id;
            if (holdExpiresAt) matchedRes.expiresAt = holdExpiresAt;
            await matchedRes.save({ session });
          }

          let slotLeasesCreated = false;
          const detAny = detail as any;
          if (detAny.useSlotLeases) {
            if (!detAny.upfrontBlock || !this.slotLeaseService) {
              throw new BadRequestException(
                'Không thể tạo upfront slot lease cho đơn hàng.',
              );
            }
            await this.slotLeaseService.acquireUpfrontBlockLease(
              {
                inventoryItemId: detail.inventoryItemId,
                providerId: detail.providerId!,
                bookingId: booking._id,
                bookingItemId: savedItem._id,
                reservationId: matchedRes?._id || null,
                rentalSlots: detAny.upfrontBlock.rentalSlots.map((s: any) => ({
                  dateStr: s.dateStr,
                  slotIndex: s.slotIndex,
                })),
                turnaroundSlots: detAny.upfrontBlock.turnaroundSlots.map(
                  (s: any) => ({
                    dateStr: s.dateStr,
                    slotIndex: s.slotIndex,
                  }),
                ),
                status: SlotLeaseStatus.Temp,
                expiresAt: holdExpiresAt || new Date(Date.now() + 30 * 60 * 1000),
              },
              session,
            );
            slotLeasesCreated = true;
          }

          if (detail.itemType === BookingItemType.Product) {
            const fulfillment = createRentalFulfillment(
              detail.rentalTo || new Date(),
              detail.rentalFrom || new Date(),
            );
            if (
              detAny.useSlotLeases &&
              detAny.upfrontBlock &&
              slotLeasesCreated
            ) {
              fulfillment.turnaroundStatus = TurnaroundStatus.Scheduled;
              fulfillment.turnaroundSlotsSnapshot = detAny.turnaroundSlots ?? 0;
              fulfillment.availableFrom = detAny.upfrontBlock.availableFrom;
              fulfillment.slotLeaseRequired = true;
              savedItem.slotLeaseRequired = true;
            } else {
              fulfillment.slotLeaseRequired = false;
              savedItem.slotLeaseRequired = false;
            }
            savedItem.rentalFulfillment = fulfillment;
            await savedItem.save({ session });
          }
        }

        if (detail.itemType === BookingItemType.Product) {
          if (
            detail.rentalType === 'DAILY' &&
            detail.rentalFrom &&
            detail.rentalTo
          ) {
            const start = new Date(detail.rentalFrom);
            const end = new Date(detail.rentalTo);
            const current = new Date(start);
            while (current <= end) {
              await this.bookingsRepository.createSchedule(
                {
                  bookingId: booking._id,
                  bookingItemId: savedItem._id,
                  scheduleType: BookingScheduleType.RentalPeriod,
                  scheduledDate: new Date(current),
                  timeSlot: null,
                  status: BookingScheduleStatus.Scheduled,
                },
                session,
              );
              current.setDate(current.getDate() + 1);
            }
          } else if (detail.rentalType === 'HOURLY' && detail.shootDate) {
            await this.bookingsRepository.createSchedule(
              {
                bookingId: booking._id,
                bookingItemId: savedItem._id,
                scheduleType: BookingScheduleType.RentalPeriod,
                scheduledDate: detail.shootDate,
                timeSlot: detail.shootTimeSlot,
                status: BookingScheduleStatus.Scheduled,
              },
              session,
            );
          }
        } else if (detail.itemType === BookingItemType.PhotographyPackage) {
          if (detail.shootDate) {
            await this.bookingsRepository.createSchedule(
              {
                bookingId: booking._id,
                bookingItemId: savedItem._id,
                scheduleType: BookingScheduleType.Photoshoot,
                scheduledDate: detail.shootDate,
                timeSlot: detail.shootTimeSlot,
                status: BookingScheduleStatus.Scheduled,
              },
              session,
            );
          }
        }
      }

      if (promotionId) {
        await this.promotionsService.incrementUsage(promotionId);
      }

      await session.commitTransaction();

      if (this.productBusyCacheService && Array.isArray(dto?.items)) {
        for (const it of dto.items) {
          if (it.productId) {
            this.productBusyCacheService.invalidate(it.productId.toString());
          }
        }
      }

      try {
        await this.notificationsService.createNotification(
          customerId.toString(),
          `Đơn đang chờ thanh toán`,
          `Đơn đặt lịch ${bookingCode} đã được giữ tạm thời. Vui lòng hoàn tất thanh toán để xác nhận lịch.`,
          NotificationType.Booking,
          { bookingId: booking._id },
        );
      } catch (e) {
        console.error('Failed to create createBooking notification:', e);
      }

      return booking;
    } catch (err: any) {
      await session.abortTransaction();
      if (normalizedIdempotencyKey && err?.code === 11000) {
        const existing = await this.bookingsRepository.findOneBooking({
          customerId,
          rentalCheckoutIdempotencyKey: normalizedIdempotencyKey,
        });
        if (existing) return existing;
      }
      throw err;
    } finally {
      await session.endSession();
    }
  }

  async createProductBooking(
    customerId: string,
    dto: CreateProductBookingDto,
    idempotencyKey?: string,
  ): Promise<BookingDocument> {
    const normalizedIdempotencyKey = idempotencyKey?.trim() || undefined;
    if (normalizedIdempotencyKey && normalizedIdempotencyKey.length > 160) {
      throw new BadRequestException('Idempotency-Key tối đa 160 ký tự.');
    }

    await this.assertCustomerNotRestricted(customerId);

    const {
      productId,
      rentalType,
      startDate,
      endDate,
      startTime,
      endTime,
      size,
      color,
      quantity = 1,
    } = dto;

    if (!Types.ObjectId.isValid(productId)) {
      throw new BadRequestException('Mã sản phẩm không hợp lệ');
    }

    if (normalizedIdempotencyKey) {
      const existing = await this.bookingModel
        .findOne({
          customerId: new Types.ObjectId(customerId),
          rentalCheckoutIdempotencyKey: normalizedIdempotencyKey,
        })
        .exec();
      if (existing) {
        return existing;
      }
    }

    const session = await this.bookingsRepository.startSession();
    try {
      session.startTransaction();
      const product = await this.productsService.getProductById(productId);
      if (!product) {
        throw new NotFoundException(
          `Không tìm thấy sản phẩm với ID: ${productId}`,
        );
      }

      const provider = await this.providerModel
        .findById(product.providerId)
        .session(session);
      if (!provider || provider.status !== ProviderStatus.Active) {
        throw new BadRequestException(
          'Cửa hàng đối tác hiện không hoạt động hoặc đang bị tạm đình chỉ.',
        );
      }

      const start = new Date(startDate);
      if (isNaN(start.getTime())) {
        throw new BadRequestException('Định dạng ngày bắt đầu không hợp lệ');
      }

      const todayStr = new Date().toISOString().split('T')[0];
      const startDateStr = start.toISOString().split('T')[0];
      if (startDateStr < todayStr) {
        throw new BadRequestException(
          'Ngày bắt đầu đặt lịch thuê không thể nằm trong quá khứ.',
        );
      }

      let subTotal = 0;
      let unitPrice = product.basePrice;
      let rentalFrom: Date | null = null;
      let rentalTo: Date | null = null;
      let shootDate: Date | null = null;
      let shootTimeSlot: string | null = null;
      let startDateTime: Date | null = null;
      let endDateTime: Date | null = null;

      const campaign = this.campaignService
        ? await this.campaignService.getActiveCampaign(product.providerId)
        : null;

      if (rentalType === 'HOURLY') {
        if (!startTime || !endTime) {
          throw new BadRequestException(
            'Yêu cầu giờ bắt đầu và giờ kết thúc khi thuê theo giờ',
          );
        }
        shootTimeSlot = `${startTime}-${endTime}`;
        const { startSlotIndex, rentalSlotCount } = this.timeEngineService
          ? this.timeEngineService.parseAndValidateTimeSlot(shootTimeSlot)
          : { startSlotIndex: 1, rentalSlotCount: 1 };

        const [sh, sm] = startTime.split(':').map(Number);
        const [eh, em] = endTime.split(':').map(Number);

        startDateTime = new Date(start);
        startDateTime.setHours(sh, sm, 0, 0);
        endDateTime = new Date(start);
        endDateTime.setHours(eh, em, 0, 0);

        const durationHours = rentalSlotCount * 2;
        const hourlyQuote = calculateHourlyRentalTotal(
          product.basePrice,
          product.hourlyPrice,
          campaign,
          start,
          durationHours,
        );

        unitPrice = hourlyQuote.total;
        subTotal = hourlyQuote.total * quantity;
        shootDate = start;
      } else {
        if (!endDate) {
          throw new BadRequestException(
            'Yêu cầu ngày kết thúc khi thuê theo ngày',
          );
        }
        const end = new Date(endDate);
        if (isNaN(end.getTime())) {
          throw new BadRequestException('Định dạng ngày kết thúc không hợp lệ');
        }
        if (end < start) {
          throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu');
        }

        const dailyQuote = campaign
          ? calculateDailyRentalTotal(product.basePrice, campaign, start, end)
          : {
              total: product.basePrice * countRentalDays(start, end),
            };

        unitPrice = dailyQuote.total;
        subTotal = dailyQuote.total * quantity;
        rentalFrom = start;
        rentalTo = end;
      }

      const depositTotal = product.depositAmount * quantity;
      const grandTotal = subTotal + depositTotal;

      let priceVersion = await this.priceVersionModel
        .findOne({
          targetId: new Types.ObjectId(productId),
          targetType: PriceTargetType.Product,
        })
        .session(session)
        .sort({ effectiveFrom: -1 });

      if (!priceVersion) {
        priceVersion = new this.priceVersionModel({
          targetType: PriceTargetType.Product,
          targetId: new Types.ObjectId(productId),
          price: product.basePrice,
          depositAmount: product.depositAmount,
          effectiveFrom: new Date(),
          note: 'Tự động tạo khi booking',
        });
        await priceVersion.save({ session });
      }

      const bookingCode = `BK${Math.floor(10000 + Math.random() * 90000)}`;
      let useSlotLeases = !!provider.useSlotLeases;
      const turnaroundSlots = provider.rentalSettings?.turnaroundSlots ?? 1;
      let upfrontBlock: any = null;

      const windowRes = await this.validateAndResolveRentalWindow({
        providerId: product.providerId,
        rentalType: rentalType === 'HOURLY' ? 'HOURLY' : 'DAILY',
        fromDateInput: startDate,
        toDateInput: rentalType === 'HOURLY' ? startDate : endDate,
        timeSlot: rentalType === 'HOURLY' ? shootTimeSlot : null,
        turnaroundSlots,
        session,
      });

      const reservedFrom = windowRes.reservedFrom;
      const contractualRentalTo = windowRes.contractualRentalTo;
      const reservedTo = windowRes.reservedTo;
      const reservedToForTurnaround = windowRes.reservedToForTurnaround;
      const scheduleSnapshot = windowRes.scheduleSnapshot;

      useSlotLeases = useSlotLeases && /^(07|09|11|13|15|17|19):00-(09|11|13|15|17|19|21):00$/.test((shootTimeSlot || '').replace(/\s/g, ''));

      if (rentalType === 'DAILY') {
        rentalFrom = reservedFrom;
        rentalTo = contractualRentalTo;
      } else {
        startDateTime = reservedFrom;
        endDateTime = contractualRentalTo;
        rentalFrom = reservedFrom;
        rentalTo = contractualRentalTo;
        if (useSlotLeases) {
          if (!this.timeEngineService || !this.slotLeaseService) {
            throw new BadRequestException(
              'Hệ thống slot lease chưa sẵn sàng để xử lý đơn hàng.',
            );
          }
          upfrontBlock = this.timeEngineService.calculateUpfrontBlock(
            windowRes.dateKey,
            windowRes.startSlotIndex,
            windowRes.rentalSlotCount,
            turnaroundSlots,
            windowRes.scheduleConfig,
          );
          if (!upfrontBlock) {
            throw new BadRequestException(
              'Không thể tính toán khung giờ thuê (upfront block).',
            );
          }
        }
      }

      const sizeVal = size.toUpperCase();
      const colorVal = this.normalizeColor(color);

      if (product.sizes && product.sizes.length > 0) {
        const isSizeSupported = product.sizes.some(
          (s: string) => s.trim().toUpperCase() === sizeVal,
        );
        if (!isSizeSupported) {
          throw new BadRequestException(
            `Kích cỡ ${size} không khả dụng cho sản phẩm này. Các kích cỡ khả dụng: ${product.sizes.join(', ')}`,
          );
        }
      }
      if (product.colors && product.colors.length > 0) {
        const isColorSupported = product.colors.some(
          (c: string) => this.normalizeColor(c) === colorVal,
        );
        if (!isColorSupported) {
          throw new BadRequestException(
            `Màu sắc ${color} không khả dụng cho sản phẩm này. Các màu khả dụng: ${product.colors.join(', ')}`,
          );
        }
      }

      const inventoryItems = await this.inventoryItemModel
        .find({
          productId: product._id,
          size: sizeVal,
          color: colorVal,
          conditionStatus: {
            $nin: [ConditionStatus.Locked, ConditionStatus.Retired],
          },
          $or: [
            { status: InventoryItemStatus.Available },
            {
              status: InventoryItemStatus.Cleaning,
              operationalAvailableFrom: { $ne: null, $lte: reservedFrom },
            },
          ],
        })
        .session(session);

      const allowAutoInventory =
        process.env.NODE_ENV === 'development' ||
        process.env.ALLOW_DEMO_INVENTORY_AUTO_CREATE === 'true';
      if (inventoryItems.length < quantity) {
        if (allowAutoInventory && quantity <= 10) {
          const needed = quantity - inventoryItems.length;
          for (let k = 0; k < needed; k++) {
            const sku =
              `AD-${product._id.toString().slice(-6)}-${sizeVal}-${colorVal}-${Math.floor(100 + Math.random() * 900)}`.toUpperCase();
            const newItem = new this.inventoryItemModel({
              productId: product._id,
              sku,
              size: sizeVal,
              color: colorVal,
              conditionStatus: ConditionStatus.Good,
              status: InventoryItemStatus.Available,
            });
            await newItem.save({ session });
            inventoryItems.push(newItem);
          }
        } else {
          throw new BadRequestException(
            `Sản phẩm ${product.name} chỉ còn ${inventoryItems.length} chiếc khả dụng.`,
          );
        }
      }

      const targetEnd = reservedToForTurnaround || reservedTo;
      const conflictingReservations = await this.inventoryReservationModel
        .find({
          inventoryItemId: { $in: inventoryItems.map((item) => item._id) },
          status: {
            $in: [ReservationStatus.TempReserved, ReservationStatus.Confirmed],
          },
          reservedFrom: { $lte: reservedToForTurnaround },
          reservedTo: { $gte: reservedFrom },
        })
        .session(session);

      const busyInventoryItemIds = new Set(
        conflictingReservations.map((res) => res.inventoryItemId.toString()),
      );

      if (useSlotLeases && upfrontBlock && this.leaseModel) {
        const allSlotFilters = [
          ...upfrontBlock.rentalSlots.map((s: any) => ({
            dateStr: s.dateStr,
            slotIndex: s.slotIndex,
          })),
          ...upfrontBlock.turnaroundSlots.map((s: any) => ({
            dateStr: s.dateStr,
            slotIndex: s.slotIndex,
          })),
        ];
        if (allSlotFilters.length > 0) {
          const busyLeases = await this.leaseModel
            .find({
              inventoryItemId: { $in: inventoryItems.map((i) => i._id) },
              $or: allSlotFilters,
              $and: [
                {
                  $or: [
                    { status: SlotLeaseStatus.Confirmed },
                    {
                      status: SlotLeaseStatus.Temp,
                      expiresAt: { $gt: new Date() },
                    },
                  ],
                },
              ],
            })
            .session(session);
          for (const bl of busyLeases) {
            busyInventoryItemIds.add(bl.inventoryItemId.toString());
          }
        }
      } else if (
        !upfrontBlock &&
        this.leaseModel &&
        reservedFrom &&
        targetEnd
      ) {
        const dateStrs: string[] = [];
        const cur = new Date(reservedFrom);
        const end = new Date(targetEnd);
        while (cur <= end) {
          const dStr = cur.toLocaleDateString('en-CA', {
            timeZone: 'Asia/Ho_Chi_Minh',
          });
          if (!dateStrs.includes(dStr)) dateStrs.push(dStr);
          cur.setDate(cur.getDate() + 1);
        }
        const endStr = end.toLocaleDateString('en-CA', {
          timeZone: 'Asia/Ho_Chi_Minh',
        });
        if (!dateStrs.includes(endStr)) dateStrs.push(endStr);

        if (dateStrs.length > 0) {
          const busyDailyLeases =
            (await this.leaseModel
              .find({
                inventoryItemId: { $in: inventoryItems.map((i) => i._id) },
                dateStr: { $in: dateStrs },
                $and: [
                  {
                    $or: [
                      { status: SlotLeaseStatus.Confirmed },
                      {
                        status: SlotLeaseStatus.Temp,
                        expiresAt: { $gt: new Date() },
                      },
                    ],
                  },
                ],
              })
              .session(session)
              .lean()) || [];
          for (const bl of busyDailyLeases) {
            busyInventoryItemIds.add(bl.inventoryItemId.toString());
          }
        }
      }

      const availableItems = inventoryItems.filter(
        (item) => !busyInventoryItemIds.has(item._id.toString()),
      );

      if (availableItems.length < quantity) {
        throw new BadRequestException(
          `Sản phẩm đã được đặt kín lịch hoặc không đủ số lượng trong khoảng thời gian này. (Yêu cầu: ${quantity}, Sẵn sàng: ${availableItems.length})`,
        );
      }

      const selectedItems = availableItems.slice(0, quantity);
      const reservations: InventoryReservationDocument[] = [];

      for (const availableItem of selectedItems) {
        if (typeof this.inventoryItemModel.updateOne === 'function') {
          await this.inventoryItemModel.updateOne(
            { _id: availableItem._id },
            { $inc: { reservationLockVersion: 1 } },
            { session },
          );
        }

        const reservation = new this.inventoryReservationModel({
          inventoryItemId: availableItem._id,
          bookingId: new Types.ObjectId(),
          bookingItemId: new Types.ObjectId(),
          reservedFrom,
          reservedTo: reservedToForTurnaround,
          status: ReservationStatus.TempReserved,
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        });
        await reservation.save({ session });

        const allOverlapping = await this.inventoryReservationModel
          .find({
            inventoryItemId: availableItem._id,
            status: {
              $in: [
                ReservationStatus.TempReserved,
                ReservationStatus.Confirmed,
              ],
            },
            reservedFrom: { $lte: reservedToForTurnaround },
            reservedTo: { $gte: reservedFrom },
          })
          .session(session)
          .sort({ _id: 1 });

        if (allOverlapping.length > 1) {
          const winner = allOverlapping[0];
          if (winner._id.toString() !== reservation._id.toString()) {
            for (const res of reservations) {
              await this.inventoryReservationModel
                .deleteOne({ _id: res._id })
                .session(session);
            }
            await this.inventoryReservationModel
              .deleteOne({ _id: reservation._id })
              .session(session);
            throw new BadRequestException(
              'Sản phẩm vừa bị người khác nhanh tay đặt trước. Vui lòng thử lại!',
            );
          }
        }
        reservations.push(reservation);
      }

      const provStatus = await this.determineShopContractStatus(
        product.providerId,
        session,
      );
      if (provStatus === 'CONTRACT_SUSPENDED') {
        throw new BadRequestException(
          'PROVIDER_CONTRACT_SUSPENDED: Shop đang tạm ngưng nhận đơn thuê do cần cập nhật lại quy chế sàn giao dịch điện tử. Vui lòng liên hệ Shop.',
        );
      }
      const contractFlowVersion: 2 | null =
        provStatus === 'CONTRACT_ACTIVE' ? 2 : null;
      // Do not leave legacy checkout reservations on the old 30-minute TTL.
      const holdExpiresAt = await this.getBookingHoldExpiresAt();
      const cancellationPolicySnapshot = await this.getCancellationPolicySnapshot(
        product.providerId,
        session,
      );

      const savedBooking = await this.bookingsRepository.createBooking(
        {
          bookingCode,
          customerId: new Types.ObjectId(customerId),
          ...(normalizedIdempotencyKey
            ? { rentalCheckoutIdempotencyKey: normalizedIdempotencyKey }
            : {}),
          providerIds: [product.providerId],
          bookingType: BookingType.AoDaiRental,
          status: BookingStatus.PendingPayment,
          contractFlowVersion,
          ...(holdExpiresAt ? { holdExpiresAt } : {}),
          ...(cancellationPolicySnapshot ? { cancellationPolicySnapshot } : {}),
          pricingSummary: {
            subTotal,
            depositTotal,
            discountAmount: 0,
            travelFee: 0,
            overtimeFee: 0,
            lateFee: 0,
            damageFee: 0,
            grandTotal,
          },
          paymentSummary: {
            totalPaid: 0,
            totalRefunded: 0,
            paymentStatus: PaymentStatus.Unpaid,
          },
          statusTimeline: [
            {
              status: BookingStatus.PendingPayment,
              changedAt: new Date(),
              note: `Booking tạo bởi khách hàng — hình thức: ${rentalType === 'HOURLY' ? 'Thuê theo giờ' : 'Thuê theo ngày'}`,
            },
          ],
        },
        session,
      );

      const pickupLocationSnapshot =
        this.buildProviderPickupLocationSnapshot(provider);

      for (let i = 0; i < quantity; i++) {
        const availableItem = selectedItems[i];
        const reservation = reservations[i];

        const savedBookingItem =
          await this.bookingsRepository.createBookingItem(
            {
              bookingId: savedBooking._id,
              providerId: product.providerId,
              itemType: BookingItemType.Product,
              productId: product._id,
              inventoryItemId: availableItem._id,
              priceVersionId: priceVersion._id,
              unitPrice,
              depositAmount: product.depositAmount,
              quantity: 1,
              rentalFrom,
              rentalTo: contractualRentalTo || rentalTo,
              shootDate,
              shootTimeSlot,
              rentalType,
              selectedSize: size.toUpperCase(),
              selectedColor: color.toUpperCase(),
              customRequests: null,
              ...(pickupLocationSnapshot
                ? { pickupReturnLocationSnapshot: pickupLocationSnapshot }
                : {}),
              scheduleSnapshot,
            },
            session,
          );

        reservation.bookingId = savedBooking._id;
        reservation.bookingItemId = savedBookingItem._id;
        if (holdExpiresAt) reservation.expiresAt = holdExpiresAt;
        await reservation.save({ session });

        let slotLeasesCreated = false;
        if (useSlotLeases) {
          if (!upfrontBlock || !this.slotLeaseService) {
            throw new BadRequestException(
              'Không thể tạo upfront slot lease cho đơn hàng.',
            );
          }
          await this.slotLeaseService.acquireUpfrontBlockLease(
            {
              inventoryItemId: availableItem._id,
              providerId: product.providerId,
              bookingId: savedBooking._id,
              bookingItemId: savedBookingItem._id,
              reservationId: reservation._id,
              rentalSlots: upfrontBlock.rentalSlots.map((s: any) => ({
                dateStr: s.dateStr,
                slotIndex: s.slotIndex,
              })),
              turnaroundSlots: upfrontBlock.turnaroundSlots.map((s: any) => ({
                dateStr: s.dateStr,
                slotIndex: s.slotIndex,
              })),
              status: SlotLeaseStatus.Temp,
              expiresAt: holdExpiresAt || new Date(Date.now() + 30 * 60 * 1000),
            },
            session,
          );
          slotLeasesCreated = true;
        }

        const fulfillment = createRentalFulfillment(
          contractualRentalTo || rentalTo || new Date(),
          rentalFrom || startDateTime || new Date(),
        );
        if (useSlotLeases && upfrontBlock && slotLeasesCreated) {
          fulfillment.turnaroundStatus = TurnaroundStatus.Scheduled;
          fulfillment.turnaroundSlotsSnapshot = turnaroundSlots;
          fulfillment.availableFrom = upfrontBlock.availableFrom;
          fulfillment.slotLeaseRequired = true;
          savedBookingItem.slotLeaseRequired = true;
        } else {
          fulfillment.slotLeaseRequired = false;
          savedBookingItem.slotLeaseRequired = false;
        }
        savedBookingItem.rentalFulfillment = fulfillment;
        await savedBookingItem.save({ session });

        if (rentalType === 'DAILY' && rentalFrom && rentalTo) {
          const startDay = new Date(rentalFrom);
          const endDay = new Date(rentalTo);
          const current = new Date(startDay);
          while (current <= endDay) {
            await this.bookingsRepository.createSchedule(
              {
                bookingId: savedBooking._id,
                bookingItemId: savedBookingItem._id,
                scheduleType: BookingScheduleType.RentalPeriod,
                scheduledDate: new Date(current),
                timeSlot: null,
                status: BookingScheduleStatus.Scheduled,
              },
              session,
            );
            current.setDate(current.getDate() + 1);
          }
        } else if (rentalType === 'HOURLY' && shootDate) {
          await this.bookingsRepository.createSchedule(
            {
              bookingId: savedBooking._id,
              bookingItemId: savedBookingItem._id,
              scheduleType: BookingScheduleType.RentalPeriod,
              scheduledDate: shootDate,
              timeSlot: shootTimeSlot,
              status: BookingScheduleStatus.Scheduled,
            },
            session,
          );
        }
      }

      await session.commitTransaction();
      if (dto && dto.productId) {
        this.productBusyCacheService?.invalidate(dto.productId.toString());
      }
      return savedBooking;
    } catch (error: any) {
      await session.abortTransaction();
      if (normalizedIdempotencyKey && error?.code === 11000) {
        const existing = await this.bookingModel
          .findOne({
            customerId: new Types.ObjectId(customerId),
            rentalCheckoutIdempotencyKey: normalizedIdempotencyKey,
          })
          .exec();
        if (existing) {
          return existing;
        }
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  async createPhotographyBooking(
    customerId: string,
    dto: CreatePhotographyBookingDto,
  ): Promise<BookingDocument> {
    const session = await this.bookingsRepository.startSession();
    session.startTransaction();
    await this.assertCustomerNotRestricted(customerId);

    const {
      packageId,
      shootDate,
      shootTimeSlot,
      shootLocation,
      concept,
      customRequests,
      referenceImage,
    } = dto;

    if (!Types.ObjectId.isValid(packageId)) {
      throw new BadRequestException('Mã gói chụp không hợp lệ');
    }

    try {
      const pkg = await this.photoPackageModel
        .findById(packageId)
        .session(session);
      if (!pkg) {
        throw new NotFoundException(
          `Không tìm thấy gói chụp ảnh với ID: ${packageId}`,
        );
      }

      const provider = await this.providerModel
        .findById(pkg.providerId)
        .session(session);
      if (!provider || provider.status !== ProviderStatus.Active) {
        throw new BadRequestException(
          'Nhiếp ảnh gia hiện không hoạt động hoặc đang bị tạm đình chỉ.',
        );
      }

      const date = new Date(shootDate);
      if (isNaN(date.getTime())) {
        throw new BadRequestException('Định dạng ngày chụp không hợp lệ');
      }

      const todayStr = new Date().toISOString().split('T')[0];
      const shootDateStr = date.toISOString().split('T')[0];
      if (shootDateStr < todayStr) {
        throw new BadRequestException(
          'Ngày đặt lịch chụp ảnh không thể nằm trong quá khứ.',
        );
      }

      const startOfDay = new Date(date);
      startOfDay.setHours(0, 0, 0, 0);
      const endOfDay = new Date(date);
      endOfDay.setHours(23, 59, 59, 999);

      const activeBookings = await this.bookingsRepository.findBookings(
        {
          providerIds: pkg.providerId,
          status: {
            $nin: [
              BookingStatus.Cancelled,
              BookingStatus.Completed,
              BookingStatus.Returned,
              BookingStatus.Refunded,
            ],
          },
        },
        { createdAt: -1 },
        session,
      );
      const activeBookingIds = activeBookings.map((b) => b._id);

      const isSlotBusy = await this.bookingsRepository.findOneBookingItem(
        {
          bookingId: { $in: activeBookingIds },
          providerId: pkg.providerId,
          itemType: BookingItemType.PhotographyPackage,
          shootDate: { $gte: startOfDay, $lte: endOfDay },
          shootTimeSlot,
        },
        session,
      );

      if (isSlotBusy) {
        throw new BadRequestException(
          'Nhiếp ảnh gia này đã có lịch chụp trong khung giờ đã chọn. Vui lòng chọn khung giờ hoặc ngày khác.',
        );
      }

      const unitPrice = pkg.price;
      const subTotal = pkg.price;
      const depositTotal = pkg.price; // 100% thanh toán trước cho dịch vụ chụp ảnh
      const grandTotal = pkg.price;

      let priceVersion = await this.priceVersionModel
        .findOne({
          targetId: pkg._id,
          targetType: PriceTargetType.PhotographyPackage,
        })
        .session(session)
        .sort({ effectiveFrom: -1 });

      if (!priceVersion) {
        priceVersion = new this.priceVersionModel({
          targetType: PriceTargetType.PhotographyPackage,
          targetId: pkg._id,
          price: unitPrice,
          depositAmount: depositTotal,
          effectiveFrom: new Date(),
          note: 'Tự động tạo khi booking gói chụp',
        });
        await priceVersion.save({ session });
      }

      const bookingCode = `BK${Math.floor(10000 + Math.random() * 90000)}`;

      const savedBooking = await this.bookingsRepository.createBooking(
        {
          bookingCode,
          customerId: new Types.ObjectId(customerId),
          providerIds: [pkg.providerId],
          bookingType: BookingType.Photography,
          status: BookingStatus.PendingPayment,
          pricingSummary: {
            subTotal,
            depositTotal,
            discountAmount: 0,
            travelFee: 0,
            overtimeFee: 0,
            lateFee: 0,
            damageFee: 0,
            grandTotal,
          },
          paymentSummary: {
            totalPaid: 0,
            totalRefunded: 0,
            paymentStatus: PaymentStatus.Unpaid,
          },
          statusTimeline: [
            {
              status: BookingStatus.PendingPayment,
              changedAt: new Date(),
              note: `Booking gói chụp tạo bởi khách hàng — Concept: ${concept}, Địa điểm: ${shootLocation}`,
            },
          ],
        },
        session,
      );

      const savedBookingItem = await this.bookingsRepository.createBookingItem(
        {
          bookingId: savedBooking._id,
          providerId: pkg.providerId,
          itemType: BookingItemType.PhotographyPackage,
          photographyPackageId: pkg._id,
          priceVersionId: priceVersion._id,
          unitPrice,
          depositAmount: depositTotal,
          quantity: 1,
          shootDate: date,
          shootTimeSlot,
          shootLocation,
          shootConcept: concept,
          referenceImage: referenceImage || null,
          rentalType: 'DAILY',
          customRequests: customRequests || null,
        },
        session,
      );

      const activeBookingIdsWithNew = [...activeBookingIds, savedBooking._id];
      const allOverlapping = await this.bookingsRepository.findBookingItems(
        {
          bookingId: { $in: activeBookingIdsWithNew },
          providerId: pkg.providerId,
          itemType: BookingItemType.PhotographyPackage,
          shootDate: { $gte: startOfDay, $lte: endOfDay },
          shootTimeSlot,
        },
        undefined, // no populate configs
        session,
      );
      allOverlapping.sort((a, b) =>
        a._id.toString() < b._id.toString() ? -1 : 1,
      );

      if (allOverlapping.length > 1) {
        const winner = allOverlapping[0];
        if (winner._id.toString() !== savedBookingItem._id.toString()) {
          throw new BadRequestException(
            'Nhiếp ảnh gia vừa nhận lịch chụp từ một khách hàng khác. Vui lòng chọn khung giờ hoặc ngày khác.',
          );
        }
      }

      await this.bookingsRepository.createSchedule(
        {
          bookingId: savedBooking._id,
          bookingItemId: savedBookingItem._id,
          providerId: pkg.providerId,
          scheduleType: BookingScheduleType.Photoshoot,
          scheduledDate: date,
          timeSlot: shootTimeSlot,
          locationAddress: shootLocation || null,
          status: BookingScheduleStatus.Scheduled,
        },
        session,
      );

      await session.commitTransaction();
      return savedBooking;
    } catch (err) {
      await session.abortTransaction();
      throw err;
    } finally {
      await session.endSession();
    }
  }

  private async assertCustomerNotRestricted(
    customerId: Types.ObjectId | string,
  ): Promise<void> {
    try {
      const userModel = this.bookingModel?.db?.model('User');
      if (!userModel) return;
      const userDoc: any = await userModel
        .findById(customerId)
        .select('isRestricted restrictedReason restrictedUntil accountStatus')
        .lean()
        .exec();
      if (userDoc?.accountStatus === 'BANNED') {
        throw new ForbiddenException(
          userDoc.restrictedReason ||
            'Tài khoản của bạn đã bị khóa vĩnh viễn theo quy chế sàn TàGo.',
        );
      }
      if (userDoc?.isRestricted) {
        if (
          userDoc.restrictedUntil &&
          new Date(userDoc.restrictedUntil).getTime() <= Date.now()
        ) {
          await userModel.updateOne(
            { _id: new Types.ObjectId(customerId.toString()) },
            {
              $set: {
                isRestricted: false,
                restrictedReason: null,
                restrictedAt: null,
                restrictedUntil: null,
              },
            },
          );
          return;
        }
        throw new ForbiddenException(
          userDoc.restrictedReason ||
            'Tài khoản của bạn đang bị tạm khóa quyền đặt đơn mới do vi phạm quá hạn trả áo dài.',
        );
      }
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      // if model not registered or in isolated unit test, ignore
    }
  }
}
