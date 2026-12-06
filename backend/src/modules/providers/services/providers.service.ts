import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ProvidersRepository } from '../repositories/providers.repository';
import {
  Provider,
  ProviderCapability,
  ProviderStatus,
  ProviderContact,
  ProviderAddress,
  ProviderPolicies,
  ProviderMedia,
  ProviderRentalSettings,
  ProviderPhotographySettings,
} from '../schemas/provider.schema';
import type { ProviderDocument } from '../schemas/provider.schema';
import type { ProviderScheduleDocument } from '../../products/schemas/provider-schedule.schema';
import { ScheduleCapability } from '../../products/schemas/provider-schedule.schema';
import { Product } from '../../products/schemas/product.schema';
import { Booking } from '../../bookings/schemas/booking.schema';
import { BookingItem } from '../../bookings/schemas/booking-item.schema';
import { Review } from '../../reviews/schemas/review.schema';
import { Payment } from '../../payments/schemas/payment.schema';
import { ProductModerationStatus } from '../../products/schemas/product.schema';
import {
  PortfolioItem,
  PortfolioItemDocument,
} from '../schemas/portfolio-item.schema';
import {
  CreatePortfolioItemDto,
  ModeratePortfolioItemDto,
  UpdatePortfolioItemDto,
} from '../dto/portfolio-item.dto';
import { SmartTaggingService } from '../../smart-tagging/services/smart-tagging.service';
import { SmartTagEntityType } from '../../smart-tagging/constants/smart-tag.constants';
import {
  Settlement,
  SettlementDocument,
} from '../../settlements/schemas/settlement.schema';
import { PolicyResolverService } from '../../system-policies/services/policy-resolver.service';
import {
  DEFAULT_POLICY_VALUES,
  type CommissionPolicyValue,
} from '../../system-policies/services/default-policy-values';
import { PolicyCode } from '../../system-policies/constants/policy-code.enum';
import { UpsertPaymentAccountDto } from '../dto/update-provider-profile.dto';
import { bumpProviderAvailabilityVersion } from '../../bookings/services/provider-availability-version';

export interface UpdateProviderProfileDto {
  businessName?: string;
  contact?: ProviderContact;
  address?: ProviderAddress;
  policies?: ProviderPolicies;
  media?: Partial<ProviderMedia>;
  rentalSettings?: Partial<ProviderRentalSettings>;
  photographySettings?: Partial<ProviderPhotographySettings>;
  comboDiscountPercent?: number;
}

@Injectable()
export class ProvidersService {
  constructor(
    private readonly providersRepository: ProvidersRepository,
    @InjectModel(Product.name) private readonly productModel: Model<Product>,
    @InjectModel(Booking.name) private readonly bookingModel: Model<Booking>,
    @InjectModel(BookingItem.name)
    private readonly bookingItemModel: Model<BookingItem>,
    @InjectModel(Review.name) private readonly reviewModel: Model<Review>,
    @InjectModel(Payment.name) private readonly paymentModel: Model<Payment>,
    @InjectModel(PortfolioItem.name)
    private readonly portfolioItemModel: Model<PortfolioItem>,
    private readonly smartTaggingService: SmartTaggingService,
    @Optional()
    @InjectModel(Settlement.name)
    private readonly settlementModel?: Model<SettlementDocument>,
    @Optional()
    private readonly policyResolverService?: PolicyResolverService,
  ) { }

  async getOrCreateProvider(
    userIdStr: string,
    userEmail: string,
    userFullName: string,
  ): Promise<ProviderDocument> {
    const userId = this.toObjectId(userIdStr);
    let provider = await this.providersRepository.findByUserId(userId);

    if (!provider) {
      provider = await this.providersRepository.create({
        userId,
        businessName: `${userFullName} Heritage Studio`,
        capabilities: [
          ProviderCapability.AoDaiRental,
          ProviderCapability.Photography,
        ],
        contact: {
          email: userEmail,
          phone: '0901234567',
        },
        address: {
          addressLine: '123 Phố Huế, Quận Hai Bà Trưng',
          city: 'Hà Nội',
          district: 'Hai Bà Trưng',
          ward: 'Phố Huế',
        },
        media: {
          images: ['/hong_lien_hoa.png', '/cuc_hoa_mi.png'],
        },
        status: ProviderStatus.Active,
      });
    }

    return provider;
  }

  async updateProfile(
    userIdStr: string,
    dto: UpdateProviderProfileDto,
  ): Promise<ProviderDocument> {
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserId(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const update: any = this.normalizeLocationUpdate(provider, dto);
    delete update.capabilities;
    if (dto.media) {
      update.media = {
        ...this.toPlainSubdoc(provider.media),
        ...dto.media,
      };
    }
    const updated = await this.providersRepository.update(
      provider._id,
      update as Partial<Provider>,
    );
    if (!updated) {
      throw new NotFoundException('Failed to update provider profile');
    }

    if (dto.rentalSettings) {
      bumpProviderAvailabilityVersion(provider._id.toString());
    }

    return updated;
  }

  private maskAccountNumber(accountNumber: string): string {
    const clean = accountNumber.trim();
    if (clean.length <= 4) return clean;
    return `${'*'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
  }

  async getMyBankAccounts(userIdStr: string) {
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserIdWithWallet(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }
    return {
      paymentAccounts: provider.paymentAccounts || [],
    };
  }

  async upsertMyBankAccount(
    userIdStr: string,
    dto: UpsertPaymentAccountDto,
  ) {
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserIdWithWallet(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const cleanAccountNumber = dto.accountNumber.trim();
    const newAccount = {
      accountType: 'BANK_ACCOUNT' as any,
      bankName: dto.bankName.trim(),
      bankCode: dto.bankCode?.trim().toUpperCase() || undefined,
      accountNumber: cleanAccountNumber,
      accountNumberMasked: this.maskAccountNumber(cleanAccountNumber),
      accountHolder: dto.accountHolder.trim().toUpperCase(),
      isDefault: true,
      status: 'ACTIVE' as any,
    };

    const updated = await this.providersRepository.update(provider._id, {
      paymentAccounts: [newAccount],
    } as Partial<Provider>);

    if (!updated) {
      throw new NotFoundException('Failed to update provider bank account');
    }

    return {
      paymentAccounts: updated.paymentAccounts || [newAccount],
    };
  }

  private toPlainSubdoc<T extends object>(
    value: T | null | undefined,
  ): Partial<T> {
    if (!value) return {};
    const raw =
      typeof (value as { toObject?: () => unknown }).toObject === 'function'
        ? (value as { toObject: () => Record<string, unknown> }).toObject()
        : (value as Record<string, unknown>);
    const { _id: _ignoredId, ...clean } = raw;
    return clean as Partial<T>;
  }

  private normalizeLocationUpdate(
    provider: ProviderDocument,
    dto: UpdateProviderProfileDto,
  ): UpdateProviderProfileDto {
    const rentalSettings = dto.rentalSettings
      ? {
        ...this.toPlainSubdoc(provider.rentalSettings),
        ...dto.rentalSettings,
      }
      : undefined;
    const photographySettings = dto.photographySettings
      ? {
        ...this.toPlainSubdoc(provider.photographySettings),
        ...dto.photographySettings,
      }
      : undefined;

    this.assertGeoPoint(dto.address?.geo, 'address.geo');
    this.assertGeoPoint(
      rentalSettings?.pickupLocation?.geo,
      'rentalSettings.pickupLocation.geo',
    );

    if (rentalSettings) {
      if (
        rentalSettings.useBusinessAddressForPickup &&
        rentalSettings.pickupLocation
      ) {
        throw new BadRequestException(
          'pickupLocation must be empty when useBusinessAddressForPickup is true',
        );
      }
      if (
        !rentalSettings.useBusinessAddressForPickup &&
        !rentalSettings.pickupLocation?.addressLine?.trim()
      ) {
        throw new BadRequestException(
          'pickupLocation is required when useBusinessAddressForPickup is false',
        );
      }
    }

    const serviceRadiusKm = photographySettings?.serviceRadiusKm;
    if (serviceRadiusKm !== undefined && serviceRadiusKm !== null) {
      if (
        !Number.isFinite(serviceRadiusKm) ||
        serviceRadiusKm < 0 ||
        serviceRadiusKm > 500
      ) {
        throw new BadRequestException(
          'serviceRadiusKm must be between 0 and 500',
        );
      }
      const effectiveAddress = dto.address ?? provider.address;
      if (serviceRadiusKm > 0 && !effectiveAddress.geo?.coordinates) {
        throw new BadRequestException(
          'A provider base location is required before configuring a service radius',
        );
      }
    }

    return {
      ...dto,
      ...(rentalSettings ? { rentalSettings } : {}),
      ...(photographySettings ? { photographySettings } : {}),
    };
  }

  private assertGeoPoint(
    geo: ProviderAddress['geo'] | undefined | null,
    field: string,
  ): void {
    if (geo === undefined || geo === null) return;
    const [longitude, latitude] = geo.coordinates ?? [];
    if (
      geo.type !== 'Point' ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(latitude) ||
      longitude < -180 ||
      longitude > 180 ||
      latitude < -90 ||
      latitude > 90
    ) {
      throw new BadRequestException(
        `${field} must contain [longitude, latitude]`,
      );
    }
  }
  async addPortfolioImage(
    userIdStr: string,
    imageUrl: string,
  ): Promise<ProviderDocument> {
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserId(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const updated = await this.providersRepository.addPortfolioImage(
      provider._id,
      imageUrl,
    );
    if (!updated) {
      throw new NotFoundException('Failed to add portfolio image');
    }

    return updated;
  }

  async removePortfolioImage(
    userIdStr: string,
    imageUrl: string,
  ): Promise<ProviderDocument> {
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserId(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const updated = await this.providersRepository.removePortfolioImage(
      provider._id,
      imageUrl,
    );
    if (!updated) {
      throw new NotFoundException('Failed to remove portfolio image');
    }

    return updated;
  }

  async listMyPortfolioItems(
    userIdStr: string,
  ): Promise<PortfolioItemDocument[]> {
    const provider = await this.requireProvider(userIdStr);
    return this.portfolioItemModel
      .find({ providerId: provider._id })
      .sort({ updatedAt: -1 })
      .exec();
  }

  async createPortfolioItem(
    userIdStr: string,
    dto: CreatePortfolioItemDto,
  ): Promise<PortfolioItemDocument> {
    const provider = await this.requireProvider(userIdStr);
    return this.portfolioItemModel.create({
      providerId: provider._id,
      title: dto.title,
      description: dto.description || null,
      images: dto.images,
      taggingRevision: 1,
      taggingDecisionVersion: 0,
      moderationStatus: ProductModerationStatus.PendingReview,
      moderationReason: null,
    });
  }

  async updatePortfolioItem(
    userIdStr: string,
    itemId: string,
    dto: UpdatePortfolioItemDto,
  ): Promise<PortfolioItemDocument> {
    const provider = await this.requireProvider(userIdStr);
    const item = await this.portfolioItemModel
      .findOneAndUpdate(
        { _id: this.toObjectId(itemId), providerId: provider._id },
        {
          $set: {
            ...dto,
            moderationStatus: ProductModerationStatus.PendingReview,
            moderationReason: null,
            moderatedBy: null,
            moderatedAt: null,
          },
          $inc: { taggingRevision: 1 },
        },
        { new: true },
      )
      .exec();
    if (!item) throw new NotFoundException('Portfolio item not found');
    await this.smartTaggingService.markAssignmentsStale(
      SmartTagEntityType.Portfolio,
      item._id,
      item.taggingRevision,
    );
    return item;
  }

  async removePortfolioItem(userIdStr: string, itemId: string): Promise<void> {
    const provider = await this.requireProvider(userIdStr);
    const item = await this.portfolioItemModel
      .findOneAndDelete({
        _id: this.toObjectId(itemId),
        providerId: provider._id,
      })
      .exec();
    if (!item) throw new NotFoundException('Portfolio item not found');
  }

  async listPortfolioModeration(
    status = ProductModerationStatus.PendingReview,
  ): Promise<PortfolioItemDocument[]> {
    return this.portfolioItemModel
      .find({ moderationStatus: status })
      .select(
        'title description images moderationStatus moderationReason providerId updatedAt',
      )
      .sort({ updatedAt: 1 })
      .populate('providerId', 'businessName')
      .exec();
  }

  async moderatePortfolioItem(
    adminId: string,
    itemId: string,
    dto: ModeratePortfolioItemDto,
  ): Promise<PortfolioItemDocument> {
    const allowed = [
      ProductModerationStatus.Approved,
      ProductModerationStatus.Rejected,
      ProductModerationStatus.Hidden,
    ];
    if (!allowed.includes(dto.action))
      throw new BadRequestException('Unsupported moderation action');
    const expected =
      dto.action === ProductModerationStatus.Hidden
        ? ProductModerationStatus.Approved
        : ProductModerationStatus.PendingReview;
    const item = await this.portfolioItemModel
      .findOneAndUpdate(
        { _id: this.toObjectId(itemId), moderationStatus: expected },
        {
          $set: {
            moderationStatus: dto.action,
            moderationReason:
              dto.action === ProductModerationStatus.Approved
                ? null
                : dto.reason!.trim(),
            moderatedBy: this.toObjectId(adminId),
            moderatedAt: new Date(),
          },
        },
        { new: true },
      )
      .exec();
    if (!item)
      throw new ConflictException(
        'Portfolio moderation state was already changed',
      );
    return item;
  }

  async getSchedules(userIdStr: string): Promise<ProviderScheduleDocument[]> {
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserId(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    return this.providersRepository.findSchedulesByProviderId(provider._id);
  }

  async updateRecurringSchedule(
    userIdStr: string,
    dayOfWeek: number,
    workingHours: Array<{ start: string; end: string }>,
    capability: ScheduleCapability | null = null,
  ): Promise<ProviderScheduleDocument> {
    const schedules = await this.updateRecurringSchedules(
      userIdStr,
      [dayOfWeek],
      workingHours,
      capability,
    );
    return schedules[0];
  }

  async updateRecurringSchedules(
    userIdStr: string,
    dayOfWeeks: number[],
    workingHours: Array<{ start: string; end: string }>,
    capability: ScheduleCapability | null = null,
    replaceUnselected = false,
    hourlySlotDurationMinutes = 120,
  ): Promise<ProviderScheduleDocument[]> {
    const normalizedDays = [...new Set(dayOfWeeks)]
      .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
      .sort((a, b) => a - b);
    if (normalizedDays.length === 0) {
      throw new BadRequestException('Hãy chọn ít nhất một ngày làm việc.');
    }

    const normalizedHours = this.validateWorkingHours(workingHours);
    if (!Number.isInteger(hourlySlotDurationMinutes) || hourlySlotDurationMinutes < 30 || hourlySlotDurationMinutes > 360 || hourlySlotDurationMinutes % 30 !== 0) {
      throw new BadRequestException('Thời lượng mỗi lượt thuê phải là bội số 30 phút, từ 30 phút đến 6 giờ.');
    }
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserId(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const saved = await Promise.all(
      normalizedDays.map((dayOfWeek) =>
        this.providersRepository.upsertRecurringSchedule(
          provider._id,
          dayOfWeek,
          normalizedHours,
          capability,
          hourlySlotDurationMinutes,
        ),
      ),
    );

    if (replaceUnselected) {
      const unselectedDays = [0, 1, 2, 3, 4, 5, 6].filter(
        (day) => !normalizedDays.includes(day),
      );
      await this.closeUnselectedDaysInternal(
        provider._id,
        unselectedDays,
        capability ?? null,
      );
    }

    bumpProviderAvailabilityVersion(provider._id.toString());
    return saved;
  }

  private async closeUnselectedDaysInternal(
    providerId: Types.ObjectId,
    days: number[],
    capability: ScheduleCapability | null,
  ): Promise<void> {
    if (days.length === 0) return;

    if (
      capability !== null &&
      typeof this.providersRepository.findRecurringSchedules === 'function'
    ) {
      const existing = await this.providersRepository.findRecurringSchedules(
        providerId,
        days,
      );
      const nullFallbackDays = new Set(
        (existing || [])
          .filter((s) => s.capability === null || s.capability === undefined)
          .map((s) => Number(s.dayOfWeek)),
      );
      const overrideAsClosedDays = days.filter((d) => nullFallbackDays.has(d));
      const deletableDays = days.filter((d) => !nullFallbackDays.has(d));

      await Promise.all([
        ...overrideAsClosedDays.map((day) =>
          this.providersRepository.upsertRecurringSchedule(
            providerId,
            day,
            [],
            capability,
          ),
        ),
        deletableDays.length > 0 &&
        typeof this.providersRepository.deleteRecurringSchedules === 'function'
          ? this.providersRepository.deleteRecurringSchedules(
              providerId,
              deletableDays,
              capability,
            )
          : Promise.resolve(0),
      ]);
      return;
    }

    if (typeof this.providersRepository.deleteRecurringSchedules === 'function') {
      await this.providersRepository.deleteRecurringSchedules(
        providerId,
        days,
        capability ?? null,
      );
    }
  }

  async closeRecurringScheduleDay(
    userIdStr: string,
    dayOfWeek: number,
    capability: ScheduleCapability | null = null,
  ): Promise<{ closed: boolean; dayOfWeek: number }> {
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 0 || dayOfWeek > 6) {
      throw new BadRequestException('Thứ trong tuần không hợp lệ (0-6).');
    }
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserId(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    await this.closeUnselectedDaysInternal(
      provider._id,
      [dayOfWeek],
      capability ?? null,
    );
    bumpProviderAvailabilityVersion(provider._id.toString());
    return { closed: true, dayOfWeek };
  }

  private validateWorkingHours(
    workingHours: Array<{ start: string; end: string }>,
  ): Array<{ start: string; end: string }> {
    if (!Array.isArray(workingHours) || workingHours.length === 0) {
      throw new BadRequestException('Hãy thêm ít nhất một ca làm việc.');
    }

    const toMinutes = (time: string): number | null => {
      if (!/^\d{2}:\d{2}$/.test(time)) return null;
      const [hour, minute] = time.split(':').map(Number);
      if (hour > 23 || minute > 59) return null;
      return hour * 60 + minute;
    };

    const normalized = workingHours
      .map((slot) => {
        const start = String(slot?.start || '').trim();
        const end = String(slot?.end || '').trim();
        const startMinutes = toMinutes(start);
        const endMinutes = toMinutes(end);
        if (
          startMinutes === null ||
          endMinutes === null ||
          startMinutes >= endMinutes
        ) {
          throw new BadRequestException(
            'Mỗi ca phải có giờ bắt đầu trước giờ kết thúc (định dạng HH:mm).',
          );
        }
        return { start, end, startMinutes, endMinutes };
      })
      .sort((a, b) => a.startMinutes - b.startMinutes);

    for (let index = 1; index < normalized.length; index += 1) {
      if (normalized[index].startMinutes < normalized[index - 1].endMinutes) {
        throw new BadRequestException(
          'Các ca làm việc không được chồng lên nhau.',
        );
      }
    }

    return normalized.map(({ start, end }) => ({ start, end }));
  }
  async updateSpecificDateSchedule(
    userIdStr: string,
    dateStr: string,
    isOffDay: boolean,
    customSlots: Array<{ timeSlot: string; status: string }>,
    capability: ScheduleCapability | null = null,
    reason?: string | null,
  ): Promise<ProviderScheduleDocument> {
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserId(userId);
    if (!provider) {
      throw new NotFoundException('Provider profile not found');
    }

    const specificDate = new Date(dateStr);
    const offDays = isOffDay ? [specificDate] : [];
    const reasonToSave =
      isOffDay || (customSlots && customSlots.length > 0)
        ? reason?.trim() || null
        : null;

    const saved = await this.providersRepository.upsertSpecificDateSchedule(
      provider._id,
      specificDate,
      offDays,
      customSlots,
      capability,
      reasonToSave,
    );
    bumpProviderAvailabilityVersion(provider._id.toString());
    return saved;
  }

  async getProviderAnalytics(
    userIdStr: string,
    period = 'month',
    from?: string,
    to?: string,
  ) {
    const userId = this.toObjectId(userIdStr);
    const provider = await this.providersRepository.findByUserId(userId);
    if (!provider) {
      throw new NotFoundException('Không tìm thấy thông tin đối tác');
    }

    const providerId = provider._id;

    // Date range filter support (VS-103)
    const dateFilter: any = {};
    if (from && to) {
      const sStr = from.includes('T') ? from : `${from}T00:00:00.000Z`;
      const eStr = to.includes('T') ? to : `${to}T23:59:59.999Z`;
      dateFilter.createdAt = { $gte: new Date(sStr), $lte: new Date(eStr) };
    } else if (from) {
      const sStr = from.includes('T') ? from : `${from}T00:00:00.000Z`;
      dateFilter.createdAt = { $gte: new Date(sStr) };
    }

    // 1. UC-K04 & UC-K09: Doanh thu & hoa hồng
    const bookings = await this.bookingModel.find({
      providerIds: providerId,
      status: {
        $in: [
          'COMPLETED',
          'CONFIRMED',
          'DEPOSIT_PAID',
          'PICKED_UP',
          'RETURNED',
        ],
      },
      ...dateFilter,
    });

    const bookingIds = bookings.map((booking) => booking._id);
    const revenueItems = bookingIds.length
      ? await this.bookingItemModel
        .find({ bookingId: { $in: bookingIds }, providerId } as any)
        .lean()
      : [];
    const revenueByBooking = new Map<string, number>();
    const commissionBaseByBooking = new Map<string, number>();
    for (const item of revenueItems as any[]) {
      const bookingKey = item.bookingId.toString();
      const grossService = item.unitPrice * (item.quantity || 1);
      const providerDiscount =
        Number(item.comboDiscountAmount || 0) +
        Number(item.shopVoucherDiscountAmount || 0);
      revenueByBooking.set(
        bookingKey,
        (revenueByBooking.get(bookingKey) || 0) + grossService,
      );
      commissionBaseByBooking.set(
        bookingKey,
        (commissionBaseByBooking.get(bookingKey) || 0) +
        Math.max(0, grossService - providerDiscount),
      );
    }
    const totalRevenue = Array.from(revenueByBooking.values()).reduce(
      (sum, amount) => sum + amount,
      0,
    );

    const commissionPolicy: CommissionPolicyValue = this.policyResolverService
      ? await this.policyResolverService.getCommissionPolicy().catch(
        () =>
          DEFAULT_POLICY_VALUES[
          PolicyCode.CommissionPolicy
          ] as CommissionPolicyValue,
      )
      : (DEFAULT_POLICY_VALUES[
        PolicyCode.CommissionPolicy
      ] as CommissionPolicyValue);

    const settlementByBooking = new Map<string, number>();
    if (this.settlementModel && bookingIds.length > 0) {
      const settlements = await this.settlementModel
        .find({
          providerId,
          bookingId: { $in: bookingIds },
          status: { $ne: 'CANCELLED' },
        } as any)
        .select('bookingId commissionAmount')
        .lean()
        .catch(() => []);
      for (const s of settlements as any[]) {
        const bKey = String(s.bookingId);
        settlementByBooking.set(
          bKey,
          (settlementByBooking.get(bKey) || 0) + Number(s.commissionAmount || 0),
        );
      }
    }

    let commissionFee = 0;
    for (const booking of bookings as any[]) {
      const bKey = booking._id.toString();
      if (settlementByBooking.has(bKey)) {
        commissionFee += settlementByBooking.get(bKey)!;
        continue;
      }
      const commissionBase = commissionBaseByBooking.get(bKey) || 0;
      if (commissionBase <= 0) continue;

      const isCombo =
        String(booking.bookingType || '').toUpperCase() === 'COMBO';
      const providerCount = Array.isArray(booking.providerIds)
        ? new Set(booking.providerIds.map((id: any) => String(id))).size
        : 1;
      const rate = isCombo
        ? providerCount <= 1
          ? commissionPolicy.sameProviderComboCommissionRate
          : commissionPolicy.crossProviderComboCommissionRate
        : commissionPolicy.defaultCommissionRate;

      commissionFee += Math.max(
        Math.round(commissionBase * rate),
        commissionPolicy.minCommissionAmount ?? 0,
      );
    }

    // VS-103: Thống kê riêng cho dịch vụ thuê (Ao Dai Rental)
    const rentalBookings = bookings.filter((b: any) => {
      const bType = String(b.bookingType || '').toUpperCase();
      return bType === 'AODAI_RENTAL' || bType === 'RENTAL';
    });
    const rentalBookingIds = new Set(
      rentalBookings.map((b) => b._id.toString()),
    );
    const rentalRevenue = Array.from(revenueByBooking.entries()).reduce(
      (sum, [bId, amt]) => {
        return rentalBookingIds.has(bId) ? sum + amt : sum;
      },
      0,
    );
    const rentalOrderCount = rentalBookings.length;

    // 2. UC-K13: Tỷ lệ đặt lịch thành công & hủy lịch
    const allBookingsCount = await this.bookingModel.countDocuments({
      providerIds: providerId,
      ...dateFilter,
    });
    const successBookingsCount = await this.bookingModel.countDocuments({
      providerIds: providerId,
      status: 'COMPLETED',
      ...dateFilter,
    });
    const cancelledBookingsCount = await this.bookingModel.countDocuments({
      providerIds: providerId,
      status: 'CANCELLED',
      ...dateFilter,
    });

    const successRate = allBookingsCount
      ? Math.round((successBookingsCount / allBookingsCount) * 1000) / 10
      : 0;
    const cancelRate = allBookingsCount
      ? Math.round((cancelledBookingsCount / allBookingsCount) * 1000) / 10
      : 0;

    // 3. UC-K05 & VS-104: Sản phẩm phổ biến nhất (Top 5 theo shop)
    const popularItems = await this.bookingItemModel.aggregate([
      { $match: { providerId } },
      {
        $group: {
          _id: '$productId',
          count: { $sum: { $ifNull: ['$quantity', 1] } },
        },
      },
      { $sort: { count: -1 } },
      { $limit: 5 },
    ]);

    const productIds = popularItems.map((item) => item._id).filter(Boolean);
    const products =
      productIds.length > 0
        ? await this.productModel
          .find({ _id: { $in: productIds } })
          .select('name images')
          .lean()
        : [];
    const productMap = new Map(products.map((p) => [p._id.toString(), p]));

    const popularProducts = popularItems
      .map((item) => {
        if (!item._id) return null;
        const prod = productMap.get(item._id.toString());
        if (!prod) return null;
        return {
          productId: prod._id.toString(),
          _id: prod._id.toString(),
          name: prod.name,
          image: prod.images?.[0] || '/hong_lien_hoa.png',
          count: item.count,
          rentalCount: item.count,
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    // 4. UC-K06 & VS-105: Quản lý tồn kho / Trạng thái sản phẩm kèm tỷ lệ phần trăm
    const totalProducts = await this.productModel.countDocuments({
      providerId,
      deletedAt: null,
    });

    const providerProducts = await this.productModel
      .find({ providerId, deletedAt: null })
      .select('_id');
    const providerProductIds = providerProducts.map((p) => p._id);

    const invRawRows: Array<{ _id: string; count: number }> =
      await this.bookingModel.db.model('InventoryItem').aggregate([
        {
          $match: {
            $or: [{ providerId }, { productId: { $in: providerProductIds } }],
          },
        },
        { $group: { _id: '$status', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
      ]);

    const totalInvItems = invRawRows.reduce((sum, r) => sum + r.count, 0);

    const statusNameMap: Record<string, string> = {
      AVAILABLE: 'Available',
      RENTED: 'In Use',
      CLEANING: 'Cleaning',
      MAINTENANCE: 'Maintenance',
      DAMAGED: 'Damaged',
    };

    const inventoryStatus = invRawRows.map((row) => {
      const percentage =
        totalInvItems > 0 ? Math.round((row.count / totalInvItems) * 100) : 0;
      const statusKey = String(row._id || '').toUpperCase();
      return {
        name: statusNameMap[statusKey] || statusKey,
        status: statusKey,
        count: row.count,
        percentage,
        percentageFormatted: `${percentage}%`,
        detail: '',
        color:
          statusKey === 'AVAILABLE'
            ? 'available'
            : statusKey === 'RENTED'
              ? 'rental'
              : 'maintenance',
      };
    });

    // 5. UC-K08: Doanh thu theo thời gian (Tuần, Tháng, Năm)
    const revenueGrowth = [];
    const now = new Date();

    if (period === 'week') {
      const dayNames = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        const dayStart = new Date(
          d.getFullYear(),
          d.getMonth(),
          d.getDate(),
          0,
          0,
          0,
          0,
        );
        const dayEnd = new Date(
          d.getFullYear(),
          d.getMonth(),
          d.getDate(),
          23,
          59,
          59,
          999,
        );
        const value = bookings.reduce((sum, booking) => {
          const createdAt = new Date((booking as any).createdAt);
          return createdAt >= dayStart && createdAt <= dayEnd
            ? sum + (revenueByBooking.get(booking._id.toString()) || 0)
            : sum;
        }, 0);
        const shortLabel = dayNames[d.getDay()];
        const label = `${shortLabel} (${d.getDate()}/${d.getMonth() + 1})`;
        revenueGrowth.push({ label, shortLabel, value });
      }
    } else if (period === 'year') {
      const currentYear = now.getFullYear();
      for (let i = 4; i >= 0; i--) {
        const year = currentYear - i;
        const yearStart = new Date(year, 0, 1, 0, 0, 0, 0);
        const yearEnd = new Date(year, 11, 31, 23, 59, 59, 999);
        const value = bookings.reduce((sum, booking) => {
          const createdAt = new Date((booking as any).createdAt);
          return createdAt >= yearStart && createdAt <= yearEnd
            ? sum + (revenueByBooking.get(booking._id.toString()) || 0)
            : sum;
        }, 0);
        revenueGrowth.push({ label: `${year}`, shortLabel: `${year}`, value });
      }
    } else {
      // 'month'
      for (let i = 5; i >= 0; i--) {
        const month = new Date(now);
        month.setDate(1);
        month.setHours(0, 0, 0, 0);
        month.setMonth(month.getMonth() - i);
        const monthStart = new Date(month.getFullYear(), month.getMonth(), 1);
        const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 1);
        const value = bookings.reduce((sum, booking) => {
          const createdAt = new Date((booking as any).createdAt);
          return createdAt >= monthStart && createdAt < monthEnd
            ? sum + (revenueByBooking.get(booking._id.toString()) || 0)
            : sum;
        }, 0);
        revenueGrowth.push({
          label: `Tháng ${month.getMonth() + 1}`,
          shortLabel: `T${month.getMonth() + 1}`,
          value,
        });
      }
    }

    // 6. UC-K10: Lịch booking (Lấy lịch chụp thật của photographer)
    const upcomingSchedules = [];
    try {
      const dbSchedules = await this.bookingModel.db
        .model('BookingSchedule')
        .find({
          bookingId: { $in: bookings.map((b) => b._id) },
          scheduleType: 'PHOTOSHOOT',
          scheduledDate: { $gte: new Date(new Date().setHours(0, 0, 0, 0)) },
        } as any)
        .populate({
          path: 'bookingId',
          populate: { path: 'customerId' },
        } as any)
        .sort({ scheduledDate: 1 })
        .limit(5)
        .lean()
        .exec();

      for (const s of dbSchedules as any[]) {
        const b = s.bookingId;
        if (!b) continue;
        const cust = b.customerId;
        const custName =
          s.notes ||
          cust?.fullName ||
          cust?.email?.split('@')[0] ||
          'Khách hàng';
        const dateStr = s.scheduledDate
          ? new Date(s.scheduledDate).toLocaleDateString('vi-VN')
          : '';
        const statusStr =
          b.status === 'DEPOSIT_PAID'
            ? 'Đã cọc'
            : b.status === 'PENDING'
              ? 'Chờ duyệt'
              : 'Đã xác nhận';
        upcomingSchedules.push({
          customerName: custName,
          date: dateStr,
          time: s.timeSlot || 'Cả ngày',
          status: statusStr,
          color: b.status === 'DEPOSIT_PAID' ? 'deposit' : 'pending',
        });
      }
    } catch (err) {
      console.error('Lỗi khi lấy lịch trình thực tế:', err);
    }

    // 7. UC-K11: Phong cách / Concept phổ biến (Lấy thật từ photographyPackageId của booking items)
    const popularConcepts = [];
    try {
      const popularPhotoPackages = await this.bookingItemModel.aggregate([
        { $match: { providerId, photographyPackageId: { $ne: null } } } as any,
        { $group: { _id: '$photographyPackageId', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 4 },
      ]);

      let totalConceptBookings = 0;
      const tempConcepts = [];
      for (const item of popularPhotoPackages) {
        if (item._id) {
          const pkg = (await this.bookingModel.db
            .model('PhotographyPackage')
            .findById(item._id)
            .lean()
            .exec()) as any;
          if (pkg) {
            tempConcepts.push({
              name: pkg.name,
              count: item.count,
            });
            totalConceptBookings += item.count;
          }
        }
      }

      const colors = ['#4A0E17', '#706E3B', '#B89047', '#A0A0A0'];
      for (let i = 0; i < tempConcepts.length; i++) {
        const pct = totalConceptBookings
          ? Math.round((tempConcepts[i].count / totalConceptBookings) * 100)
          : 0;
        popularConcepts.push({
          name: tempConcepts[i].name,
          percentage: pct,
          color: colors[i % colors.length],
        });
      }
    } catch (err) {
      console.error('Lỗi khi lấy gói concept thực tế:', err);
    }

    // 8. UC-K12: Theo dõi đánh giá
    const avgRating = provider.rating?.averageRating ?? 0;

    return {
      capabilities: provider.capabilities,
      totalRevenue,
      commissionFee,
      successRate,
      cancelRate,
      totalProducts,
      averageRentalDuration: null,
      popularProducts,
      inventoryStatus,
      revenueGrowth,
      upcomingSchedules,
      popularConcepts,
      averageRating: avgRating,
      rentalStats: {
        orderCount: rentalOrderCount,
        revenue: rentalRevenue,
      },
      rentalOrderCount,
      rentalRevenue,
    };
  }

  private toObjectId(id: string): Types.ObjectId {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid ID');
    }
    return new Types.ObjectId(id);
  }

  private async requireProvider(userIdStr: string): Promise<ProviderDocument> {
    const provider = await this.providersRepository.findByUserId(
      this.toObjectId(userIdStr),
    );
    if (!provider) throw new NotFoundException('Provider profile not found');
    return provider;
  }

  /**
   * GET /providers/me/wallet
   * Trả về số dư ví thợ ảnh (pendingBalance, availableBalance, totalEarned)
   * và 10 settlement gần nhất để hiển thị lịch sử giao dịch.
   */
  async getWallet(userIdStr: string) {
    const provider = await this.providersRepository.findByUserIdWithWallet(
      this.toObjectId(userIdStr),
    );
    if (!provider) throw new NotFoundException('Provider profile not found');

    const wallet = provider.wallet ?? {
      pendingBalance: 0,
      availableBalance: 0,
      totalEarned: 0,
      lastUpdatedAt: null,
    };

    // Fetch 10 most recent completed settlements for this provider
    const Settlement = this.bookingModel.db.model('Settlement');
    const recentSettlements = await Settlement.find({
      providerId: provider._id,
    })
      .sort({ createdAt: -1 })
      .limit(10)
      .select(
        'settlementCode bookingId netAmount payableAmount status createdAt',
      )
      .populate({ path: 'bookingId', select: 'bookingCode bookingType' })
      .lean();

    return {
      wallet: {
        pendingBalance: wallet.pendingBalance,
        availableBalance: wallet.availableBalance,
        totalEarned: wallet.totalEarned,
        lastUpdatedAt: wallet.lastUpdatedAt,
      },
      recentSettlements: recentSettlements.map((s: any) => ({
        settlementCode: s.settlementCode,
        bookingCode: s.bookingId?.bookingCode ?? '—',
        bookingType: s.bookingId?.bookingType ?? '—',
        netAmount: s.netAmount,
        payableAmount: s.payableAmount,
        status: s.status,
        createdAt: s.createdAt,
      })),
    };
  }

  /**
   * VS-107: completed photography/combo settlements are the source of truth
   * for earnings.  This avoids reporting unpaid or cancelled bookings as
   * income and returns zeros for a new photographer.
   */
  async getEarnings(userIdStr: string) {
    const provider = await this.requireProvider(userIdStr);
    const Settlement = this.bookingModel.db.model('Settlement');
    const rows = await Settlement.aggregate([
      {
        $match: {
          providerId: provider._id,
          status: 'SETTLED',
        },
      },
      {
        $lookup: {
          from: 'bookings',
          localField: 'bookingId',
          foreignField: '_id',
          as: 'booking',
        },
      },
      { $unwind: '$booking' },
      {
        $match: {
          'booking.status': 'COMPLETED',
          'booking.bookingType': { $in: ['PHOTOGRAPHY', 'COMBO'] },
        },
      },
      {
        $group: {
          _id: null,
          completedShoots: { $sum: 1 },
          grossEarnings: { $sum: { $ifNull: ['$grossAmount', 0] } },
          platformCommission: { $sum: { $ifNull: ['$commissionAmount', 0] } },
          netPayout: { $sum: { $ifNull: ['$payableAmount', '$netAmount'] } },
        },
      },
    ]);

    const summary = rows[0] ?? {
      completedShoots: 0,
      grossEarnings: 0,
      platformCommission: 0,
      netPayout: 0,
    };
    const commissionRate =
      summary.grossEarnings > 0
        ? Number(
          (
            (summary.platformCommission / summary.grossEarnings) *
            100
          ).toFixed(2),
        )
        : 0;

    return {
      completedShoots: summary.completedShoots,
      grossEarnings: summary.grossEarnings,
      totalEarnings: summary.grossEarnings,
      platformCommission: summary.platformCommission,
      commissionPaid: summary.platformCommission,
      commissionRate,
      netPayout: summary.netPayout,
    };
  }

  /** VS-108: calendar events for the authenticated photographer. */
  async getPhotographerCalendar(
    userIdStr: string,
    month?: string,
    from?: string,
    to?: string,
    staffId?: string,
  ) {
    const provider = await this.requireProvider(userIdStr);
    let start: Date;
    let end: Date;

    if (month) {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
        throw new BadRequestException('month must use YYYY-MM format');
      }
      const [year, monthIndex] = month.split('-').map(Number);
      start = new Date(Date.UTC(year, monthIndex - 1, 1));
      end = new Date(Date.UTC(year, monthIndex, 1));
    } else {
      const now = new Date();
      start = from
        ? new Date(`${from}T00:00:00.000Z`)
        : new Date(now.setHours(0, 0, 0, 0));
      end = to
        ? new Date(`${to}T23:59:59.999Z`)
        : new Date(
          Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 3, 1),
        );
    }
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      start >= end
    ) {
      throw new BadRequestException('Invalid calendar date range');
    }

    const scheduleMatch: Record<string, unknown> = {
      providerId: provider._id,
      scheduleType: 'PHOTOSHOOT',
    };
    if (staffId && Types.ObjectId.isValid(staffId)) {
      scheduleMatch.assignedStaffId = new Types.ObjectId(staffId);
    }

    const BookingSchedule = this.bookingModel.db.model('BookingSchedule');
    const schedules = await BookingSchedule.aggregate([
      {
        $match: scheduleMatch,
      },
      {
        $addFields: { eventDate: { $ifNull: ['$startsAt', '$scheduledDate'] } },
      },
      { $match: { eventDate: { $gte: start, $lt: end } } },
      {
        $lookup: {
          from: 'bookings',
          localField: 'bookingId',
          foreignField: '_id',
          as: 'booking',
        },
      },
      { $unwind: { path: '$booking', preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: 'booking_items',
          localField: 'bookingItemId',
          foreignField: '_id',
          as: 'bookingItem',
        },
      },
      { $unwind: { path: '$bookingItem', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 1,
          bookingId: 1,
          eventDate: 1,
          providerLocalDate: 1,
          startsAt: 1,
          endsAt: 1,
          timeSlot: 1,
          assignedStaffId: 1,
          assignedStaffSnapshot: 1,
          checkedInAt: 1,
          shootFinishedAt: 1,
          staffFieldNote: 1,
          scheduleStatus: '$status',
          bookingStatus: '$booking.status',
          bookingCode: '$booking.bookingCode',
          location: {
            $ifNull: [
              '$locationAddress',
              {
                $ifNull: [
                  '$bookingItem.shootLocation',
                  '$bookingItem.shootLocationSnapshot.address',
                ],
              },
            ],
          },
        },
      },
      { $sort: { eventDate: 1, startsAt: 1 } },
    ]);

    const events = schedules.map((schedule: any) => {
      const cancelled =
        schedule.scheduleStatus === 'CANCELLED' ||
        schedule.bookingStatus === 'CANCELLED';
      const date =
        schedule.providerLocalDate ||
        new Date(schedule.eventDate).toISOString().slice(0, 10);
      return {
        id: schedule._id?.toString(),
        bookingId: schedule.bookingId?.toString(),
        bookingCode: schedule.bookingCode || '',
        date,
        startsAt: schedule.startsAt || schedule.eventDate,
        endsAt: schedule.endsAt || null,
        timeSlot: schedule.timeSlot || null,
        location: schedule.location || '',
        assignedStaffId: schedule.assignedStaffId?.toString() ?? null,
        assignedStaffSnapshot: schedule.assignedStaffSnapshot ?? null,
        checkedInAt: schedule.checkedInAt ?? null,
        shootFinishedAt: schedule.shootFinishedAt ?? null,
        staffFieldNote: schedule.staffFieldNote ?? null,
        status: cancelled
          ? 'CANCELLED'
          : schedule.scheduleStatus || 'CONFIRMED',
        cancelled,
        markerColor: cancelled ? 'gray' : 'green',
        textDecoration: cancelled ? 'line-through' : 'none',
      };
    });

    return {
      month: month || null,
      from: start.toISOString(),
      to: end.toISOString(),
      events,
      data: events,
    };
  }
}
