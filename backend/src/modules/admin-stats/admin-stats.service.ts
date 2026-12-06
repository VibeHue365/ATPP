import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { User, UserDocument } from '../users/schemas/user.schema';
import {
  Provider,
  ProviderDocument,
  ProviderCapability,
  ProviderStatus,
} from '../providers/schemas/provider.schema';
import { Product, ProductDocument } from '../products/schemas/product.schema';
import {
  Booking,
  BookingDocument,
  BookingStatus,
  BookingType,
} from '../bookings/schemas/booking.schema';
import {
  BookingItem,
  BookingItemDocument,
  BookingItemType,
} from '../bookings/schemas/booking-item.schema';
import {
  Payment,
  PaymentDocument,
  PaymentStatus,
  PaymentPurpose,
} from '../payments/schemas/payment.schema';
import { RefreshToken } from '../auth/schemas/refresh-token.schema';
import { AnalyticsService } from '../analytics/services/analytics.service';
import { resolveOverviewChartRange } from './overview-chart-range';
import {
  ProviderVerification,
  ProviderVerificationDocument,
  VerificationStatus,
} from '../providers/schemas/provider-verification.schema';
import {
  Dispute,
  DisputeDocument,
  DisputeStatus,
} from '../disputes/schemas/dispute.schema';
import { Review, ReviewDocument } from '../reviews/schemas/review.schema';
import { ProductModerationStatus } from '../products/schemas/product.schema';
import {
  ComboPromotion,
  ComboPromotionDocument,
  ComboPromotionStatus,
} from '../products/schemas/combo-promotion.schema';
import { buildVietnameseRegexPattern } from '../../common/utils/vietnamese.util';
import { sanitizeRealAvatarUrl } from '../../common/utils/media-url.util';
import {
  InventoryItem,
  InventoryItemDocument,
} from '../products/schemas/inventory-item.schema';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { listOverdueRentalBookingIds, type RentalOverdueSort } from '../bookings/services/rental-overdue-query';
import {
  Settlement,
  SettlementDocument,
} from '../settlements/schemas/settlement.schema';
import { SettlementStatus } from '../settlements/constants/settlement-status.enum';
import { PolicyResolverService } from '../system-policies/services/policy-resolver.service';
import {
  DEFAULT_POLICY_VALUES,
  type CommissionPolicyValue,
} from '../system-policies/services/default-policy-values';
import { PolicyCode } from '../system-policies/constants/policy-code.enum';

@Injectable()
export class AdminStatsService {
  private overviewStatsCache = new Map<
    string,
    { data: any; cachedAt: number }
  >();
  private inFlightRequests = new Map<string, Promise<any>>();
  private readonly CACHE_TTL_MS = 60_000;

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<ProviderDocument>,
    @InjectModel(Product.name)
    private readonly productModel: Model<ProductDocument>,
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<BookingDocument>,
    @InjectModel(BookingItem.name)
    private readonly bookingItemModel: Model<BookingItemDocument>,
    @InjectModel(Payment.name)
    private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(RefreshToken.name)
    private readonly refreshTokenModel: Model<RefreshToken>,
    @InjectModel(ProviderVerification.name)
    private readonly providerVerificationModel: Model<ProviderVerificationDocument>,
    @InjectModel(Dispute.name)
    private readonly disputeModel: Model<DisputeDocument>,
    @InjectModel(Review.name)
    private readonly reviewModel: Model<ReviewDocument>,
    @InjectModel(ComboPromotion.name)
    private readonly comboPromotionModel: Model<ComboPromotionDocument>,
    @InjectModel(InventoryItem.name)
    private readonly inventoryItemModel: Model<InventoryItemDocument>,
    private readonly analyticsService: AnalyticsService,
    @Optional()
    @InjectModel(Settlement.name)
    private readonly settlementModel?: Model<SettlementDocument>,
    @Optional()
    private readonly policyResolverService?: PolicyResolverService,
  ) {}

  async getAdminStats(period = 'month', selectedMonth?: string) {
    const range = resolveOverviewChartRange(period, selectedMonth);
    const cacheKey = `${range.period}:${range.monthKey}`;
    const cached = this.overviewStatsCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < this.CACHE_TTL_MS) {
      return cached.data;
    }

    if (this.inFlightRequests.has(cacheKey)) {
      return this.inFlightRequests.get(cacheKey)!;
    }

    const computePromise = this.computeAdminStats(range.period, range.monthKey)
      .then((data) => {
        this.overviewStatsCache.set(cacheKey, { data, cachedAt: Date.now() });
        this.inFlightRequests.delete(cacheKey);
        return data;
      })
      .catch((err) => {
        this.inFlightRequests.delete(cacheKey);
        throw err;
      });

    this.inFlightRequests.set(cacheKey, computePromise);
    return computePromise;
  }

  private async resolveCommissionPolicySafe(): Promise<CommissionPolicyValue> {
    if (this.policyResolverService) {
      try {
        return await this.policyResolverService.getCommissionPolicy();
      } catch {
        // fallback to default values
      }
    }
    return DEFAULT_POLICY_VALUES[
      PolicyCode.CommissionPolicy
    ] as CommissionPolicyValue;
  }

  private async computePlatformCommission(
    totalRevenueFallback: number,
  ): Promise<number> {
    const policy = await this.resolveCommissionPolicySafe();

    if (!this.settlementModel) {
      return Math.round(totalRevenueFallback * policy.defaultCommissionRate);
    }

    const [settledAgg, settledBookingIds] = await Promise.all([
      this.settlementModel
        .aggregate<{ total: number }>([
          { $match: { status: { $ne: SettlementStatus.Cancelled } } },
          { $group: { _id: null, total: { $sum: '$commissionAmount' } } },
        ])
        .catch(() => []),
      this.settlementModel
        .distinct('bookingId', { status: { $ne: SettlementStatus.Cancelled } })
        .catch(() => []),
    ]);

    const settledCommission = settledAgg[0]?.total ?? 0;

    // Ước tính cho các đơn đã thanh toán nhưng chưa tạo Settlement (loại trừ tiền cọc & KM của shop)
    const unsettledBookings = await this.bookingModel
      .find({
        _id: { $nin: settledBookingIds },
        status: { $ne: BookingStatus.Cancelled },
        'paymentSummary.paymentStatus': {
          $in: ['PAID', 'PARTIAL_PAID', 'SUCCESS'],
        },
      } as any)
      .select('bookingType providerIds pricingSummary voucherSnapshot')
      .lean()
      .catch(() => []);

    const unsettledIds = (unsettledBookings as any[]).map((b) => b._id);
    const unsettledItems =
      unsettledIds.length > 0 && typeof this.bookingItemModel?.find === 'function'
        ? await this.bookingItemModel
            .find({ bookingId: { $in: unsettledIds } } as any)
            .select(
              'bookingId providerId itemType unitPrice quantity comboDiscountAmount shopVoucherDiscountAmount',
            )
            .lean()
            .catch(() => [])
        : [];

    const itemsByBooking = new Map<string, any[]>();
    for (const item of unsettledItems as any[]) {
      const bKey = String(item.bookingId);
      const list = itemsByBooking.get(bKey) || [];
      list.push(item);
      itemsByBooking.set(bKey, list);
    }

    let estimatedCommission = 0;
    for (const booking of unsettledBookings as any[]) {
      const bItems = itemsByBooking.get(String(booking._id)) || [];
      const isCombo =
        String(booking?.bookingType || '').toUpperCase() === 'COMBO';
      const providerCount = Array.isArray(booking?.providerIds)
        ? new Set(booking.providerIds.map((id: any) => String(id))).size
        : 1;
      const rate = isCombo
        ? providerCount <= 1
          ? policy.sameProviderComboCommissionRate
          : policy.crossProviderComboCommissionRate
        : policy.defaultCommissionRate;

      if (bItems.length > 0) {
        const baseByProvider = new Map<string, number>();
        for (const item of bItems) {
          const pKey = String(item.providerId);
          const serviceAmt = Number(item.unitPrice || 0) * (item.quantity || 1);
          const providerDiscount =
            Number(item.comboDiscountAmount || 0) +
            Number(item.shopVoucherDiscountAmount || 0);
          const itemBase = Math.max(0, serviceAmt - providerDiscount);
          baseByProvider.set(pKey, (baseByProvider.get(pKey) || 0) + itemBase);
        }
        for (const base of baseByProvider.values()) {
          if (base <= 0) continue;
          estimatedCommission += Math.max(
            Math.round(base * rate),
            policy.minCommissionAmount ?? 0,
          );
        }
        continue;
      }

      const subTotal = Number(booking?.pricingSummary?.subTotal ?? 0);
      const comboDiscount = Number(
        booking?.pricingSummary?.comboDiscountTotal ?? 0,
      );
      const shopVoucherDiscount = booking?.voucherSnapshot?.providerId
        ? Number(booking?.pricingSummary?.voucherDiscountTotal ?? 0)
        : 0;
      const commissionBase = Math.max(
        0,
        subTotal - comboDiscount - shopVoucherDiscount,
      );
      if (commissionBase <= 0) continue;

      estimatedCommission += Math.max(
        Math.round(commissionBase * rate),
        policy.minCommissionAmount ?? 0,
      );
    }

    return settledCommission + estimatedCommission;
  }

  private async computeAdminStats(period = 'month', selectedMonth?: string) {
    const customerFilter = {
      $and: [
        { roles: 'CUSTOMER' },
        { roles: { $nin: ['ADMIN', 'admin', 'PROVIDER'] } },
      ],
    };

    const [
      totalCustomers,
      activeCustomers,
      bannedCustomers,
      totalShops,
      activeProducts,
      totalPhotographers,
      totalPhotoBookings,
      revenueTotals,
      popularBookings,
      topProductsByBookings,
      topSearches,
      pageViews,
      highViewZeroBookingProducts,
      registrationGrowth,
      revenueGrowth,
      bookingGrowth,
      totalBookings,
      pendingVerifications,
      openDisputes,
    ] = await Promise.all([
      this.userModel.countDocuments(customerFilter as any),
      this.userModel.countDocuments({
        ...customerFilter,
        accountStatus: 'ACTIVE',
      } as any),
      this.userModel.countDocuments({
        ...customerFilter,
        accountStatus: 'BANNED',
      } as any),
      this.providerModel.countDocuments({
        capabilities: ProviderCapability.AoDaiRental,
      } as any),
      this.productModel.countDocuments({ status: 'ACTIVE' } as any),
      this.providerModel.countDocuments({ capabilities: 'PHOTOGRAPHY' } as any),
      this.bookingModel.countDocuments({
        bookingType: { $in: ['PHOTOGRAPHY', 'COMBO'] },
      } as any),
      this.paymentModel.aggregate<{ total: number }>([
        {
          $match: {
            status: { $in: [PaymentStatus.Success, 'SUCCESS', 'PAID'] },
            isCheckoutAnchor: { $ne: true },
            purpose: {
              $in: [
                PaymentPurpose.DepositPayment,
                PaymentPurpose.RemainingPayment,
                PaymentPurpose.FullPayment,
                PaymentPurpose.DepositRefund,
              ],
            },
          },
        },
        {
          $group: {
            _id: null,
            total: {
              $sum: {
                $cond: [
                  { $eq: ['$purpose', PaymentPurpose.DepositRefund] },
                  { $multiply: ['$amount', -1] },
                  '$amount',
                ],
              },
            },
          },
        },
      ]),
      this.bookingModel.aggregate([
        { $match: { status: { $ne: 'CANCELLED' } } },
        { $group: { _id: '$bookingType', count: { $sum: 1 } } },
      ]),
      this.bookingItemModel
        .aggregate([
          { $match: { productId: { $ne: null } } },
          {
            $group: {
              _id: '$productId',
              count: { $sum: { $ifNull: ['$quantity', 1] } },
            },
          },
          { $sort: { count: -1 } },
          { $limit: 10 },
          {
            $lookup: {
              from: 'products',
              localField: '_id',
              foreignField: '_id',
              as: 'product',
            },
          },
          { $unwind: { path: '$product', preserveNullAndEmptyArrays: false } },
        ])
        .catch(() => []),
      this.analyticsService.getTopSearches(10),
      this.analyticsService.getPageViews(),
      this.analyticsService.getHighViewZeroBookingProducts(10),
      this.getCustomerGrowth(period),
      this.getRevenueGrowth(period),
      this.getBookingGrowth(period),
      this.bookingModel.countDocuments({} as any),
      this.providerVerificationModel.countDocuments({
        status: {
          $in: [VerificationStatus.Submitted, VerificationStatus.UnderReview],
        },
      }),
      this.disputeModel.countDocuments({
        status: { $in: [DisputeStatus.Open, DisputeStatus.UnderReview] },
      }),
    ]);

    const totalRevenue = Math.max(0, revenueTotals[0]?.total ?? 0);
    const platformCommission =
      await this.computePlatformCommission(totalRevenue);

    const popularProducts = topProductsByBookings.map((r: any) => ({
      _id: r._id.toString(),
      name: r.product.name,
      basePrice: r.product.basePrice,
      viewCount: 0,
      rentCount: r.count,
    }));

    const topProductIds = popularProducts.map((p) => new Types.ObjectId(p._id));
    const viewCountMap =
      await this.analyticsService.getViewCountMap(topProductIds);
    const popularProductsWithViews = popularProducts.map((p) => ({
      ...p,
      viewCount: viewCountMap.get(p._id) ?? 0,
    }));

    const userBehavior = {
      topSearches,
      pageViews,
      popularBookings,
      popularProducts: popularProductsWithViews,
      highViewZeroBookingProducts,
    };

    const [
      chartPoints,
      serviceShare,
      topPartners,
      taskResult,
      recentActivities,
    ] = await Promise.all([
      this.getOverviewChartPoints(period, selectedMonth),
      this.getServiceShare(period, selectedMonth),
      this.getTopPartners(),
      this.getPendingTasks(),
      this.getRecentActivities(),
    ]);

    const extractGrowthPercentage = (
      buckets: Array<{ label: string; value: number }>,
    ) => {
      if (!buckets || buckets.length < 2) return 0;
      const current = buckets[buckets.length - 1]?.value ?? 0;
      const previous = buckets[buckets.length - 2]?.value ?? 0;
      if (previous <= 0) return current > 0 ? 100 : 0;
      return Number((((current - previous) / previous) * 100).toFixed(1));
    };

    const periodBookings = chartPoints.reduce(
      (sum, p) => sum + (p.bookings ?? 0),
      0,
    );
    const periodGmv = chartPoints.reduce(
      (sum, p) =>
        sum + ((p as any).gmv ?? Math.round((p.gmvMillions ?? 0) * 1_000_000)),
      0,
    );
    const periodComparison = await this.getOverviewPeriodComparison(
      period,
      periodBookings,
      periodGmv,
      selectedMonth,
    );

    const bookingGrowthPct = periodComparison.bookingGrowthPct;
    const revenueGrowthPct = periodComparison.gmvGrowthPct;
    const customerGrowthPct = extractGrowthPercentage(registrationGrowth);
    const activePartnerStats = await this.getActivePartnerStats();
    const customerIssueStats = await this.getCustomerIssueStats(customerFilter);
    const chartSummaryBookings = chartPoints.reduce((sum, point) => sum + point.bookings, 0);
    const chartSummaryGmv = chartPoints.reduce((sum, point) => sum + point.rawGmv, 0);

    return {
      customers: {
        total: totalCustomers,
        active: activeCustomers,
        banned: bannedCustomers,
        growth: registrationGrowth,
        // Counted over ALL customers (the admin page used to count them on its own list, which is
        // limited to 100 rows and filtered by the search box).
        restricted: customerIssueStats.restricted,
        newThisMonth: customerIssueStats.newThisMonth,
        withOpenIssues: customerIssueStats.withOpenIssues,
      },
      shops: {
        total: totalShops,
        activeProducts: activeProducts,
      },
      photographers: {
        total: totalPhotographers,
        bookings: totalPhotoBookings,
      },
      revenue: {
        total: totalRevenue,
        commission: platformCommission,
        growth: revenueGrowth,
      },
      bookings: {
        total: totalBookings,
        growth: bookingGrowth,
      },
      operational: {
        pendingVerifications,
        openDisputes,
      },
      userBehavior,
      kpis: {
        totalBookings: {
          value: totalBookings,
          growth: bookingGrowthPct,
        },
        gmv: {
          value: totalRevenue,
          growth: revenueGrowthPct,
        },
        activePartners: {
          value: activePartnerStats.active,
          growth: activePartnerStats.growth,
        },
        pendingApprovals: {
          total:
            taskResult.counts.pendingVerifications +
            taskResult.counts.pendingProducts +
            taskResult.counts.pendingCombos,
          growth: 0,
          partners: taskResult.counts.pendingVerifications,
          products: taskResult.counts.pendingProducts,
          combos: taskResult.counts.pendingCombos,
        },
        pendingRefunds: {
          value: taskResult.counts.pendingRefunds,
          growth: 0,
        },
        openDisputes: {
          value: taskResult.counts.openDisputes,
          growth: 0,
        },
      },
      chart: {
        period,
        periodLabel: this.getOverviewPeriodLabel(period, selectedMonth),
        summaryBookings: chartSummaryBookings,
        summaryGmv: chartSummaryGmv,
        bookingGrowthPct,
        gmvGrowthPct: revenueGrowthPct,
        points: chartPoints,
      },
      services: serviceShare,
      tasks: taskResult.tasks,
      topPartners,
      activities: recentActivities,
      alerts: taskResult.alerts,
    };
  }

  private getIctNowParts(now: Date = new Date()) {
    const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    return {
      year: vn.getUTCFullYear(),
      month: vn.getUTCMonth() + 1,
      day: vn.getUTCDate(),
      hour: vn.getUTCHours(),
    };
  }

  private makeIctDate(
    year: number,
    month: number,
    day: number,
    hour = 0,
    minute = 0,
    second = 0,
    ms = 0,
  ): Date {
    return new Date(
      Date.UTC(year, month - 1, day, hour, minute, second, ms) -
        7 * 60 * 60 * 1000,
    );
  }

  private getOverviewPeriodLabel(period = 'month', selectedMonth?: string): string {
    if (selectedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)) {
      const [selectedYear, selectedMonthNumber] = selectedMonth.split('-');
      return period === 'month'
        ? `Năm ${selectedYear}`
        : `Tháng ${selectedMonthNumber}/${selectedYear}`;
    }
    const { year, month, day } = this.getIctNowParts();
    const dd = String(day).padStart(2, '0');
    const mm = String(month).padStart(2, '0');
    if (period === 'day') {
      return `Hôm nay · ${dd}/${mm}/${year}`;
    }
    if (period === 'week') {
      return '7 ngày gần nhất';
    }
    if (period === 'year') {
      return `Năm ${year}`;
    }
    return `Tháng ${mm}/${year}`;
  }

  private async getOverviewChartPoints(period = 'month', selectedMonth?: string): Promise<
    Array<{
      day: string;
      label: string;
      fullLabel: string;
      bookings: number;
      gmv: number;
      gmvMillions: number;
      rawGmv: number;
    }>
  > {
    if (selectedMonth) {
      return this.getSelectedMonthOverviewChartPoints(period, selectedMonth);
    }
    const { year, month, day } = this.getIctNowParts();
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');

    let rangeStart: Date;
    let rangeEnd: Date;
    let mongoFormat: string;
    const slots: Array<{ key: string; day: string; fullLabel: string }> = [];

    if (period === 'day') {
      rangeStart = this.makeIctDate(year, month, day, 0, 0, 0, 0);
      rangeEnd = this.makeIctDate(year, month, day, 23, 59, 59, 999);
      mongoFormat = '%H';
      for (let h = 0; h < 24; h += 2) {
        const h1 = String(h).padStart(2, '0');
        const h2 = String(h + 2).padStart(2, '0');
        slots.push({
          key: h1,
          day: `${h1}h`,
          fullLabel: `${h1}:00–${h2}:00 · ${dd}/${mm}/${year}`,
        });
      }
    } else if (period === 'week') {
      const startRef = new Date(Date.UTC(year, month - 1, day - 6));
      rangeStart = this.makeIctDate(
        startRef.getUTCFullYear(),
        startRef.getUTCMonth() + 1,
        startRef.getUTCDate(),
        0,
        0,
        0,
        0,
      );
      rangeEnd = this.makeIctDate(year, month, day, 23, 59, 59, 999);
      mongoFormat = '%Y-%m-%d';
      for (let offset = 6; offset >= 0; offset -= 1) {
        const dRef = new Date(Date.UTC(year, month - 1, day - offset));
        const yStr = dRef.getUTCFullYear();
        const mStr = String(dRef.getUTCMonth() + 1).padStart(2, '0');
        const dStr = String(dRef.getUTCDate()).padStart(2, '0');
        slots.push({
          key: `${yStr}-${mStr}-${dStr}`,
          day: `${dStr}/${mStr}`,
          fullLabel: `Ngày ${dStr}/${mStr}/${yStr}`,
        });
      }
    } else if (period === 'year') {
      const startRef = new Date(Date.UTC(year, month - 12, 1));
      rangeStart = this.makeIctDate(
        startRef.getUTCFullYear(),
        startRef.getUTCMonth() + 1,
        1,
        0,
        0,
        0,
        0,
      );
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      rangeEnd = this.makeIctDate(year, month, lastDay, 23, 59, 59, 999);
      mongoFormat = '%Y-%m';
      for (let offset = 11; offset >= 0; offset -= 1) {
        const dRef = new Date(Date.UTC(year, month - 1 - offset, 1));
        const yStr = dRef.getUTCFullYear();
        const mStr = String(dRef.getUTCMonth() + 1).padStart(2, '0');
        slots.push({
          key: `${yStr}-${mStr}`,
          day: `T${dRef.getUTCMonth() + 1}`,
          fullLabel: `Tháng ${mStr}/${yStr}`,
        });
      }
    } else {
      const totalDaysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      rangeStart = this.makeIctDate(year, month, 1, 0, 0, 0, 0);
      rangeEnd = this.makeIctDate(year, month, totalDaysInMonth, 23, 59, 59, 999);
      mongoFormat = '%d';
      for (let d = 1; d <= totalDaysInMonth; d += 1) {
        const dayStr = String(d).padStart(2, '0');
        slots.push({
          key: dayStr,
          day: dayStr,
          fullLabel: `Ngày ${dayStr}/${mm}/${year}`,
        });
      }
    }

    const [paymentsByBucket, bookingsByBucket] = await Promise.all([
      this.paymentModel.aggregate<{ _id: string; totalAmount: number }>([
        {
          $match: {
            status: { $in: [PaymentStatus.Success, 'SUCCESS', 'PAID'] },
            isCheckoutAnchor: { $ne: true },
            purpose: {
              $in: [
                PaymentPurpose.DepositPayment,
                PaymentPurpose.RemainingPayment,
                PaymentPurpose.FullPayment,
                PaymentPurpose.DepositRefund,
              ],
            },
            $or: [
              { paidAt: { $gte: rangeStart, $lte: rangeEnd } },
              { paidAt: null, createdAt: { $gte: rangeStart, $lte: rangeEnd } },
            ],
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: mongoFormat,
                date: { $ifNull: ['$paidAt', '$createdAt'] },
                timezone: 'Asia/Ho_Chi_Minh',
              },
            },
            totalAmount: {
              $sum: {
                $cond: [
                  { $eq: ['$purpose', PaymentPurpose.DepositRefund] },
                  { $multiply: ['$amount', -1] },
                  '$amount',
                ],
              },
            },
          },
        },
      ]),
      this.bookingModel.aggregate<{ _id: string; count: number }>([
        {
          $match: {
            status: { $ne: 'CANCELLED' },
            createdAt: { $gte: rangeStart, $lte: rangeEnd },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: mongoFormat,
                date: '$createdAt',
                timezone: 'Asia/Ho_Chi_Minh',
              },
            },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const paymentMap = new Map<string, number>();
    for (const p of paymentsByBucket) {
      if (period === 'day') {
        const h = Number(p._id);
        const bucketHour = Number.isFinite(h)
          ? String(Math.floor(h / 2) * 2).padStart(2, '0')
          : p._id;
        paymentMap.set(bucketHour, (paymentMap.get(bucketHour) ?? 0) + p.totalAmount);
      } else {
        paymentMap.set(p._id, p.totalAmount);
      }
    }

    const bookingMap = new Map<string, number>();
    for (const b of bookingsByBucket) {
      if (period === 'day') {
        const h = Number(b._id);
        const bucketHour = Number.isFinite(h)
          ? String(Math.floor(h / 2) * 2).padStart(2, '0')
          : b._id;
        bookingMap.set(bucketHour, (bookingMap.get(bucketHour) ?? 0) + b.count);
      } else {
        bookingMap.set(b._id, b.count);
      }
    }

    return slots.map((slot) => {
      const gmv = Math.max(0, paymentMap.get(slot.key) ?? 0);
      return {
        day: slot.day,
        label: slot.day,
        fullLabel: slot.fullLabel,
        bookings: bookingMap.get(slot.key) ?? 0,
        gmv,
        gmvMillions: Number((gmv / 1_000_000).toFixed(2)),
        rawGmv: gmv,
      };
    });
  }

  private async getSelectedMonthOverviewChartPoints(
    period: string,
    selectedMonth: string,
  ): Promise<Array<{
    day: string;
    label: string;
    fullLabel: string;
    bookings: number;
    gmv: number;
    gmvMillions: number;
    rawGmv: number;
  }>> {
    const range = resolveOverviewChartRange(period, selectedMonth);
    const dateFormat = range.period === 'month' ? '%m' : '%d';
    const [paymentsByBucket, bookingsByBucket] = await Promise.all([
      this.paymentModel.aggregate<{ _id: string; totalAmount: number }>([
        {
          $match: {
            status: { $in: [PaymentStatus.Success, 'SUCCESS', 'PAID'] },
            isCheckoutAnchor: { $ne: true },
            purpose: {
              $in: [
                PaymentPurpose.DepositPayment,
                PaymentPurpose.RemainingPayment,
                PaymentPurpose.FullPayment,
                PaymentPurpose.DepositRefund,
              ],
            },
            $or: [
              { paidAt: { $gte: range.start, $lt: range.end } },
              { paidAt: null, createdAt: { $gte: range.start, $lt: range.end } },
            ],
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: dateFormat,
                date: { $ifNull: ['$paidAt', '$createdAt'] },
                timezone: 'Asia/Ho_Chi_Minh',
              },
            },
            totalAmount: {
              $sum: {
                $cond: [
                  { $eq: ['$purpose', PaymentPurpose.DepositRefund] },
                  { $multiply: ['$amount', -1] },
                  '$amount',
                ],
              },
            },
          },
        },
      ]),
      this.bookingModel.aggregate<{ _id: string; count: number }>([
        {
          $match: {
            status: { $ne: BookingStatus.Cancelled },
            createdAt: { $gte: range.start, $lt: range.end },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: dateFormat,
                date: '$createdAt',
                timezone: 'Asia/Ho_Chi_Minh',
              },
            },
            count: { $sum: 1 },
          },
        },
      ]),
    ]);

    const paymentMap = new Map(paymentsByBucket.map((entry) => [entry._id, entry.totalAmount]));
    const bookingMap = new Map(bookingsByBucket.map((entry) => [entry._id, entry.count]));
    const makePoint = (key: string, day: string, fullLabel: string) => {
      const gmv = Math.max(0, paymentMap.get(key) ?? 0);
      return {
        day,
        label: day,
        fullLabel,
        bookings: bookingMap.get(key) ?? 0,
        gmv,
        gmvMillions: Number((gmv / 1_000_000).toFixed(2)),
        rawGmv: gmv,
      };
    };

    if (range.period === 'month') {
      return Array.from({ length: 12 }, (_, index) => {
        const key = String(index + 1).padStart(2, '0');
        return makePoint(key, `T${index + 1}`, `Tháng ${key}/${range.year}`);
      });
    }

    const daysInMonth = new Date(range.year, range.month, 0).getDate();
    const daily = Array.from({ length: daysInMonth }, (_, index) => {
      const key = String(index + 1).padStart(2, '0');
      return makePoint(key, key, `Ngày ${key}/${String(range.month).padStart(2, '0')}/${range.year}`);
    });
    if (range.period === 'day') return daily;

    return Array.from({ length: Math.ceil(daysInMonth / 7) }, (_, index) => {
      const slice = daily.slice(index * 7, index * 7 + 7);
      const gmv = slice.reduce((sum, point) => sum + point.gmv, 0);
      const bookings = slice.reduce((sum, point) => sum + point.bookings, 0);
      const day = `Tuần ${index + 1}`;
      return {
        day,
        label: day,
        fullLabel: `${day} · ${String(range.month).padStart(2, '0')}/${range.year}`,
        bookings,
        gmv,
        gmvMillions: Number((gmv / 1_000_000).toFixed(2)),
        rawGmv: gmv,
      };
    });
  }

  private async getOverviewPeriodComparison(
    period: string,
    currentBookings: number,
    currentGmv: number,
    selectedMonth?: string,
  ): Promise<{ bookingGrowthPct: number; gmvGrowthPct: number }> {
    const { year, month, day } = this.getIctNowParts();
    let prevStart: Date;
    let prevEnd: Date;

    if (selectedMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(selectedMonth)) {
      const selectedRange = resolveOverviewChartRange(period, selectedMonth);
      if (selectedRange.period === 'month') {
        prevStart = new Date(`${selectedRange.year - 1}-01-01T00:00:00+07:00`);
        prevEnd = new Date(`${selectedRange.year}-01-01T00:00:00+07:00`);
      } else {
        prevEnd = selectedRange.monthStart;
        prevStart = new Date(prevEnd);
        prevStart.setMonth(prevStart.getMonth() - 1);
      }
    } else if (period === 'day') {
      const prevRef = new Date(Date.UTC(year, month - 1, day - 1));
      prevStart = this.makeIctDate(
        prevRef.getUTCFullYear(),
        prevRef.getUTCMonth() + 1,
        prevRef.getUTCDate(),
        0,
        0,
        0,
        0,
      );
      prevEnd = this.makeIctDate(
        prevRef.getUTCFullYear(),
        prevRef.getUTCMonth() + 1,
        prevRef.getUTCDate(),
        23,
        59,
        59,
        999,
      );
    } else if (period === 'week') {
      const prevStartRef = new Date(Date.UTC(year, month - 1, day - 13));
      const prevEndRef = new Date(Date.UTC(year, month - 1, day - 7));
      prevStart = this.makeIctDate(
        prevStartRef.getUTCFullYear(),
        prevStartRef.getUTCMonth() + 1,
        prevStartRef.getUTCDate(),
        0,
        0,
        0,
        0,
      );
      prevEnd = this.makeIctDate(
        prevEndRef.getUTCFullYear(),
        prevEndRef.getUTCMonth() + 1,
        prevEndRef.getUTCDate(),
        23,
        59,
        59,
        999,
      );
    } else if (period === 'year') {
      const prevStartRef = new Date(Date.UTC(year, month - 24, 1));
      const prevEndRef = new Date(Date.UTC(year, month - 12, 0));
      prevStart = this.makeIctDate(
        prevStartRef.getUTCFullYear(),
        prevStartRef.getUTCMonth() + 1,
        1,
        0,
        0,
        0,
        0,
      );
      prevEnd = this.makeIctDate(
        prevEndRef.getUTCFullYear(),
        prevEndRef.getUTCMonth() + 1,
        prevEndRef.getUTCDate(),
        23,
        59,
        59,
        999,
      );
    } else {
      const prevMonthStartRef = new Date(Date.UTC(year, month - 2, 1));
      const prevMonthEndRef = new Date(Date.UTC(year, month - 1, 0));
      prevStart = this.makeIctDate(
        prevMonthStartRef.getUTCFullYear(),
        prevMonthStartRef.getUTCMonth() + 1,
        1,
        0,
        0,
        0,
        0,
      );
      prevEnd = this.makeIctDate(
        prevMonthEndRef.getUTCFullYear(),
        prevMonthEndRef.getUTCMonth() + 1,
        prevMonthEndRef.getUTCDate(),
        23,
        59,
        59,
        999,
      );
    }

    const [prevBookings, prevGmvAgg] = await Promise.all([
      this.bookingModel.countDocuments({
        status: { $ne: BookingStatus.Cancelled },
        createdAt: { $gte: prevStart, $lte: prevEnd },
      }),
      this.paymentModel.aggregate<{ total: number }>([
        {
          $match: {
            status: { $in: [PaymentStatus.Success, 'SUCCESS', 'PAID'] },
            isCheckoutAnchor: { $ne: true },
            purpose: {
              $in: [
                PaymentPurpose.DepositPayment,
                PaymentPurpose.RemainingPayment,
                PaymentPurpose.FullPayment,
                PaymentPurpose.DepositRefund,
              ],
            },
            $or: [
              { paidAt: { $gte: prevStart, $lte: prevEnd } },
              { paidAt: null, createdAt: { $gte: prevStart, $lte: prevEnd } },
            ],
          },
        },
        {
          $group: {
            _id: null,
            total: {
              $sum: {
                $cond: [
                  { $eq: ['$purpose', PaymentPurpose.DepositRefund] },
                  { $multiply: ['$amount', -1] },
                  '$amount',
                ],
              },
            },
          },
        },
      ]),
    ]);

    const prevGmv = Math.max(0, prevGmvAgg[0]?.total ?? 0);
    const calcPct = (curr: number, prev: number) => {
      if (prev <= 0) return curr > 0 ? 100 : 0;
      return Number((((curr - prev) / prev) * 100).toFixed(1));
    };

    return {
      bookingGrowthPct: calcPct(currentBookings, prevBookings),
      gmvGrowthPct: calcPct(currentGmv, prevGmv),
    };
  }

  private async getServiceShare(period = 'day', selectedMonth?: string) {
    const range = resolveOverviewChartRange(period, selectedMonth);
    const rawCounts = await this.bookingModel.aggregate<{
      _id: string;
      count: number;
    }>([
      {
        $match: {
          status: { $ne: BookingStatus.Cancelled },
          createdAt: { $gte: range.start, $lt: range.end },
        },
      },
      { $group: { _id: '$bookingType', count: { $sum: 1 } } },
    ]);

    let rentalCount = 0;
    let photoCount = 0;
    let comboCount = 0;
    let otherCount = 0;

    for (const item of rawCounts) {
      const type = (item._id || '').toUpperCase();
      if (type.includes('AODAI') || type.includes('RENTAL')) {
        rentalCount += item.count;
      } else if (type.includes('PHOTO')) {
        photoCount += item.count;
      } else if (type.includes('COMBO')) {
        comboCount += item.count;
      } else {
        otherCount += item.count;
      }
    }

    const total = rentalCount + photoCount + comboCount + otherCount;
    const calcPct = (cnt: number) =>
      total > 0 ? Number(((cnt / total) * 100).toFixed(1)) : 0;

    return {
      total,
      items: [
        {
          id: 'rental',
          name: 'Thuê áo dài',
          count: rentalCount,
          percentage: calcPct(rentalCount),
          color: '#4A121A',
        },
        {
          id: 'photo',
          name: 'Chụp ảnh',
          count: photoCount,
          percentage: calcPct(photoCount),
          color: '#E06D75',
        },
        {
          id: 'combo',
          name: 'Combo trọn gói',
          count: comboCount,
          percentage: calcPct(comboCount),
          color: '#F4A6AC',
        },
        {
          id: 'other',
          name: 'Dịch vụ khác',
          count: otherCount,
          percentage: calcPct(otherCount),
          color: '#D1D5DB',
        },
      ],
    };
  }

  private sanitizeImageUrl(url?: string | null): string {
    return sanitizeRealAvatarUrl(url);
  }

  private async getTopPartners(): Promise<
    Array<{ rank: number; name: string; bookings: number; avatar: string }>
  > {
    const topAgg = await this.bookingModel.aggregate<{
      _id: Types.ObjectId;
      count: number;
    }>([
      {
        $match: {
          providerIds: { $exists: true, $ne: [] },
          status: { $ne: BookingStatus.Cancelled },
        },
      },
      { $unwind: '$providerIds' },
      { $match: { providerIds: { $ne: null } } },
      { $group: { _id: '$providerIds', count: { $sum: 1 } } },
      { $sort: { count: -1, _id: 1 } },
      { $limit: 10 },
    ]);

    const providerIds = topAgg.map((item) => item._id);
    let providers: any[] = [];
    if (providerIds.length > 0) {
      providers = await this.providerModel
        .find({ _id: { $in: providerIds } })
        .select('businessName media userId')
        .populate('userId', 'profile.avatarUrl')
        .lean();
    }

    const providerMap = new Map(providers.map((p) => [p._id.toString(), p]));
    const matchedTopAgg = topAgg.filter((item) =>
      providerMap.has(item._id.toString()),
    );
    const rankedTopAgg = (
      matchedTopAgg.length > 0 ? matchedTopAgg : topAgg
    ).slice(0, 5);

    if (rankedTopAgg.length > 0) {
      return rankedTopAgg.map((item, idx) => {
        const p = providerMap.get(item._id.toString());
        return {
          rank: idx + 1,
          name: p?.businessName || `Đối tác #${idx + 1}`,
          bookings: item.count,
          avatar: this.sanitizeImageUrl(
            p?.media?.logoUrl || p?.userId?.profile?.avatarUrl,
          ),
        };
      });
    }

    const fallbackProviders = await this.providerModel
      .find({ status: ProviderStatus.Active })
      .limit(5)
      .select('businessName media userId')
      .populate('userId', 'profile.avatarUrl')
      .lean();

    return fallbackProviders.map((p: any, idx) => ({
      rank: idx + 1,
      name: p.businessName || `Đối tác #${idx + 1}`,
      bookings: 0,
      avatar: this.sanitizeImageUrl(
        p?.media?.logoUrl || p?.userId?.profile?.avatarUrl,
      ),
    }));
  }

  /** Pending áo dài products plus pending photography packages (packages live in their own collection). */
  private async countPendingProductsAndPackages(): Promise<number> {
    const products = await this.productModel.countDocuments({
      moderationStatus: ProductModerationStatus.PendingReview,
    });
    let packages = 0;
    try {
      packages = await (this.productModel as any).db
        .model('PhotographyPackage')
        .countDocuments({ moderationStatus: ProductModerationStatus.PendingReview });
    } catch {
      // Package model not available (isolated tests): count products only.
    }
    return products + packages;
  }

  /**
   * Customer counts for the admin "Khách hàng" cards, over every customer:
   * - restricted: under an active restriction (banned/suspended accounts have their own card);
   * - newThisMonth: registered since the 1st of the current month;
   * - withOpenIssues: distinct customers with an open dispute or a refund still waiting.
   */
  private async getCustomerIssueStats(
    customerFilter: Record<string, unknown>,
  ): Promise<{ restricted: number; newThisMonth: number; withOpenIssues: number }> {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const [restricted, newThisMonth] = await Promise.all([
      this.userModel.countDocuments({
        ...customerFilter,
        isRestricted: true,
        accountStatus: { $nin: ['BANNED', 'SUSPENDED'] },
        $or: [{ restrictedUntil: null }, { restrictedUntil: { $gt: now } }],
      } as any),
      this.userModel.countDocuments({
        ...customerFilter,
        createdAt: { $gte: monthStart },
      } as any),
    ]);

    let withOpenIssues = 0;
    try {
      const [disputedBookingIds, refundBookingIds] = await Promise.all([
        this.disputeModel.distinct('bookingId', {
          status: { $in: [DisputeStatus.Open, DisputeStatus.UnderReview] },
        } as any),
        this.paymentModel.distinct('bookingId', {
          purpose: PaymentPurpose.DepositRefund,
          status: { $in: [PaymentStatus.Pending, PaymentStatus.Processing] },
        } as any),
      ]);
      const bookingIds = [...disputedBookingIds, ...refundBookingIds].filter(Boolean);
      if (bookingIds.length > 0) {
        const customerIds = await this.bookingModel.distinct('customerId', {
          _id: { $in: bookingIds },
        } as any);
        withOpenIssues = customerIds.filter(Boolean).length;
      }
    } catch {
      // distinct not available (isolated tests): leave 0.
    }
    return {
      restricted: Number(restricted) || 0,
      newThisMonth: Number(newThisMonth) || 0,
      withOpenIssues,
    };
  }

  /** Active providers (each counted once) and partner sign-ups this month vs last month. */
  private async getActivePartnerStats(): Promise<{ active: number; growth: number }> {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const [active, thisMonth, lastMonth] = await Promise.all([
      this.providerModel.countDocuments({ status: ProviderStatus.Active } as any),
      this.providerModel.countDocuments({ createdAt: { $gte: monthStart } } as any),
      this.providerModel.countDocuments({
        createdAt: { $gte: prevMonthStart, $lt: monthStart },
      } as any),
    ]);
    const growth =
      lastMonth > 0
        ? Math.round(((thisMonth - lastMonth) / lastMonth) * 1000) / 10
        : thisMonth > 0
          ? 100
          : 0;
    return { active: Number(active) || 0, growth };
  }

  private async getPendingTasks() {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [
      pendingBookings24h,
      pendingVerifications,
      pendingProducts,
      pendingCombos,
      pendingRefunds,
      openDisputes,
    ] = await Promise.all([
      this.bookingModel.countDocuments({
        status: { $in: [BookingStatus.PendingPayment, BookingStatus.Draft] },
        createdAt: { $lte: twentyFourHoursAgo },
      }),
      this.providerVerificationModel.countDocuments({
        status: {
          $in: [VerificationStatus.Submitted, VerificationStatus.UnderReview],
        },
      }),
      // Áo dài + photography packages waiting for review: the moderation page counts both.
      this.countPendingProductsAndPackages(),
      this.comboPromotionModel.countDocuments({
        status: ComboPromotionStatus.PendingReview,
      }),
      this.paymentModel.countDocuments({
        purpose: PaymentPurpose.DepositRefund,
        status: { $in: [PaymentStatus.Pending, PaymentStatus.Processing] },
      }),
      this.disputeModel.countDocuments({
        status: { $in: [DisputeStatus.Open, DisputeStatus.UnderReview] },
      }),
    ]);

    return {
      counts: {
        pendingBookings24h,
        pendingVerifications,
        pendingProducts,
        pendingCombos,
        pendingRefunds,
        openDisputes,
      },
      tasks: [
        {
          id: 'task-1',
          title: 'Booking chờ xác nhận > 24h',
          count: pendingBookings24h,
          tab: 'bookings',
          variant: 'red' as const,
        },
        {
          id: 'task-2',
          title: 'Hồ sơ đối tác chờ duyệt',
          count: pendingVerifications,
          tab: 'verifications',
          variant: 'red' as const,
        },
        {
          id: 'task-3',
          title: 'Sản phẩm chờ duyệt',
          count: pendingProducts,
          tab: 'product-moderation',
          variant: 'red' as const,
        },
        {
          id: 'task-4',
          title: 'Combo chờ duyệt',
          count: pendingCombos,
          tab: 'combo-moderation',
          variant: 'amber' as const,
        },
        {
          id: 'task-5',
          title: 'Yêu cầu hoàn tiền mới',
          count: pendingRefunds,
          tab: 'refunds',
          variant: 'red' as const,
        },
        {
          id: 'task-6',
          title: 'Tranh chấp cần xử lý',
          count: openDisputes,
          tab: 'disputes',
          variant: 'red' as const,
        },
      ],
      alerts: {
        warnings: [
          {
            id: 'w-1',
            title: 'Booking chờ xác nhận > 24h',
            count: pendingBookings24h,
            severity: 'warning' as const,
          },
          {
            id: 'w-2',
            title: 'Hoàn tiền cần xử lý',
            count: pendingRefunds,
            severity: 'warning' as const,
          },
          {
            id: 'w-3',
            title: 'Sản phẩm đang chờ duyệt',
            count: pendingProducts,
            severity: 'warning' as const,
          },
        ].filter((w) => w.count > 0),
        critical: [
          {
            id: 'c-1',
            title: 'Tranh chấp cần xử lý',
            count: openDisputes,
            severity: 'critical' as const,
          },
        ].filter((c) => c.count > 0),
      },
    };
  }

  private async getRecentActivities(): Promise<
    Array<{
      id: string;
      type: 'booking' | 'product' | 'refund' | 'verification' | 'dispute';
      actor: string;
      action: string;
      timeAgo: string;
    }>
  > {
    const formatTimeAgo = (date: Date) => {
      const diffMs = Date.now() - new Date(date).getTime();
      const diffMin = Math.floor(diffMs / 60000);
      if (diffMin < 1) return 'Vừa xong';
      if (diffMin < 60) return `${diffMin} phút trước`;
      const diffHours = Math.floor(diffMin / 60);
      if (diffHours < 24) return `${diffHours} giờ trước`;
      const diffDays = Math.floor(diffHours / 24);
      return `${diffDays} ngày trước`;
    };

    const maskCustomerName = (fullName?: string) => {
      if (!fullName || typeof fullName !== 'string') return 'Khách hàng';
      const parts = fullName.trim().split(/\s+/);
      if (parts.length === 1) return `${parts[0].slice(0, 2)}***`;
      return `${parts[0]} ${parts[parts.length - 1].slice(0, 1)}***`;
    };

    const [recentBookings, recentVerifications, recentDisputes] =
      await Promise.all([
        this.bookingModel
          .find()
          .sort({ createdAt: -1 })
          .limit(3)
          .select('bookingType customerId createdAt code')
          .populate({ path: 'customerId', select: 'profile.fullName' })
          .lean(),
        this.providerVerificationModel
          .find()
          .sort({ updatedAt: -1 })
          .limit(1)
          .select('providerId status updatedAt')
          .populate({ path: 'providerId', select: 'businessName' })
          .lean(),
        this.disputeModel
          .find()
          .sort({ createdAt: -1 })
          .limit(1)
          .select('disputeCode status createdAt')
          .lean(),
      ]);

    const feed: Array<{
      id: string;
      type: 'booking' | 'product' | 'refund' | 'verification' | 'dispute';
      actor: string;
      action: string;
      timeAgo: string;
      timestamp: number;
    }> = [];

    for (const b of recentBookings) {
      const customer = (b as any).customerId;
      const actorName = maskCustomerName(customer?.profile?.fullName);
      let action = 'đã đặt lịch thuê trang phục';
      const bType = String(b.bookingType || '').toUpperCase();
      if (bType.includes('PHOTO')) action = 'đã đặt lịch chụp ảnh';
      else if (bType.includes('COMBO')) action = 'đã đặt combo trọn gói';

      feed.push({
        id: `act-b-${b._id.toString()}`,
        type: 'booking',
        actor: actorName,
        action,
        timeAgo: formatTimeAgo((b as any).createdAt),
        timestamp: new Date((b as any).createdAt).getTime(),
      });
    }

    for (const v of recentVerifications) {
      const provider = (v as any).providerId;
      const partnerName = provider?.businessName || 'Đối tác';
      feed.push({
        id: `act-v-${v._id.toString()}`,
        type: 'verification',
        actor: `Đối tác ${partnerName}`,
        action:
          v.status === 'APPROVED'
            ? 'đã được phê duyệt thành công!'
            : 'vừa nộp hồ sơ xác minh',
        timeAgo: formatTimeAgo((v as any).updatedAt),
        timestamp: new Date((v as any).updatedAt).getTime(),
      });
    }

    for (const d of recentDisputes) {
      feed.push({
        id: `act-d-${d._id.toString()}`,
        type: 'dispute',
        actor: `Tranh chấp #${(d as any).disputeCode || d._id.toString().slice(-4)}`,
        action:
          d.status === 'OPEN'
            ? 'vừa được tạo và chờ xử lý'
            : 'vừa có cập nhật mới',
        timeAgo: formatTimeAgo((d as any).createdAt),
        timestamp: new Date((d as any).createdAt).getTime(),
      });
    }

    feed.sort((a, b) => b.timestamp - a.timestamp);

    return feed.slice(0, 5).map(({ id, type, actor, action, timeAgo }) => ({
      id,
      type,
      actor,
      action,
      timeAgo,
    }));
  }

  async getAllCustomers(page = 1, limit = 10, search?: string) {
    const filter: any = {
      $and: [
        { roles: 'CUSTOMER' },
        { roles: { $nin: ['ADMIN', 'admin', 'PROVIDER'] } },
      ],
    };
    if (search && search.trim()) {
      const pattern = buildVietnameseRegexPattern(search.trim());
      const regex = new RegExp(pattern, 'i');
      filter.$and.push({
        $or: [
          { 'profile.fullName': regex },
          { 'auth.email': regex },
          { 'auth.phone': regex },
        ],
      });
    }
    const [total, customers] = await Promise.all([
      this.userModel.countDocuments(filter),
      this.userModel
        .find(filter)
        .select(
          'profile auth.email auth.phone auth.emailVerified auth.phoneVerified auth.authProviders addresses security.lastLoginAt accountStatus isRestricted restrictedReason restrictedAt createdAt',
        )
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    const customerIds = customers.map((customer) => customer._id);
    const [bookingCounts, customerBookingsForSpent] =
      customerIds.length > 0
        ? await Promise.all([
            this.bookingModel.aggregate<{
              _id: Types.ObjectId;
              count: number;
              cancelledCount: number;
              completedCount: number;
            }>([
              { $match: { customerId: { $in: customerIds } } },
              {
                $group: {
                  _id: '$customerId',
                  count: { $sum: 1 },
                  cancelledCount: {
                    $sum: {
                      $cond: [{ $eq: ['$status', 'CANCELLED'] }, 1, 0],
                    },
                  },
                  completedCount: {
                    $sum: {
                      $cond: [{ $eq: ['$status', 'COMPLETED'] }, 1, 0],
                    },
                  },
                },
              },
            ]),
            this.bookingModel
              .find({ customerId: { $in: customerIds } })
              .select('_id customerId')
              .lean(),
          ])
        : [[], []];
    const bookingStatsByCustomer = new Map(
      bookingCounts.map((entry) => [
        entry._id.toString(),
        {
          total: entry.count,
          cancelled: entry.cancelledCount,
          completed: entry.completedCount,
        },
      ]),
    );

    const bookingToCustomer = new Map<string, string>();
    const allCustomerBookingIds: Types.ObjectId[] = [];
    for (const b of customerBookingsForSpent) {
      bookingToCustomer.set(b._id.toString(), b.customerId.toString());
      allCustomerBookingIds.push(b._id);
    }

    const paymentAggByBooking =
      allCustomerBookingIds.length > 0
        ? await this.paymentModel.aggregate<{
            _id: Types.ObjectId;
            paid: number;
            refunded: number;
          }>([
            {
              $match: {
                bookingId: { $in: allCustomerBookingIds },
                status: { $in: [PaymentStatus.Success, 'PAID'] },
              },
            },
            {
              $group: {
                _id: '$bookingId',
                paid: {
                  $sum: {
                    $cond: [
                      { $ne: ['$purpose', PaymentPurpose.DepositRefund] },
                      '$amount',
                      0,
                    ],
                  },
                },
                refunded: {
                  $sum: {
                    $cond: [
                      { $eq: ['$purpose', PaymentPurpose.DepositRefund] },
                      '$amount',
                      0,
                    ],
                  },
                },
              },
            },
          ])
        : [];

    const spentByCustomer = new Map<string, number>();
    for (const row of paymentAggByBooking) {
      const cid = bookingToCustomer.get(row._id.toString());
      if (!cid) continue;
      const prev = spentByCustomer.get(cid) ?? 0;
      spentByCustomer.set(cid, prev + (row.paid || 0) - (row.refunded || 0));
    }

    const customerDisputes =
      customerIds.length > 0
        ? await this.disputeModel
            .find({
              $or: [
                { customerId: { $in: customerIds } },
                ...(allCustomerBookingIds.length > 0
                  ? [{ bookingId: { $in: allCustomerBookingIds } }]
                  : []),
              ],
            })
            .select('customerId bookingId')
            .lean()
        : [];

    const disputeCountByCustomer = new Map<string, number>();
    for (const d of customerDisputes) {
      const disputeDoc = d as {
        customerId?: Types.ObjectId;
        bookingId?: Types.ObjectId;
      };
      const cid =
        disputeDoc.customerId?.toString() ||
        (disputeDoc.bookingId
          ? bookingToCustomer.get(disputeDoc.bookingId.toString())
          : undefined);
      if (!cid) continue;
      disputeCountByCustomer.set(cid, (disputeCountByCustomer.get(cid) ?? 0) + 1);
    }

    const items = customers.map((customer: any) => {
      const avatarUrl = this.sanitizeImageUrl(customer.profile?.avatarUrl);
      const cid = customer._id.toString();
      const totalBookings = bookingStatsByCustomer.get(cid)?.total ?? 0;
      const cancelledBookings =
        bookingStatsByCustomer.get(cid)?.cancelled ?? 0;
      const completedBookings =
        bookingStatsByCustomer.get(cid)?.completed ?? 0;
      const disputes = disputeCountByCustomer.get(cid) ?? 0;
      const status = customer.accountStatus || 'ACTIVE';
      const isRestricted = Boolean(customer.isRestricted);

      return {
        id: cid,
        fullName: customer.profile?.fullName || 'Khách hàng',
        email: customer.auth?.email || '',
        phone: customer.auth?.phone || '',
        avatar: avatarUrl,
        emailVerified: Boolean(customer.auth?.emailVerified),
        phoneVerified: Boolean(customer.auth?.phoneVerified),
        authProviders: Array.isArray(customer.auth?.authProviders)
          ? customer.auth.authProviders.map((p: any) => p?.provider).filter(Boolean)
          : [],
        registrationSource: this.formatRegistrationSource(
          customer.auth?.authProviders,
        ),
        address: this.formatDefaultUserAddress(customer.addresses),
        lastLoginAt: customer.security?.lastLoginAt
          ? new Date(customer.security.lastLoginAt).toISOString()
          : null,
        createdAt: customer.createdAt
          ? new Date(customer.createdAt).toISOString()
          : null,
        status,
        isRestricted,
        restrictedReason: customer.restrictedReason || null,
        restrictedAt: customer.restrictedAt || null,
        date: customer.createdAt
          ? new Date(customer.createdAt).toLocaleDateString('vi-VN')
          : '2026-01-01',
        bookings: totalBookings,
        cancelledBookings,
        completedBookings,
        disputes,
        riskLevel: this.computeCustomerRiskLevel({
          status,
          isRestricted,
          totalBookings,
          cancelledBookings,
          disputes,
        }),
        spent: Math.max(0, spentByCustomer.get(cid) ?? 0),
      };
    });

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getCustomerDetail(id: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('ID khách hàng không hợp lệ');
    }
    const custObjId = new Types.ObjectId(id);

    const [user, bookings, allBookingIds] = await Promise.all([
      this.userModel
        .findById(custObjId)
        .select(
          'profile auth.email auth.phone auth.emailVerified auth.phoneVerified auth.authProviders addresses security.lastLoginAt accountStatus isRestricted restrictedReason restrictedAt createdAt updatedAt',
        )
        .lean(),
      this.bookingModel
        .find({ customerId: custObjId })
        .select(
          'bookingCode bookingType status pricingSummary rentalPeriod createdAt updatedAt items cancellation rentalDepositRefund',
        )
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      this.bookingModel.find({ customerId: custObjId }).distinct('_id'),
    ]);

    if (!user) {
      throw new NotFoundException('Không tìm thấy thông tin khách hàng');
    }

    const bookingIds = bookings.map((b) => b._id);

    const [refunds, disputes, paymentTotals, completedBookings, cancelledBookings] =
      await Promise.all([
      bookingIds.length > 0
        ? this.paymentModel
            .find({
              bookingId: { $in: bookingIds },
              purpose: PaymentPurpose.DepositRefund,
            })
            .select('paymentCode amount status createdAt description bookingId')
            .sort({ createdAt: -1 })
            .limit(20)
            .lean()
        : [],
      this.disputeModel
        .find({
          $or: [
            { customerId: custObjId },
            ...(bookingIds.length > 0
              ? [{ bookingId: { $in: bookingIds } }]
              : []),
          ],
        })
        .select(
          'disputeCode status reason adminDecision compensationAmount createdAt updatedAt',
        )
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      allBookingIds.length > 0
        ? this.paymentModel.aggregate<{
            paid: number;
            refunded: number;
          }>([
            {
              $match: {
                bookingId: { $in: allBookingIds },
                status: { $in: [PaymentStatus.Success, 'PAID'] },
              },
            },
            {
              $group: {
                _id: null,
                paid: {
                  $sum: {
                    $cond: [
                      { $ne: ['$purpose', PaymentPurpose.DepositRefund] },
                      '$amount',
                      0,
                    ],
                  },
                },
                refunded: {
                  $sum: {
                    $cond: [
                      { $eq: ['$purpose', PaymentPurpose.DepositRefund] },
                      '$amount',
                      0,
                    ],
                  },
                },
              },
            },
          ])
        : [],
      this.bookingModel.countDocuments({
        customerId: custObjId,
        status: BookingStatus.Completed,
      }),
      this.bookingModel.countDocuments({
        customerId: custObjId,
        status: BookingStatus.Cancelled,
      }),
    ]);

    const totalSpent = Math.max(
      0,
      (paymentTotals[0]?.paid || 0) - (paymentTotals[0]?.refunded || 0),
    );

    return {
      user: {
        id: user._id.toString(),
        fullName: user.profile?.fullName || 'Khách hàng',
        email: user.auth?.email || '',
        phone: user.auth?.phone || '',
        avatar: this.sanitizeImageUrl(user.profile?.avatarUrl),
        emailVerified: Boolean(user.auth?.emailVerified),
        phoneVerified: Boolean(user.auth?.phoneVerified),
        authProviders: Array.isArray(user.auth?.authProviders)
          ? user.auth.authProviders.map((p: any) => p?.provider).filter(Boolean)
          : [],
        registrationSource: this.formatRegistrationSource(
          user.auth?.authProviders,
        ),
        address: this.formatDefaultUserAddress((user as any).addresses),
        lastLoginAt: (user as any).security?.lastLoginAt
          ? new Date((user as any).security.lastLoginAt).toISOString()
          : null,
        isRestricted: Boolean((user as any).isRestricted),
        restrictedReason: (user as any).restrictedReason || null,
        restrictedAt: (user as any).restrictedAt || null,
        status: user.accountStatus || 'ACTIVE',
        createdAt: (user as any).createdAt,
        updatedAt: (user as any).updatedAt,
      },
      stats: {
        totalBookings: allBookingIds.length,
        completedBookings,
        cancelledBookings,
        totalRefunds: refunds.length,
        totalDisputes: disputes.length,
        riskLevel: this.computeCustomerRiskLevel({
          status: user.accountStatus,
          isRestricted: Boolean((user as any).isRestricted),
          totalBookings: allBookingIds.length,
          cancelledBookings,
          disputes: disputes.length,
        }),
        totalSpent,
      },
      bookings: bookings.map((b: any) => ({
        id: b._id.toString(),
        bookingCode:
          b.bookingCode || `#BK-${b._id.toString().slice(-6).toUpperCase()}`,
        bookingType: b.bookingType,
        status: b.status,
        totalAmount: b.pricingSummary?.grandTotal || 0,
        depositAmount: b.pricingSummary?.depositTotal || 0,
        createdAt: b.createdAt,
        rentalPeriod: b.rentalPeriod,
        itemsCount: b.items?.length || 0,
      })),
      refunds: refunds.map((r: any) => ({
        id: r._id.toString(),
        refundCode:
          r.paymentCode || `#RF-${r._id.toString().slice(-6).toUpperCase()}`,
        amount: r.amount || 0,
        status: r.status,
        createdAt: r.createdAt,
        description: r.description,
      })),
      disputes: disputes.map((d: any) => ({
        id: d._id.toString(),
        disputeCode:
          d.disputeCode || `#DP-${d._id.toString().slice(-6).toUpperCase()}`,
        status: d.status,
        reason: d.reason,
        compensationAmount: d.compensationAmount || 0,
        createdAt: d.createdAt,
      })),
    };
  }

  async getAllProviders(
    page = 1,
    limit = 10,
    search?: string,
    sortBy?: string,
  ) {
    const filter: any = {};
    if (search && search.trim()) {
      const pattern = buildVietnameseRegexPattern(search.trim());
      const regex = new RegExp(pattern, 'i');
      filter.$or = [
        { businessName: regex },
        { 'contact.email': regex },
        { 'contact.phone': regex },
        { 'address.city': regex },
        { 'address.district': regex },
      ];
    }

    const computedSortKeys = new Set([
      'bookings_desc',
      'bookings_asc',
      'revenue_desc',
      'revenue_asc',
      'rating_desc',
      'rating_asc',
      'products_desc',
      'products_asc',
    ]);
    const useComputedSort = Boolean(sortBy && computedSortKeys.has(sortBy));
    const createdAtSortOrder = sortBy === 'oldest' ? 1 : -1;

    const providerQuery = this.providerModel
      .find(filter)
      .select(
        'userId businessName contact capabilities status rating wallet createdAt media address paymentAccounts taxCode',
      )
      .populate(
        'userId',
        'profile.fullName profile.avatarUrl auth.email auth.phone',
      )
      .sort({ createdAt: createdAtSortOrder });

    if (!useComputedSort) {
      providerQuery.skip((page - 1) * limit).limit(limit);
    }

    const [total, providers] = await Promise.all([
      this.providerModel.countDocuments(filter),
      providerQuery.lean(),
    ]);

    const providerIds = providers.map((provider: any) => provider._id);
    const legacyUserIds = providers
      .map((provider: any) => provider.userId?._id)
      .filter((id: Types.ObjectId | undefined): id is Types.ObjectId =>
        Boolean(id),
      );

    const [productList, bookingStats, verificationsList, reviewsList] =
      providerIds.length > 0
        ? await Promise.all([
            this.productModel
              .find({
                providerId: { $in: [...providerIds, ...legacyUserIds] },
              })
              .select('providerId name basePrice images status')
              .lean(),
            this.bookingModel.aggregate<{
              _id: Types.ObjectId;
              totalRevenue: number;
              completedCount: number;
              totalCount: number;
            }>([
              { $match: { providerIds: { $in: providerIds } } },
              { $unwind: '$providerIds' },
              { $match: { providerIds: { $in: providerIds } } },
              {
                $group: {
                  _id: '$providerIds',
                  totalRevenue: {
                    $sum: {
                      $cond: [
                        { $eq: ['$status', BookingStatus.Completed] },
                        '$pricingSummary.grandTotal',
                        0,
                      ],
                    },
                  },
                  completedCount: {
                    $sum: {
                      $cond: [
                        { $eq: ['$status', BookingStatus.Completed] },
                        1,
                        0,
                      ],
                    },
                  },
                  totalCount: { $sum: 1 },
                },
              },
            ]),
            this.providerVerificationModel
              .find({
                $or: [
                  { providerId: { $in: providerIds } },
                  { userId: { $in: legacyUserIds } },
                ],
              })
              .select('providerId userId status verificationType')
              .lean(),
            this.reviewModel
              .find({
                providerId: { $in: providerIds },
              })
              .populate('customerId', 'profile.fullName profile.avatarUrl')
              .sort({ createdAt: -1 })
              .select('providerId customerId rating comment createdAt')
              .lean(),
          ])
        : [[], [], [], []];

    const productsByProvider = new Map<string, any[]>();
    for (const p of productList) {
      const key = p.providerId?.toString();
      if (key) {
        const existing = productsByProvider.get(key) || [];
        existing.push(p);
        productsByProvider.set(key, existing);
      }
    }

    const bookingStatsMap = new Map<
      string,
      { totalRevenue: number; completedCount: number; totalCount: number }
    >();
    for (const b of bookingStats) {
      bookingStatsMap.set(b._id.toString(), b);
    }

    const verificationMap = new Map<string, any>();
    for (const v of verificationsList) {
      if (v.providerId) verificationMap.set(v.providerId.toString(), v);
      if (v.userId) verificationMap.set(v.userId.toString(), v);
    }

    const reviewsByProvider = new Map<string, any[]>();
    for (const r of reviewsList) {
      const key = r.providerId?.toString();
      if (key) {
        const existing = reviewsByProvider.get(key) || [];
        existing.push(r);
        reviewsByProvider.set(key, existing);
      }
    }

    const allItems = providers.map((provider: any) => {
      const user = provider.userId;
      const providerKey = provider._id.toString();
      const userKey = user?._id?.toString();
      const storedEarnings =
        provider.wallet?.totalEarned || provider.wallet?.availableBalance || 0;
      const avatarUrl = this.sanitizeImageUrl(
        provider.media?.logoUrl || user?.profile?.avatarUrl,
      );
      const coverUrl = this.sanitizeImageUrl(provider.media?.coverUrl);

      const bStat = bookingStatsMap.get(providerKey) || {
        totalRevenue: 0,
        completedCount: 0,
        totalCount: 0,
      };
      const prodList = [
        ...(productsByProvider.get(providerKey) || []),
        ...(userKey ? productsByProvider.get(userKey) || [] : []),
      ];
      const revList = reviewsByProvider.get(providerKey) || [];
      const verif =
        verificationMap.get(providerKey) ||
        (userKey ? verificationMap.get(userKey) : null);

      const isVerified =
        verif?.status === VerificationStatus.Approved ||
        verif?.status === 'APPROVED' ||
        provider.status === 'ACTIVE';

      const fullAddress = provider.address
        ? [
            provider.address.addressLine,
            provider.address.ward,
            provider.address.district,
            provider.address.city,
          ]
            .filter(Boolean)
            .join(', ')
        : 'Chưa cập nhật';

      const defaultPayment =
        provider.paymentAccounts?.find((acc: any) => acc.isDefault) ||
        provider.paymentAccounts?.[0];
      const realTaxCode =
        provider.taxCode ||
        verif?.businessLicense?.licenseNumber ||
        verif?.identityCard?.cardNumber ||
        '';

      const hasExplicitZeroReviews =
        provider.rating?.totalReviews === 0 && revList.length === 0;
      const rating = hasExplicitZeroReviews
        ? 0
        : provider.rating?.averageRating
          ? Number(provider.rating.averageRating.toFixed(1))
          : 0;
      const totalReviews =
        typeof provider.rating?.totalReviews === 'number'
          ? Math.max(provider.rating.totalReviews, revList.length)
          : revList.length;

      return {
        id: providerKey,
        businessName: provider.businessName,
        ownerName: user?.profile?.fullName || 'Chưa cập nhật',
        avatar: avatarUrl,
        coverUrl,
        email: provider.contact?.email || user?.auth?.email || '',
        phone: provider.contact?.phone || user?.auth?.phone || '',
        website: provider.contact?.website || '',
        address: fullAddress,
        capability: provider.capabilities || [],
        status: provider.status || 'ACTIVE',
        taxCode: realTaxCode,
        bankAccount: defaultPayment?.accountNumberMasked || 'Chưa liên kết',
        bankName: defaultPayment?.bankName || 'Chưa liên kết',
        createdAt: provider.createdAt
          ? new Date(provider.createdAt).toLocaleDateString('vi-VN')
          : '',
        createdAtIso: provider.createdAt
          ? new Date(provider.createdAt).toISOString()
          : null,
        totalProducts: prodList.length,
        completedBookings: bStat.completedCount,
        totalBookings: bStat.totalCount,
        completionRate:
          bStat.totalCount > 0
            ? Math.round((bStat.completedCount / bStat.totalCount) * 100)
            : 100,
        rating,
        totalReviews,
        totalEarnings: storedEarnings || bStat.totalRevenue || 0,
        isVerified,
        hasIdCard: Boolean(verif?.identityCard?.cardNumber || isVerified),
        hasBusinessLicense: Boolean(
          verif?.businessLicense?.licenseNumber || isVerified,
        ),
        hasStudioProof: Boolean(
          verif?.shopPhotos?.length ||
          verif?.portfolioProof?.length ||
          isVerified,
        ),
        products: prodList.map((p: any) => ({
          id: p._id.toString(),
          name: p.name,
          price: p.basePrice,
          image: this.sanitizeImageUrl(p.images?.[0]),
          status: p.status || 'ACTIVE',
        })),
        reviews: revList.map((r: any) => ({
          id: r._id.toString(),
          customerName: r.customerId?.profile?.fullName || 'Khách hàng',
          avatar: this.sanitizeImageUrl(r.customerId?.profile?.avatarUrl),
          rating: r.rating,
          comment: r.comment,
          date: r.createdAt
            ? new Date(r.createdAt).toLocaleDateString('vi-VN')
            : '',
        })),
      };
    });

    if (useComputedSort && sortBy) {
      const getTime = (iso: string | null) => (iso ? new Date(iso).getTime() : 0);
      allItems.sort((a, b) => {
        switch (sortBy) {
          case 'bookings_desc':
            return (
              b.completedBookings - a.completedBookings ||
              b.totalBookings - a.totalBookings ||
              b.totalProducts - a.totalProducts ||
              getTime(b.createdAtIso) - getTime(a.createdAtIso)
            );
          case 'bookings_asc':
            return (
              a.completedBookings - b.completedBookings ||
              a.totalBookings - b.totalBookings ||
              getTime(b.createdAtIso) - getTime(a.createdAtIso)
            );
          case 'revenue_desc':
            return (
              b.totalEarnings - a.totalEarnings ||
              b.completedBookings - a.completedBookings ||
              getTime(b.createdAtIso) - getTime(a.createdAtIso)
            );
          case 'revenue_asc':
            return (
              a.totalEarnings - b.totalEarnings ||
              a.completedBookings - b.completedBookings
            );
          case 'rating_desc': {
            const aRated = a.rating > 0 ? 1 : 0;
            const bRated = b.rating > 0 ? 1 : 0;
            return (
              bRated - aRated ||
              b.rating - a.rating ||
              b.totalReviews - a.totalReviews ||
              b.completedBookings - a.completedBookings
            );
          }
          case 'rating_asc': {
            const aRated = a.rating > 0 ? 1 : 0;
            const bRated = b.rating > 0 ? 1 : 0;
            return (
              bRated - aRated ||
              a.rating - b.rating ||
              a.totalReviews - b.totalReviews
            );
          }
          case 'products_desc':
            return (
              b.totalProducts - a.totalProducts ||
              b.completedBookings - a.completedBookings ||
              getTime(b.createdAtIso) - getTime(a.createdAtIso)
            );
          case 'products_asc':
            return (
              a.totalProducts - b.totalProducts ||
              getTime(b.createdAtIso) - getTime(a.createdAtIso)
            );
          default:
            return getTime(b.createdAtIso) - getTime(a.createdAtIso);
        }
      });
    }

    const items = useComputedSort
      ? allItems.slice((page - 1) * limit, page * limit)
      : allItems;

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getAllBookings(
    page = 1,
    limit = 10,
    search?: string,
    statusFilter?: string,
    bookingTypeFilter?: string,
    cityFilter?: string,
    startDate?: string,
    endDate?: string,
    returnSort?: string,
  ) {
    // 1. Calculate overall real metrics across all bookings in MongoDB
    const [allBookingsSummary, allDisputes] = await Promise.all([
      this.bookingModel.find({}, 'status createdAt').lean(),
      this.disputeModel
        .find({}, 'bookingId reason status adminDecision createdAt')
        .lean(),
    ]);

    const pendingStatuses = ['DRAFT', 'PENDING_PAYMENT', 'DEPOSIT_PAID'];
    const activeStatuses = [
      'CONFIRMED',
      'PICKUP_PENDING',
      'PICKED_UP',
      'IN_PROGRESS',
      'AWAITING_REVIEW',
      'COMBO_PHOTOS_APPROVED',
      'RETURN_PENDING',
      'RETURNED',
    ];
    const completedStatuses = ['COMPLETED'];
    const cancelledStatuses = ['CANCELLED'];
    const disputedStatuses = ['DISPUTED', 'PARTIALLY_REFUNDED', 'REFUNDED'];

    const totalAll = allBookingsSummary.length;
    const pendingCount = allBookingsSummary.filter((b: any) =>
      pendingStatuses.includes(b.status),
    ).length;
    const upcomingCount = allBookingsSummary.filter((b: any) =>
      activeStatuses.includes(b.status),
    ).length;
    const completedCount = allBookingsSummary.filter((b: any) =>
      completedStatuses.includes(b.status),
    ).length;
    const cancelledCount = allBookingsSummary.filter((b: any) =>
      cancelledStatuses.includes(b.status),
    ).length;

    const disputeBookingIdSet = new Set(
      allDisputes.map((d: any) => d.bookingId?.toString()).filter(Boolean),
    );
    const disputedCount = allBookingsSummary.filter(
      (b: any) =>
        disputedStatuses.includes(b.status) ||
        disputeBookingIdSet.has(b._id.toString()),
    ).length;

    const totalSafe = totalAll || 1;
    const pendingPct = ((pendingCount / totalSafe) * 100).toFixed(0);
    const upcomingPct = ((upcomingCount / totalSafe) * 100).toFixed(0);
    const completedPct = ((completedCount / totalSafe) * 100).toFixed(0);
    const cancelledPct = ((cancelledCount / totalSafe) * 100).toFixed(0);
    const disputedPct = ((disputedCount / totalSafe) * 100).toFixed(0);

    const metrics = {
      total: totalAll,
      pendingConfirmation: pendingCount,
      upcoming: upcomingCount,
      completed: completedCount,
      cancelled: cancelledCount,
      disputedOrRefund: disputedCount,
      trends: {
        total: `${totalAll} đơn toàn hệ thống`,
        pendingConfirmation: `${pendingPct}% trên tổng số`,
        upcoming: `${upcomingPct}% trên tổng số`,
        completed: `${completedPct}% trên tổng số`,
        cancelled: `${cancelledPct}% trên tổng số`,
        disputedOrRefund: `${disputedPct}% trên tổng số`,
      },
    };

    // 2. Build filtered query
    const filter: any = {};

    if (statusFilter && statusFilter !== 'ALL' && statusFilter !== 'Tất cả') {
      if (
        statusFilter === 'PENDING' ||
        statusFilter === 'Chờ xác nhận' ||
        statusFilter === 'Chờ xử lý'
      ) {
        filter.status = { $in: pendingStatuses };
      } else if (
        statusFilter === 'ACTIVE' ||
        statusFilter === 'UPCOMING' ||
        statusFilter === 'Sắp diễn ra' ||
        statusFilter === 'Đang thực hiện'
      ) {
        filter.status = { $in: activeStatuses };
      } else if (
        statusFilter === 'COMPLETED' ||
        statusFilter === 'Đã hoàn thành' ||
        statusFilter === 'Hoàn tất'
      ) {
        filter.status = { $in: completedStatuses };
      } else if (statusFilter === 'CANCELLED' || statusFilter === 'Đã hủy') {
        filter.status = { $in: cancelledStatuses };
      } else if (
        statusFilter === 'DISPUTED' ||
        statusFilter === 'Có tranh chấp' ||
        statusFilter === 'Tranh chấp / Hoàn tiền'
      ) {
        const disputeIds = Array.from(disputeBookingIdSet).map(
          (id) => new Types.ObjectId(id),
        );
        filter.$or = [
          { status: { $in: disputedStatuses } },
          { _id: { $in: disputeIds } },
        ];
      } else {
        filter.status = statusFilter;
      }
    }

    if (
      bookingTypeFilter &&
      bookingTypeFilter !== 'ALL' &&
      bookingTypeFilter !== 'Tất cả'
    ) {
      if (
        bookingTypeFilter === 'Thuê áo dài' ||
        bookingTypeFilter === 'AODAI_RENTAL'
      ) {
        filter.bookingType = 'AODAI_RENTAL';
      } else if (
        bookingTypeFilter === 'Chụp ảnh' ||
        bookingTypeFilter === 'PHOTOGRAPHY'
      ) {
        filter.bookingType = 'PHOTOGRAPHY';
      } else if (
        bookingTypeFilter === 'Combo' ||
        bookingTypeFilter === 'COMBO'
      ) {
        filter.bookingType = 'COMBO';
      } else {
        filter.bookingType = bookingTypeFilter;
      }
    }

    if (cityFilter && cityFilter !== 'ALL' && cityFilter !== 'Tất cả') {
      const normalizedCity = cityFilter
        .trim()
        .replace(/^(?:TP\.?|Thành phố)\s*/i, '');
      const cityPattern = buildVietnameseRegexPattern(normalizedCity);
      const providersInCity = await this.providerModel
        .find({ 'address.city': new RegExp(cityPattern, 'i') }, '_id')
        .lean();
      filter.providerIds = {
        $in: providersInCity.map((provider: any) => provider._id),
      };
    }

    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) {
        filter.createdAt.$gte = new Date(startDate);
      }
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = end;
      }
    }

    // Customer / Provider search if specified
    if (search && search.trim()) {
      const pattern = buildVietnameseRegexPattern(search.trim());
      const regex = new RegExp(pattern, 'i');
      const [matchingUsers, matchingProviders] = await Promise.all([
        this.userModel
          .find(
            {
              $or: [
                { 'profile.fullName': regex },
                { 'auth.phone': regex },
                { 'auth.email': regex },
              ],
            },
            '_id',
          )
          .lean(),
        this.providerModel
          .find(
            {
              businessName: regex,
            },
            '_id',
          )
          .lean(),
      ]);

      const userIds = matchingUsers.map((u) => u._id);
      const provIds = matchingProviders.map((p) => p._id);

      const searchOr: any[] = [{ bookingCode: regex }];
      if (userIds.length > 0) searchOr.push({ customerId: { $in: userIds } });
      if (provIds.length > 0) searchOr.push({ providerIds: { $in: provIds } });

      if (filter.$or) {
        filter.$and = [{ $or: filter.$or }, { $or: searchOr }];
        delete filter.$or;
      } else {
        filter.$or = searchOr;
      }
    }

    const normalizedReturnSort: RentalOverdueSort | null =
      returnSort === 'MOST_OVERDUE' || returnSort === 'NEAREST_OVERDUE' ? returnSort : null;
    let total: number;
    let bookings: any[];
    if (normalizedReturnSort) {
      const overdueRows = await listOverdueRentalBookingIds(this.bookingItemModel, normalizedReturnSort);
      const overdueRank = new Map(overdueRows.map((row, index) => [row.bookingId.toString(), index]));
      filter._id = { $in: overdueRows.map((row) => row.bookingId) };
      const matches = await this.bookingModel.find(filter).select('_id').lean();
      const orderedIds = matches.map((booking: any) => booking._id).sort(
        (left: Types.ObjectId, right: Types.ObjectId) =>
          (overdueRank.get(left.toString()) ?? Number.MAX_SAFE_INTEGER) -
          (overdueRank.get(right.toString()) ?? Number.MAX_SAFE_INTEGER),
      );
      total = orderedIds.length;
      const pageIds = orderedIds.slice((page - 1) * limit, page * limit);
      bookings = pageIds.length ? await this.bookingModel
        .find({ _id: { $in: pageIds } })
        .populate('customerId', 'profile auth')
        .populate('providerIds', 'businessName contact address media')
        .lean() : [];
      const pageRank = new Map(pageIds.map((id, index) => [id.toString(), index]));
      bookings.sort((left: any, right: any) =>
        (pageRank.get(left._id.toString()) ?? Number.MAX_SAFE_INTEGER) -
        (pageRank.get(right._id.toString()) ?? Number.MAX_SAFE_INTEGER));
    } else {
      [total, bookings] = await Promise.all([
        this.bookingModel.countDocuments(filter),
        this.bookingModel
          .find(filter)
          .populate('customerId', 'profile auth')
          .populate('providerIds', 'businessName contact address media')
          .sort({ createdAt: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
      ]);
    }

    const bookingIds = bookings.map((b: any) => b._id);

    const [bookingItems, disputes] =
      bookingIds.length > 0
        ? await Promise.all([
            this.bookingItemModel
              .find({ bookingId: { $in: bookingIds } })
              .populate('productId', 'name images basePrice')
              .lean(),
            this.disputeModel.find({ bookingId: { $in: bookingIds } }).lean(),
          ])
        : [[], []];

    const itemsByBookingId = new Map<string, any[]>();
    for (const item of bookingItems) {
      const bId = (item as any).bookingId?.toString();
      if (bId) {
        const list = itemsByBookingId.get(bId) || [];
        list.push(item);
        itemsByBookingId.set(bId, list);
      }
    }

    const disputeByBookingId = new Map<string, any>();
    for (const d of disputes) {
      const bId = (d as any).bookingId?.toString();
      if (bId) {
        disputeByBookingId.set(bId, d);
      }
    }

    const items = bookings.map((b: any) => {
      const custObj = b.customerId;
      const provObj =
        b.providerIds && b.providerIds.length > 0 ? b.providerIds[0] : null;
      const bItems = itemsByBookingId.get(b._id.toString()) || [];
      const disp = disputeByBookingId.get(b._id.toString());

      const customerAvatar = this.sanitizeImageUrl(custObj?.profile?.avatarUrl);
      let customerPhone = custObj?.auth?.phone || 'Chưa cập nhật';
      if (customerPhone.startsWith('+84')) {
        customerPhone = '0' + customerPhone.slice(3);
      }

      let providerPhone = provObj?.contact?.phone || 'Chưa cập nhật';
      if (providerPhone.startsWith('+84')) {
        providerPhone = '0' + providerPhone.slice(3);
      }

      // Determine schedule datetime
      let scheduleDate = '—';
      let scheduleTime = '—';
      const firstItem = bItems[0];
      const overdueRentalItems = bItems.filter((item: any) => {
        const dueAt = item.rentalFulfillment?.returnDueAt || item.rentalTo;
        return dueAt && new Date(dueAt).getTime() < Date.now() &&
          ['PICKED_UP', 'RETURN_PENDING', 'OVERDUE'].includes(b.status);
      });
      const earliestOverdueAt = overdueRentalItems
        .map((item: any) => new Date(item.rentalFulfillment?.returnDueAt || item.rentalTo))
        .sort((left: Date, right: Date) => left.getTime() - right.getTime())[0];
      const daysOverdue = earliestOverdueAt
        ? Math.max(1, Math.ceil((Date.now() - earliestOverdueAt.getTime()) / 86_400_000))
        : 0;
      if (firstItem?.rentalFrom) {
        const d = new Date(firstItem.rentalFrom);
        scheduleDate = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
        scheduleTime =
          firstItem.rentalType === 'HOURLY' ? 'Theo giờ' : 'Theo ngày';
      } else if (firstItem?.shootDate) {
        const d = new Date(firstItem.shootDate);
        scheduleDate = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
        scheduleTime = firstItem.shootTimeSlot || 'Theo lịch hẹn';
      } else if (b.createdAt) {
        const d = new Date(b.createdAt);
        scheduleDate = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
        scheduleTime = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      }

      // Determine issue
      let issueText = '—';
      if (disp) {
        const rLower = (disp.reason || '').toLowerCase();
        if (rLower.includes('hoàn tiền')) {
          issueText = 'Yêu cầu hoàn tiền';
        } else {
          issueText = 'Khách khiếu nại';
        }
      } else if (
        ['DISPUTED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(b.status)
      ) {
        issueText =
          b.status === 'DISPUTED' ? 'Khách khiếu nại' : 'Yêu cầu hoàn tiền';
      } else if (daysOverdue > 0) {
        issueText = `Quá hạn trả ${daysOverdue} ngày`;
      }

      // Determine payment status
      const isPaid =
        b.paymentSummary?.paymentStatus === 'PAID' ||
        ['COMPLETED', 'RETURNED'].includes(b.status) ||
        (b.pricingSummary?.grandTotal > 0 &&
          b.paymentSummary?.totalPaid >= b.pricingSummary?.grandTotal);

      // Granular status translation covering all 16 BookingStatus values
      const adminStatusLabels: Record<string, string> = {
        DRAFT: 'Bản nháp',
        PENDING_PAYMENT: 'Chờ thanh toán',
        DEPOSIT_PAID: 'Đã đặt cọc · Chờ duyệt',
        CONFIRMED: 'Đã xác nhận',
        PICKUP_PENDING: 'Chờ bàn giao / nhận áo',
        PICKED_UP: 'Đang thuê',
        RETURN_PENDING: 'Chờ nhận trả đồ',
        RETURNED: 'Đã trả đồ · Chờ hoàn cọc',
        OVERDUE: 'Quá hạn trả đồ',
        LOST_ITEM: 'Mất đồ · Tịch thu cọc',
        IN_PROGRESS: 'Đang thực hiện buổi chụp',
        AWAITING_REVIEW: 'Đã giao ảnh · Chờ duyệt',
        COMBO_PHOTOS_APPROVED: 'Đã duyệt ảnh · Chờ trả đồ',
        COMPLETED: 'Hoàn tất',
        CANCELLED: 'Đã hủy',
        DISPUTED: 'Đang tranh chấp',
        PARTIALLY_REFUNDED: 'Hoàn tiền một phần',
        REFUNDED: 'Đã hoàn tiền',
      };
      const statusLabel =
        adminStatusLabels[b.status] || (disp ? 'Đang tranh chấp' : 'Đang cập nhật');

      // Service label
      let serviceLabel = 'Thuê áo dài';
      if (b.bookingType === 'PHOTOGRAPHY') {
        serviceLabel = 'Chụp ảnh';
      } else if (b.bookingType === 'COMBO') {
        serviceLabel = 'Combo';
      } else if (firstItem?.itemType === 'PHOTOGRAPHY_PACKAGE') {
        serviceLabel = 'Chụp ảnh';
      }

      const rawCity = provObj?.address?.city || '';
      const cleanCity = rawCity
        ? rawCity.replace(/^Thành phố\s+/i, '').replace(/^Tỉnh\s+/i, '')
        : 'Chưa cập nhật';

      const customerFullName =
        custObj?.profile?.fullName || custObj?.auth?.email || 'Khách hàng';
      const providerBusinessName = provObj?.businessName || 'Chưa liên kết';
      const custCode = custObj?._id
        ? `#KH${custObj._id.toString().slice(-6).toUpperCase()}`
        : '—';
      const provCode = provObj?._id
        ? `#DT${provObj._id.toString().slice(-5).toUpperCase()}`
        : '—';

      const specsList = [];
      if (firstItem?.selectedColor)
        specsList.push(`Màu ${firstItem.selectedColor}`);
      if (firstItem?.selectedSize)
        specsList.push(`Size ${firstItem.selectedSize}`);
      const specsText =
        specsList.length > 0
          ? specsList.join(' - ')
          : firstItem?.customizationNotes || 'Tiêu chuẩn';

      const fullProvAddress =
        [
          provObj?.address?.addressLine,
          provObj?.address?.ward,
          provObj?.address?.district,
          provObj?.address?.city,
        ]
          .filter(Boolean)
          .join(', ') || cleanCity;

      return {
        id: b.bookingCode || b._id.toString(),
        bookingCode:
          b.bookingCode || `BK${b._id.toString().slice(-7).toUpperCase()}`,
        bookingId: b._id.toString(),
        customerName: customerFullName,
        providerName: providerBusinessName,
        items: serviceLabel,
        price: b.pricingSummary?.grandTotal || 0,
        deposit: b.pricingSummary?.depositTotal || 0,
        status: b.status || 'CONFIRMED',
        statusLabel,
        rentalDate: scheduleDate,
        returnDate: earliestOverdueAt
          ? earliestOverdueAt.toLocaleString('vi-VN')
          : firstItem?.rentalTo
            ? new Date(firstItem.rentalTo).toLocaleString('vi-VN')
            : scheduleDate,
        daysOverdue,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        isPaid,
        issue: issueText,
        schedule: {
          date: scheduleDate,
          time: scheduleTime,
        },
        customer: {
          id: custObj?._id?.toString() || '',
          code: custCode,
          fullName: customerFullName,
          phone: customerPhone,
          email: custObj?.auth?.email || 'Chưa cập nhật',
          avatar: customerAvatar,
          address:
            custObj?.profile?.address?.fullAddress ||
            custObj?.profile?.address?.city ||
            'Chưa cập nhật',
        },
        provider: {
          id: provObj?._id?.toString() || '',
          code: provCode,
          businessName: providerBusinessName,
          phone: providerPhone,
          city: cleanCity,
          fullAddress: fullProvAddress,
          avatar: this.sanitizeImageUrl(
            provObj?.media?.logoUrl || provObj?.media?.avatarUrl,
          ),
        },
        serviceDetails: {
          name:
            firstItem?.productId?.name ||
            (serviceLabel === 'Chụp ảnh'
              ? 'Dịch vụ chụp ảnh'
              : 'Dịch vụ áo dài'),
          package:
            firstItem?.rentalType === 'HOURLY'
              ? 'Gói thuê theo giờ'
              : firstItem?.rentalType === 'DAILY'
                ? 'Gói thuê theo ngày'
                : serviceLabel,
          specs: specsText,
          image:
            firstItem?.productId?.images?.[0] ||
            firstItem?.referenceImage ||
            '',
          location:
            firstItem?.shootLocation ||
            firstItem?.pickupReturnLocationSnapshot?.address ||
            cleanCity,
          guests: serviceLabel === 'Chụp ảnh' ? '1 - 2 người' : '1 người',
        },
        financials: {
          total: b.pricingSummary?.grandTotal || 0,
          paid: isPaid
            ? b.pricingSummary?.grandTotal || 0
            : b.paymentSummary?.totalPaid ||
              b.pricingSummary?.depositTotal ||
              0,
          refunded:
            b.paymentSummary?.totalRefunded ||
            disp?.adminDecision?.refundAmount ||
            0,
          disputesCount: disp ? 1 : 0,
        },
        timeline:
          b.statusTimeline && b.statusTimeline.length > 0
            ? b.statusTimeline
            : [
                {
                  status: 'DRAFT',
                  changedAt: b.createdAt,
                  note: 'Khách tạo đơn đặt lịch',
                },
                {
                  status: b.status,
                  changedAt: b.updatedAt || b.createdAt,
                  note: 'Cập nhật trạng thái',
                },
              ],
        customerNotes:
          b.pickupDamageReport?.description || b.cancellation?.reason || '',
      };
    });

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      metrics,
    };
  }

  async getAllTransactions(page = 1, limit = 10) {
    // Query SettlementTransfer (actual payouts to providers) instead of Payment (customer payments)
    const transferModel = this.bookingModel.db.model('SettlementTransfer');
    const [total, transfers] = await Promise.all([
      transferModel.countDocuments({}),
      transferModel
        .find({})
        .select(
          'transactionReference bookingId providerId amountSent destinationBankAccount status createdAt',
        )
        .populate('bookingId', 'bookingCode')
        .populate('providerId', 'businessName')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    const items = transfers.map((t: any) => {
      const bookingObj = t.bookingId;
      const provObj = t.providerId;
      return {
        id: t.transactionReference || t._id.toString(),
        bookingId: bookingObj?._id || '',
        bookingCode: bookingObj?.bookingCode || '',
        providerName: provObj?.businessName || 'Nhà cung cấp',
        amount: t.amountSent || 0,
        date: t.createdAt
          ? new Date(t.createdAt).toLocaleDateString('vi-VN')
          : '',
        bank: t.destinationBankAccount?.bankName || 'Ngân hàng',
        account: t.destinationBankAccount?.accountNumber || '*********',
        status:
          t.status === 'SUCCESS'
            ? 'PAID'
            : t.status === 'PENDING'
              ? 'PENDING'
              : t.status === 'PROCESSING'
                ? 'PROCESSING'
                : t.status === 'CANCELLED'
                  ? 'CANCELLED'
                  : 'FAILED',
      };
    });

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async banCustomer(userId: string) {
    const userObjectId = new Types.ObjectId(userId);
    await this.userModel.updateOne(
      { _id: userObjectId },
      {
        $set: { accountStatus: 'BANNED' },
      },
    );
    // Revoke all active sessions immediately so the user is kicked out
    await this.refreshTokenModel.updateMany(
      { userId: userObjectId },
      { $set: { revokedAt: new Date() } },
    );
    return {
      success: true,
      message: 'Khách hàng đã bị khóa tài khoản và đăng xuất khỏi hệ thống',
    };
  }

  async unbanCustomer(userId: string) {
    await this.userModel.updateOne(
      { _id: new Types.ObjectId(userId) },
      {
        $set: {
          accountStatus: 'ACTIVE',
          isRestricted: false,
          restrictedReason: null,
          restrictedAt: null,
          restrictedUntil: null,
        },
      },
    );
    return { success: true, message: 'Khách hàng đã được mở khóa tài khoản' };
  }

  async unrestrictCustomer(userId: string) {
    const userObjectId = new Types.ObjectId(userId);
    await this.userModel.updateOne(
      { _id: userObjectId },
      {
        $set: {
          isRestricted: false,
          restrictedReason: null,
          restrictedAt: null,
          restrictedUntil: null,
        },
      },
    );
    // Đánh dấu accountRestrictedAt trên các đơn OVERDUE hiện có để cronjob không tự động khóa lại sau khi Admin đã gỡ
    await this.bookingModel.updateMany(
      {
        customerId: userObjectId,
        status: BookingStatus.Overdue,
        'overdueTracking.accountRestrictedAt': null,
      },
      {
        $set: {
          'overdueTracking.accountRestrictedAt': new Date(),
        },
      },
    );
    return {
      success: true,
      message: 'Đã gỡ hạn chế quyền đặt đơn mới cho khách hàng',
    };
  }

  private periodBuckets(period = 'month') {
    const { year, month, day } = this.getIctNowParts();
    const buckets: Array<{
      key: string;
      label: string;
      start: Date;
      end: Date;
    }> = [];

    if (period === 'day') {
      for (let offset = 6; offset >= 0; offset -= 1) {
        const dRef = new Date(Date.UTC(year, month - 1, day - offset));
        const y = dRef.getUTCFullYear();
        const m = dRef.getUTCMonth() + 1;
        const d = dRef.getUTCDate();
        buckets.push({
          key: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
          label: `${d}/${m}`,
          start: this.makeIctDate(y, m, d, 0, 0, 0, 0),
          end: this.makeIctDate(y, m, d, 23, 59, 59, 999),
        });
      }
      return { buckets, format: '%Y-%m-%d' };
    }

    if (period === 'week') {
      for (let offset = 6; offset >= 0; offset -= 1) {
        const dRef = new Date(Date.UTC(year, month - 1, day - offset));
        const y = dRef.getUTCFullYear();
        const m = dRef.getUTCMonth() + 1;
        const d = dRef.getUTCDate();
        buckets.push({
          key: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
          label: `${d}/${m}`,
          start: this.makeIctDate(y, m, d, 0, 0, 0, 0),
          end: this.makeIctDate(y, m, d, 23, 59, 59, 999),
        });
      }
      return { buckets, format: '%Y-%m-%d' };
    }

    if (period === 'year') {
      for (let offset = 4; offset >= 0; offset -= 1) {
        const targetYear = year - offset;
        buckets.push({
          key: String(targetYear),
          label: String(targetYear),
          start: this.makeIctDate(targetYear, 1, 1, 0, 0, 0, 0),
          end: this.makeIctDate(targetYear, 12, 31, 23, 59, 59, 999),
        });
      }
      return { buckets, format: '%Y' };
    }

    for (let offset = 5; offset >= 0; offset -= 1) {
      const dRef = new Date(Date.UTC(year, month - 1 - offset, 1));
      const targetYear = dRef.getUTCFullYear();
      const targetMonth = dRef.getUTCMonth() + 1;
      const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      buckets.push({
        key: `${targetYear}-${String(targetMonth).padStart(2, '0')}`,
        label: `Thg ${targetMonth}`,
        start: this.makeIctDate(targetYear, targetMonth, 1, 0, 0, 0, 0),
        end: this.makeIctDate(targetYear, targetMonth, lastDay, 23, 59, 59, 999),
      });
    }
    return { buckets, format: '%Y-%m' };
  }

  private dateKey(date: Date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private async getCustomerGrowth(period = 'month') {
    const { buckets, format } = this.periodBuckets(period);
    const rows = await this.userModel.aggregate<{ _id: string; value: number }>(
      [
        {
          $match: {
            roles: 'CUSTOMER',
            $and: [{ roles: { $nin: ['ADMIN', 'admin', 'PROVIDER'] } }],
            createdAt: {
              $gte: buckets[0].start,
              $lte: buckets[buckets.length - 1].end,
            },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format,
                date: '$createdAt',
                timezone: 'Asia/Bangkok',
              },
            },
            value: { $sum: 1 },
          },
        },
      ],
    );
    const values = new Map(rows.map((row) => [row._id, row.value]));
    return buckets.map(({ key, label }) => ({
      label,
      value: values.get(key) ?? 0,
    }));
  }

  private async getRevenueGrowth(period = 'month') {
    const { buckets, format } = this.periodBuckets(period);
    const rows = await this.paymentModel.aggregate<{
      _id: string;
      value: number;
    }>([
      {
        $match: {
          status: { $in: [PaymentStatus.Success, 'SUCCESS', 'PAID'] },
          isCheckoutAnchor: { $ne: true },
          purpose: {
            $in: [
              PaymentPurpose.DepositPayment,
              PaymentPurpose.RemainingPayment,
              PaymentPurpose.FullPayment,
              PaymentPurpose.DepositRefund,
            ],
          },
          $or: [
            {
              paidAt: {
                $gte: buckets[0].start,
                $lte: buckets[buckets.length - 1].end,
              },
            },
            {
              paidAt: null,
              createdAt: {
                $gte: buckets[0].start,
                $lte: buckets[buckets.length - 1].end,
              },
            },
          ],
        },
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format,
              date: { $ifNull: ['$paidAt', '$createdAt'] },
              timezone: 'Asia/Bangkok',
            },
          },
          value: {
            $sum: {
              $cond: [
                { $eq: ['$purpose', PaymentPurpose.DepositRefund] },
                { $multiply: ['$amount', -1] },
                '$amount',
              ],
            },
          },
        },
      },
    ]);
    const values = new Map(rows.map((row) => [row._id, row.value]));
    return buckets.map(({ key, label }) => ({
      label,
      value: Math.max(0, values.get(key) ?? 0),
    }));
  }

  private async getBookingGrowth(period = 'month') {
    const { buckets, format } = this.periodBuckets(period);
    const rows = await this.bookingModel.aggregate<{
      _id: string;
      value: number;
    }>([
      {
        $match: {
          createdAt: {
            $gte: buckets[0].start,
            $lte: buckets[buckets.length - 1].end,
          },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format,
              date: '$createdAt',
              timezone: 'Asia/Bangkok',
            },
          },
          value: { $sum: 1 },
        },
      },
    ]);
    const values = new Map(rows.map((row) => [row._id, row.value]));
    return buckets.map(({ key, label }) => ({
      label,
      value: values.get(key) ?? 0,
    }));
  }

  async updateBookingStatus(id: string, status: string, note?: string) {
    if (!Object.values(BookingStatus).includes(status as BookingStatus)) {
      throw new BadRequestException(
        `Trạng thái booking "${status}" không hợp lệ.`,
      );
    }

    let booking: any = null;
    if (Types.ObjectId.isValid(id)) {
      booking = await this.bookingModel.findById(id);
    }
    if (!booking) {
      booking = await this.bookingModel.findOne({
        $or: [{ bookingId: id }, { code: id }],
      });
    }
    if (!booking) {
      throw new NotFoundException('Không tìm thấy đơn booking');
    }

    const isRentalBooking =
      booking.bookingType === BookingType.AoDaiRental ||
      booking.type === BookingType.AoDaiRental ||
      (await this.bookingItemModel.exists({
        bookingId: booking._id,
        itemType: BookingItemType.Product,
        'rentalFulfillment.status': { $exists: true },
      }));

    if (isRentalBooking) {
      const forbiddenDirectStatuses = [
        BookingStatus.PickupPending,
        BookingStatus.PickedUp,
        BookingStatus.ReturnPending,
        BookingStatus.Returned,
        BookingStatus.Completed,
      ];
      if (forbiddenDirectStatuses.includes(status as BookingStatus)) {
        throw new BadRequestException(
          `Không được gán trực tiếp trạng thái "${status}" cho đơn thuê áo dài. Vui lòng thao tác theo từng sản phẩm qua quy trình bàn giao (Rental Fulfillment) và duyệt cọc.`,
        );
      }
    }

    booking.status = status as any;
    if (!booking.statusTimeline) booking.statusTimeline = [];
    booking.statusTimeline.push({
      status: status as any,
      changedAt: new Date(),
      note: note
        ? `Quản trị viên cập nhật trạng thái: ${status}. Ghi chú: ${note}`
        : `Quản trị viên cập nhật trạng thái: ${status}.`,
    });
    if (note) {
      if (!booking.notes) booking.notes = [];
      booking.notes.push({
        content: `Quản trị viên cập nhật trạng thái: ${status}. Ghi chú: ${note}`,
        createdAt: new Date(),
      });
    }
    await booking.save();
    return { success: true, bookingId: booking._id, status: booking.status };
  }

  /**
   * Helper to resolve provider/shop ID for stats queries based on query params and currentUser.
   */
  async resolveProviderId(
    queryProviderId?: string,
    currentUser?: AuthUser,
  ): Promise<Types.ObjectId | null> {
    const isAdmin = currentUser?.roles?.some(
      (r) => r.toUpperCase() === 'ADMIN',
    );

    if (isAdmin) {
      if (queryProviderId && Types.ObjectId.isValid(queryProviderId)) {
        return new Types.ObjectId(queryProviderId);
      }
      return null;
    }

    if (currentUser?.sub) {
      if (Types.ObjectId.isValid(currentUser.sub)) {
        const userObjectId = new Types.ObjectId(currentUser.sub);
        const provider = await this.providerModel.findOne({
          userId: userObjectId,
        });
        if (provider) {
          return provider._id;
        }
        const directProvider = await this.providerModel.findById(userObjectId);
        if (directProvider) {
          return directProvider._id;
        }
      }
    }

    if (queryProviderId && Types.ObjectId.isValid(queryProviderId)) {
      return new Types.ObjectId(queryProviderId);
    }

    return null;
  }

  /**
   * VS-103: UC-K04 Rental Bookings & Revenue Analytics Dashboard
   * GET /api/v1/admin-stats/rental-bookings | MongoDB Aggregation Pipeline
   */
  async getRentalBookings(
    query: {
      from?: string;
      to?: string;
      startDate?: string;
      endDate?: string;
      shopId?: string;
      providerId?: string;
    },
    currentUser?: AuthUser,
  ) {
    const targetProviderId = await this.resolveProviderId(
      query.shopId || query.providerId,
      currentUser,
    );

    const fromStr = query.from || query.startDate;
    const toStr = query.to || query.endDate;

    let start: Date;
    let end: Date;

    if (fromStr && toStr) {
      const sStr = fromStr.includes('T') ? fromStr : `${fromStr}T00:00:00.000Z`;
      const eStr = toStr.includes('T') ? toStr : `${toStr}T23:59:59.999Z`;
      start = new Date(sStr);
      end = new Date(eStr);
    } else if (fromStr) {
      const sStr = fromStr.includes('T') ? fromStr : `${fromStr}T00:00:00.000Z`;
      start = new Date(sStr);
      end = new Date();
    } else {
      const now = new Date();
      start = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
      );
      end = new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth() + 1,
          0,
          23,
          59,
          59,
          999,
        ),
      );
    }

    const matchStage: any = {
      bookingType: { $in: ['AODAI_RENTAL', 'RENTAL'] },
      status: { $ne: 'CANCELLED' },
      createdAt: { $gte: start, $lte: end },
    };

    if (targetProviderId) {
      matchStage.$or = [
        { providerId: targetProviderId },
        { providerIds: targetProviderId },
      ];
    }

    const [summaryResult, dailyPoints] = await Promise.all([
      this.bookingModel.aggregate([
        { $match: matchStage },
        {
          $group: {
            _id: null,
            orderCount: { $sum: 1 },
            totalRevenue: {
              $sum: {
                $ifNull: ['$pricingSummary.grandTotal', 0],
              },
            },
          },
        },
      ]),
      this.bookingModel.aggregate([
        { $match: matchStage },
        {
          $group: {
            _id: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$createdAt',
                timezone: 'Asia/Bangkok',
              },
            },
            count: { $sum: 1 },
            revenue: {
              $sum: {
                $ifNull: ['$pricingSummary.grandTotal', 0],
              },
            },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    const orderCount = summaryResult[0]?.orderCount ?? 0;
    let revenue = summaryResult[0]?.totalRevenue ?? 0;

    if (revenue === 0 && orderCount > 0 && targetProviderId) {
      const bookings = await this.bookingModel.find(matchStage).select('_id');
      const bookingIds = bookings.map((b) => b._id);
      const items = await this.bookingItemModel
        .find({
          bookingId: { $in: bookingIds },
          providerId: targetProviderId,
        })
        .lean();
      revenue = items.reduce(
        (sum, item) => sum + (item.unitPrice || 0) * (item.quantity || 1),
        0,
      );
    }

    const dailyChart = dailyPoints.map((p) => {
      const parts = String(p._id).split('-');
      const day = parts[2] || p._id;
      return {
        date: p._id,
        day,
        count: p.count,
        orderCount: p.count,
        revenue: p.revenue,
      };
    });

    return {
      orderCount,
      revenue,
      totalOrders: orderCount,
      totalRevenue: revenue,
      dailyChart,
      chart: dailyChart,
      from: start.toISOString(),
      to: end.toISOString(),
    };
  }

  /**
   * VS-104: UC-K05 Top Rented Products Analytics Report
   * GET /api/v1/admin-stats/top-products | Aggregation $sort: { rentalCount: -1 }
   */
  async getTopProducts(
    query: {
      shopId?: string;
      providerId?: string;
      limit?: number | string;
    },
    currentUser?: AuthUser,
  ) {
    const targetProviderId = await this.resolveProviderId(
      query.shopId || query.providerId,
      currentUser,
    );

    const limit = query.limit ? Math.max(1, Number(query.limit)) : 5;

    const itemMatch: any = {
      productId: { $ne: null },
    };
    if (targetProviderId) {
      itemMatch.providerId = targetProviderId;
    }

    const popularItems = await this.bookingItemModel.aggregate([
      { $match: itemMatch },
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
        $match: {
          'booking.status': { $ne: 'CANCELLED' },
        },
      },
      {
        $group: {
          _id: '$productId',
          rentalCount: { $sum: { $ifNull: ['$quantity', 1] } },
        },
      },
      { $sort: { rentalCount: -1 } },
      { $limit: limit },
      {
        $lookup: {
          from: 'products',
          localField: '_id',
          foreignField: '_id',
          as: 'product',
        },
      },
      { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
    ]);

    if (!popularItems || popularItems.length === 0) {
      return {
        data: [],
        items: [],
        total: 0,
      };
    }

    const data = popularItems.map((item, index) => ({
      rank: index + 1,
      productId: item._id?.toString(),
      _id: item._id?.toString(),
      name: item.product?.name || `Sản phẩm #${index + 1}`,
      rentalCount: item.rentalCount,
      count: item.rentalCount,
      image: item.product?.images?.[0] || '/hong_lien_hoa.png',
      images: item.product?.images || [],
      basePrice: item.product?.basePrice ?? 0,
      category: item.product?.category || '',
    }));

    return {
      data,
      items: data,
      total: data.length,
    };
  }

  /**
   * VS-105: UC-K06 Inventory Breakdown Analytics (State Percentage Chart)
   * GET /api/v1/admin-stats/inventory-breakdown | AdminStatsService.getInventoryBreakdown()
   */
  async getInventoryBreakdown(
    query: {
      shopId?: string;
      providerId?: string;
    },
    currentUser?: AuthUser,
  ) {
    const targetProviderId = await this.resolveProviderId(
      query.shopId || query.providerId,
      currentUser,
    );

    let itemFilter: any = {};
    if (targetProviderId) {
      const providerProducts = await this.productModel
        .find({ providerId: targetProviderId })
        .select('_id')
        .lean();
      const productIds = providerProducts.map((p) => p._id);
      itemFilter = {
        $or: [
          { providerId: targetProviderId },
          { productId: { $in: productIds } },
        ],
      };
    }

    const rows = await this.inventoryItemModel.aggregate<{
      _id: string;
      count: number;
    }>([
      { $match: itemFilter },
      { $group: { _id: '$status', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]);

    const totalItems = rows.reduce((sum, r) => sum + r.count, 0);

    const statusNameMap: Record<string, string> = {
      AVAILABLE: 'Available',
      RENTED: 'In Use',
      CLEANING: 'Cleaning',
      MAINTENANCE: 'Maintenance',
      DAMAGED: 'Damaged',
      LOST: 'Lost',
    };

    const breakdown = rows.map((row) => {
      const percentage =
        totalItems > 0 ? Math.round((row.count / totalItems) * 100) : 0;
      const statusKey = String(row._id || '').toUpperCase();
      return {
        status: statusKey,
        name: statusNameMap[statusKey] || statusKey,
        count: row.count,
        percentage,
        percentageFormatted: `${percentage}%`,
        color:
          statusKey === 'AVAILABLE'
            ? 'available'
            : statusKey === 'RENTED'
              ? 'rental'
              : 'maintenance',
      };
    });

    const getStatusInfo = (key: string, defaultName: string) => {
      const found = breakdown.find((b) => b.status === key);
      return {
        status: key,
        name: defaultName,
        count: found?.count ?? 0,
        percentage: found?.percentage ?? 0,
        percentageFormatted: `${found?.percentage ?? 0}%`,
      };
    };

    const available = getStatusInfo('AVAILABLE', 'Available');
    const inUse = getStatusInfo('RENTED', 'In Use');
    const cleaning = getStatusInfo('CLEANING', 'Cleaning');
    const maintenance = getStatusInfo('MAINTENANCE', 'Maintenance');
    const damaged = getStatusInfo('DAMAGED', 'Damaged');

    return {
      total: totalItems,
      totalItems,
      breakdown,
      data: breakdown,
      items: breakdown,
      available,
      inUse,
      rented: inUse,
      cleaning,
      maintenance,
      damaged,
    };
  }

  /**
   * VS-106: UC-K08 Revenue Growth Trends & Wallet Balance Analytics.
   * Returns twelve calendar months with month-over-month growth.  Provider
   * callers only see payments and wallet data for their own shop.
   */
  async getRevenueTrends(
    query: { groupBy?: string; shopId?: string; providerId?: string },
    currentUser?: AuthUser,
  ) {
    const groupBy = (query.groupBy || 'MONTH').toUpperCase();
    if (groupBy !== 'MONTH') {
      throw new BadRequestException('groupBy must be MONTH');
    }

    const providerId = await this.resolveProviderId(
      query.shopId || query.providerId,
      currentUser,
    );
    const now = new Date();
    const firstMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1),
    );
    const nextMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
    );

    const paymentMatch: any = {
      status: { $in: [PaymentStatus.Success, 'SUCCESS', 'PAID'] },
      purpose: {
        $in: [
          PaymentPurpose.DepositPayment,
          PaymentPurpose.RemainingPayment,
          PaymentPurpose.FullPayment,
        ],
      },
      createdAt: { $gte: firstMonth, $lt: nextMonth },
    };

    const pipeline: any[] = [{ $match: paymentMatch }];
    if (providerId) {
      pipeline.push(
        {
          $lookup: {
            from: 'bookings',
            localField: 'bookingId',
            foreignField: '_id',
            as: 'booking',
          },
        },
        { $unwind: '$booking' },
        { $match: { 'booking.providerIds': providerId } },
      );
    }
    pipeline.push(
      {
        $group: {
          _id: {
            $dateToString: {
              format: '%Y-%m',
              date: '$createdAt',
              timezone: 'Asia/Ho_Chi_Minh',
            },
          },
          revenue: { $sum: '$amount' },
        },
      },
      { $sort: { _id: 1 } },
    );

    const rows = await this.paymentModel.aggregate<{
      _id: string;
      revenue: number;
    }>(pipeline);
    const revenueByMonth = new Map(rows.map((row) => [row._id, row.revenue]));
    const trends: Array<{
      month: string;
      label: string;
      revenue: number;
      growthRate: number;
      momGrowth: number;
    }> = [];

    let previousRevenue: number | null = null;
    for (let offset = 0; offset < 12; offset += 1) {
      const monthDate = new Date(
        Date.UTC(
          firstMonth.getUTCFullYear(),
          firstMonth.getUTCMonth() + offset,
          1,
        ),
      );
      const month = `${monthDate.getUTCFullYear()}-${String(
        monthDate.getUTCMonth() + 1,
      ).padStart(2, '0')}`;
      const revenue = revenueByMonth.get(month) ?? 0;
      const growthRate =
        previousRevenue === null || previousRevenue === 0
          ? revenue > 0 && previousRevenue === 0
            ? 100
            : 0
          : Number(
              (((revenue - previousRevenue) / previousRevenue) * 100).toFixed(
                1,
              ),
            );
      trends.push({
        month,
        label: `T${monthDate.getUTCMonth() + 1}/${monthDate.getUTCFullYear()}`,
        revenue,
        growthRate,
        momGrowth: growthRate,
      });
      previousRevenue = revenue;
    }

    let walletBalance = 0;
    if (providerId) {
      const provider = await this.providerModel
        .findById(providerId)
        .select('+wallet')
        .lean();
      walletBalance =
        (provider as any)?.wallet?.availableBalance ??
        (provider as any)?.wallet?.totalEarned ??
        0;
    } else {
      const walletRows = await this.providerModel.aggregate<{ total: number }>([
        {
          $group: {
            _id: null,
            total: { $sum: { $ifNull: ['$wallet.availableBalance', 0] } },
          },
        },
      ]);
      walletBalance = walletRows[0]?.total ?? 0;
    }

    return {
      groupBy,
      trends,
      data: trends,
      walletBalance,
      currentWalletBalance: walletBalance,
    };
  }

  /** VS-109: Top five most booked photoshoot concepts/packages. */
  async getPopularConcepts(
    query: {
      from?: string;
      to?: string;
      period?: string;
      shopId?: string;
      providerId?: string;
    },
    currentUser?: AuthUser,
  ) {
    const providerId = await this.resolveProviderId(
      query.shopId || query.providerId,
      currentUser,
    );
    const {
      filter: dateFilter,
      from,
      to,
    } = this.analyticsDateRange(query.from, query.to, query.period);
    const bookingMatch: any = {
      bookingType: { $in: ['PHOTOGRAPHY', 'COMBO'] },
      status: { $ne: 'CANCELLED' },
      ...dateFilter,
    };
    if (providerId) bookingMatch.providerIds = providerId;

    const results = await this.bookingModel.aggregate([
      { $match: bookingMatch },
      {
        $lookup: {
          from: 'booking_items',
          localField: '_id',
          foreignField: 'bookingId',
          as: 'item',
        },
      },
      { $unwind: '$item' },
      {
        $match: {
          'item.photographyPackageId': { $ne: null },
          ...(providerId ? { 'item.providerId': providerId } : {}),
        },
      },
      {
        $group: {
          _id: '$item.photographyPackageId',
          bookingCount: { $sum: 1 },
        },
      },
      {
        $facet: {
          concepts: [
            { $sort: { bookingCount: -1, _id: 1 } },
            { $limit: 5 },
            {
              $lookup: {
                from: 'photography_packages',
                localField: '_id',
                foreignField: '_id',
                as: 'concept',
              },
            },
            { $unwind: { path: '$concept', preserveNullAndEmptyArrays: true } },
          ],
          totals: [{ $group: { _id: null, count: { $sum: '$bookingCount' } } }],
        },
      },
    ]);

    const result = results[0] || { concepts: [], totals: [] };
    const totalBookings = result.totals?.[0]?.count ?? 0;
    const data = (result.concepts || []).map((row: any, index: number) => {
      const percentage = totalBookings
        ? Number(((row.bookingCount / totalBookings) * 100).toFixed(1))
        : 0;
      return {
        rank: index + 1,
        conceptId: row._id?.toString(),
        name: row.concept?.name || `Concept #${index + 1}`,
        bookingCount: row.bookingCount,
        percentage,
        share: percentage,
      };
    });

    return { data, concepts: data, totalBookings, from, to };
  }

  /** VS-111: completion, cancellation, and dispute rates for a reporting range. */
  async getConversionMetrics(query: {
    from?: string;
    to?: string;
    period?: string;
    month?: string;
  }) {
    let dateFilter: Record<string, unknown>;
    let from: string | null;
    let to: string | null;

    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(query.month || '')) {
      const range = resolveOverviewChartRange(
        query.period || 'day',
        query.month,
      );
      dateFilter = {
        createdAt: { $gte: range.start, $lt: range.end },
      };
      from = range.start.toISOString();
      to = range.end.toISOString();
    } else {
      const resolved = this.analyticsDateRange(query.from, query.to);
      dateFilter = resolved.filter;
      from = resolved.from;
      to = resolved.to;
    }

    const rows = await this.bookingModel.aggregate<{
      _id: string;
      count: number;
    }>([
      { $match: dateFilter },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);
    const counts = new Map(rows.map((row) => [row._id, row.count]));
    const totalBookings = rows.reduce((sum, row) => sum + row.count, 0);
    const completed = counts.get('COMPLETED') ?? 0;
    const cancelled = counts.get('CANCELLED') ?? 0;
    const disputed = counts.get('DISPUTED') ?? 0;
    const rate = (count: number) =>
      totalBookings ? Number(((count / totalBookings) * 100).toFixed(1)) : 0;

    return {
      totalBookings,
      completedBookings: completed,
      cancelledBookings: cancelled,
      disputedBookings: disputed,
      completionRate: rate(completed),
      cancellationRate: rate(cancelled),
      disputeRate: rate(disputed),
      from,
      to,
    };
  }

  /** VS-113: active rental shops and active product listings. */
  async getShopsOverview() {
    const [totalShops, totalProducts] = await Promise.all([
      this.providerModel.countDocuments({
        status: ProviderStatus.Active,
        capabilities: ProviderCapability.AoDaiRental,
      }),
      this.productModel.countDocuments({
        status: 'ACTIVE',
        moderationStatus: ProductModerationStatus.Approved,
      } as any),
    ]);
    return {
      totalShops,
      totalProducts,
      activeShops: totalShops,
      listedProducts: totalProducts,
    };
  }

  /** VS-114: active photography partners and completed photography sessions. */
  async getPhotographersOverview(location?: string) {
    const normalizedLocation = location?.trim();
    const providerFilter: Record<string, unknown> = {
      status: ProviderStatus.Active,
      capabilities: ProviderCapability.Photography,
    };
    if (normalizedLocation) {
      providerFilter['address.city'] = {
        $regex: normalizedLocation,
        $options: 'i',
      };
    }

    const photographerIds = await this.providerModel
      .find(providerFilter)
      .select('_id')
      .lean();
    const providerIds = photographerIds.map((provider) => provider._id);
    const completedShoots = providerIds.length
      ? await this.bookingModel.countDocuments({
          providerIds: { $in: providerIds },
          bookingType: { $in: ['PHOTOGRAPHY', 'COMBO'] },
          status: BookingStatus.Completed,
        } as any)
      : 0;

    return {
      totalPhotographers: providerIds.length,
      completedShoots,
      location: normalizedLocation || null,
    };
  }

  /** VS-110: active photographers below the quality threshold with negative reviews. */
  async getLowRatingPhotographers(threshold = 3.5) {
    const safeThreshold = Math.min(Math.max(threshold, 1), 5);
    const rows = await this.providerModel.aggregate([
      {
        $match: {
          status: ProviderStatus.Active,
          capabilities: ProviderCapability.Photography,
        },
      },
      {
        $lookup: {
          from: 'reviews',
          let: { providerId: '$_id' },
          pipeline: [
            {
              $match: {
                $expr: { $eq: ['$providerId', '$$providerId'] },
              },
            },
            {
              $lookup: {
                from: 'bookings',
                let: {
                  bookingId: '$bookingId',
                  customerId: '$customerId',
                },
                pipeline: [
                  {
                    $match: {
                      $expr: {
                        $and: [
                          { $eq: ['$_id', '$$bookingId'] },
                          { $eq: ['$customerId', '$$customerId'] },
                          {
                            $in: [
                              '$status',
                              [BookingStatus.Completed, BookingStatus.Returned],
                            ],
                          },
                        ],
                      },
                    },
                  },
                  { $project: { _id: 1 } },
                ],
                as: 'validBooking',
              },
            },
            {
              $lookup: {
                from: 'booking_items',
                let: {
                  bookingItemId: '$bookingItemId',
                  bookingId: '$bookingId',
                  reviewProviderId: '$providerId',
                },
                pipeline: [
                  {
                    $match: {
                      $expr: {
                        $and: [
                          { $eq: ['$_id', '$$bookingItemId'] },
                          { $eq: ['$bookingId', '$$bookingId'] },
                          { $eq: ['$providerId', '$$reviewProviderId'] },
                          { $eq: ['$isReviewed', true] },
                        ],
                      },
                    },
                  },
                  { $project: { _id: 1 } },
                ],
                as: 'validBookingItem',
              },
            },
            {
              $match: {
                'validBooking.0': { $exists: true },
                'validBookingItem.0': { $exists: true },
              },
            },
            {
              $project: {
                rating: 1,
                comment: 1,
                createdAt: 1,
              },
            },
          ],
          as: 'reviews',
        },
      },
      {
        $addFields: {
          averageRating: { $avg: '$reviews.rating' },
          totalReviews: { $size: '$reviews' },
          negativeReviews: {
            $filter: {
              input: '$reviews',
              as: 'review',
              cond: { $lte: ['$$review.rating', 3] },
            },
          },
        },
      },
      {
        $match: {
          totalReviews: { $gt: 0 },
          averageRating: { $lt: safeThreshold },
        },
      },
      { $sort: { averageRating: 1, totalReviews: -1 } },
      { $limit: 50 },
      {
        $project: {
          businessName: 1,
          city: '$address.city',
          averageRating: { $round: ['$averageRating', 1] },
          totalReviews: 1,
          negativeReviews: {
            $map: {
              input: '$negativeReviews',
              as: 'review',
              in: {
                reviewId: '$$review._id',
                rating: '$$review.rating',
                comment: '$$review.comment',
                createdAt: '$$review.createdAt',
              },
            },
          },
        },
      },
    ]);
    return {
      threshold: safeThreshold,
      total: rows.length,
      data: rows.map((row: any) => ({
        photographerId: row._id.toString(),
        businessName: row.businessName,
        city: row.city ?? null,
        averageRating: row.averageRating,
        totalReviews: row.totalReviews,
        negativeReviews: row.negativeReviews,
      })),
    };
  }

  /** VS-112: registrations, daily active users, and 30-day MAU. */
  async getUserGrowth(query: { from?: string; to?: string }) {
    const { from, to, start, end } = this.userGrowthDateRange(
      query.from,
      query.to,
    );
    const customerFilter = {
      roles: 'CUSTOMER',
      $and: [{ roles: { $nin: ['ADMIN', 'admin', 'PROVIDER'] } }],
    };
    const [registrations, activeUsers, monthlyActiveUsers] = await Promise.all([
      this.userModel.aggregate<{ _id: string; count: number }>([
        {
          $match: { ...customerFilter, createdAt: { $gte: start, $lte: end } },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$createdAt',
                timezone: 'Asia/Ho_Chi_Minh',
              },
            },
            count: { $sum: 1 },
          },
        },
      ]),
      this.userModel.aggregate<{ _id: string; count: number }>([
        {
          $match: {
            ...customerFilter,
            'security.lastLoginAt': { $gte: start, $lte: end },
          },
        },
        {
          $group: {
            _id: {
              $dateToString: {
                format: '%Y-%m-%d',
                date: '$security.lastLoginAt',
                timezone: 'Asia/Ho_Chi_Minh',
              },
            },
            count: { $sum: 1 },
          },
        },
      ]),
      this.userModel.countDocuments({
        ...customerFilter,
        'security.lastLoginAt': {
          $gte: new Date(end.getTime() - 29 * 24 * 60 * 60 * 1000),
          $lte: end,
        },
      } as any),
    ]);
    const registrationMap = new Map(
      registrations.map((row) => [row._id, row.count]),
    );
    const activeMap = new Map(activeUsers.map((row) => [row._id, row.count]));
    const data: Array<{ date: string; newUsers: number; dau: number }> = [];
    const cursorEnd = new Date(`${to}T00:00:00.000Z`);
    for (
      let cursor = new Date(`${from}T00:00:00.000Z`);
      cursor <= cursorEnd;
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    ) {
      const key = cursor.toISOString().slice(0, 10);
      data.push({
        date: key,
        newUsers: registrationMap.get(key) ?? 0,
        dau: activeMap.get(key) ?? 0,
      });
    }
    return {
      from,
      to,
      totalNewUsers: data.reduce((total, row) => total + row.newUsers, 0),
      mau: monthlyActiveUsers,
      data,
    };
  }

  async exportUserGrowth(query: { from?: string; to?: string }) {
    const report = await this.getUserGrowth(query);
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('User growth');
    sheet.columns = [
      { header: 'Date', key: 'date', width: 14 },
      { header: 'New users', key: 'newUsers', width: 16 },
      { header: 'Daily active users', key: 'dau', width: 22 },
    ];
    sheet.addRows(report.data);
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF4A0E17' },
    };
    sheet.autoFilter = 'A1:C1';
    sheet.getColumn('newUsers').numFmt = '#,##0';
    sheet.getColumn('dau').numFmt = '#,##0';
    const summary = workbook.addWorksheet('Summary');
    summary.addRows([
      ['User growth report'],
      ['From', report.from],
      ['To', report.to],
      ['New users', report.totalNewUsers],
      ['MAU (last 30 days)', report.mau],
    ]);
    summary.getRow(1).font = { bold: true, size: 14 };
    summary.getColumn(1).width = 24;
    summary.getColumn(2).width = 20;
    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  private userGrowthDateRange(from?: string, to?: string) {
    const { year, month, day } = this.getIctNowParts();
    const todayStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const toStr = to || todayStr;
    const end = new Date(`${toStr}T23:59:59.999+07:00`);
    let fromStr = from;
    if (!fromStr) {
      if (Number.isNaN(end.getTime())) {
        throw new BadRequestException('Invalid user growth date range');
      }
      const startRef = new Date(end.getTime() - 6 * 24 * 60 * 60 * 1000);
      const p = this.getIctNowParts(startRef);
      fromStr = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    }
    const start = new Date(`${fromStr}T00:00:00.000+07:00`);
    if (
      Number.isNaN(start.getTime()) ||
      Number.isNaN(end.getTime()) ||
      start > end
    ) {
      throw new BadRequestException('Invalid user growth date range');
    }
    return {
      start,
      end,
      from: fromStr,
      to: toStr,
    };
  }

  private analyticsDateRange(from?: string, to?: string, period?: string) {
    let start: Date | undefined;
    let end: Date | undefined;
    const quarter = period?.toUpperCase().match(/^Q([1-4])\/(\d{4})$/);
    if (quarter) {
      const quarterIndex = Number(quarter[1]) - 1;
      const year = Number(quarter[2]);
      start = new Date(Date.UTC(year, quarterIndex * 3, 1));
      end = new Date(Date.UTC(year, quarterIndex * 3 + 3, 1));
    } else if (from || to) {
      if (from) start = new Date(`${from}T00:00:00.000Z`);
      if (to) end = new Date(`${to}T23:59:59.999Z`);
      if (
        (start && Number.isNaN(start.getTime())) ||
        (end && Number.isNaN(end.getTime()))
      ) {
        throw new BadRequestException('Invalid analytics date range');
      }
    }
    if (start && end && start >= end)
      throw new BadRequestException('Invalid analytics date range');
    const filter =
      start || end
        ? {
            createdAt: {
              ...(start ? { $gte: start } : {}),
              ...(end ? { $lt: end } : {}),
            },
          }
        : {};
    return {
      filter,
      from: start?.toISOString() ?? null,
      to: end?.toISOString() ?? null,
    };
  }

  private formatRegistrationSource(
    authProviders?: Array<{ provider?: string }> | null,
  ): string {
    const providers = new Set(
      (authProviders ?? [])
        .map((p) => (p?.provider || '').toUpperCase().trim())
        .filter(Boolean),
    );
    if (providers.has('GOOGLE') && providers.has('LOCAL')) {
      return 'Email & Google';
    }
    if (providers.has('GOOGLE')) {
      return 'Google OAuth';
    }
    if (providers.has('LOCAL')) {
      return 'Email & Mật khẩu';
    }
    return 'Chưa xác định';
  }

  private formatDefaultUserAddress(
    addresses?: Array<{
      addressLine?: string | null;
      ward?: string | null;
      district?: string | null;
      city?: string | null;
      isDefault?: boolean;
    }> | null,
  ): string {
    if (!Array.isArray(addresses) || addresses.length === 0) return '';
    const chosen = addresses.find((a) => a?.isDefault) ?? addresses[0];
    if (!chosen) return '';
    const parts = [chosen.addressLine, chosen.ward, chosen.district, chosen.city]
      .map((part) => (typeof part === 'string' ? part.trim() : ''))
      .filter(Boolean);
    return parts.join(', ');
  }

  private computeCustomerRiskLevel(params: {
    status?: string;
    isRestricted?: boolean;
    totalBookings: number;
    cancelledBookings: number;
    disputes: number;
  }): 'LOW' | 'MEDIUM' | 'HIGH' {
    const status = (params.status || '').toUpperCase();
    if (
      params.isRestricted ||
      status === 'BANNED' ||
      status === 'SUSPENDED' ||
      params.disputes >= 3
    ) {
      return 'HIGH';
    }
    if (
      params.disputes >= 1 ||
      (params.cancelledBookings >= 3 &&
        params.totalBookings > 0 &&
        params.cancelledBookings / params.totalBookings >= 0.5)
    ) {
      return 'MEDIUM';
    }
    return 'LOW';
  }
}
