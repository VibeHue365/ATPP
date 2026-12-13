import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, Types } from 'mongoose';
import { PolicyCode } from '../system-policies/constants/policy-code.enum';
import { PolicyResolverService } from '../system-policies/services/policy-resolver.service';
import { ContractVersionSnapshot } from './schemas/contract-version.schema';
import { ContractTemplate } from './contract-template';
import { RentalContractContext } from './contract-policy.service';
import {
  contractDb,
  contractObjectId,
  sameContractId,
  parseValidReplacementValue,
} from './contract-source.types';
import {
  platformCancellationPolicy,
  resolveDamageCompensationRules,
} from './schemas/provider-contract-policy.schema';

interface ProductSource {
  _id: Types.ObjectId;
  providerId: Types.ObjectId;
  name: string;
  slug: string;
}
interface UserSource {
  _id: Types.ObjectId;
  profile?: { fullName?: string };
  auth?: { email?: string; phone?: string };
  addresses?: Array<Record<string, unknown> & { isDefault?: boolean }>;
}
interface ProviderSource {
  _id: Types.ObjectId;
  businessName: string;
  contact?: Record<string, unknown>;
  address?: Record<string, unknown>;
  policies?: Record<string, unknown>;
  updatedAt?: Date;
}

const UNALLOCATED_BOOKING_FIELDS = [
  'discountAmount',
  'comboDiscountTotal',
  'voucherDiscountTotal',
  'travelFee',
  'overtimeFee',
  'lateFee',
  'damageFee',
  'serviceFee',
] as const;

@Injectable()
export class ContractSnapshotService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly policyResolver: PolicyResolverService,
  ) {}

  async build(
    context: RentalContractContext,
    providerId: Types.ObjectId,
    template: ContractTemplate,
  ): Promise<ContractVersionSnapshot> {
    if (!context.rentalProviderIds.some((id) => sameContractId(id, providerId)))
      throw new UnprocessableEntityException('PROVIDER_HAS_NO_RENTAL_ITEMS');
    const db = contractDb(this.connection);
    const { booking } = context;
    if (!booking.pricingSummary)
      throw new UnprocessableEntityException('CONTRACT_PRICING_MISSING');
    const items = context.rentalItems
      .filter((item) => sameContractId(item.providerId, providerId))
      .sort((a, b) => a._id.toString().localeCompare(b._id.toString()));
    const isMultiProvider =
      booking.providerIds.length > 1 || context.rentalProviderIds.length > 1;
    const mixed = booking.bookingType === 'COMBO' || isMultiProvider;
    const isSingleProviderCombo =
      booking.bookingType === 'COMBO' && !isMultiProvider;
    const hasUnallocatedPricing = UNALLOCATED_BOOKING_FIELDS.some((field) => {
      const value = Number(booking.pricingSummary[field] ?? 0);
      if (value === 0) return false;
      if (isSingleProviderCombo) {
        if (field === 'comboDiscountTotal') return false;
        if (
          field === 'discountAmount' &&
          value === Number(booking.pricingSummary.comboDiscountTotal ?? 0)
        ) {
          return false;
        }
      }
      return true;
    });
    if (mixed && hasUnallocatedPricing)
      throw new UnprocessableEntityException(
        'CONTRACT_PRICING_ALLOCATION_UNDEFINED',
      );
    if (mixed && booking.voucherSnapshot?.discountAmount)
      throw new UnprocessableEntityException(
        'CONTRACT_VOUCHER_ALLOCATION_UNDEFINED',
      );

    const [customer, provider] = await Promise.all([
      db
        .collection('users')
        .findOne({ _id: booking.customerId }) as Promise<UserSource | null>,
      db
        .collection('providers')
        .findOne({ _id: providerId }) as Promise<ProviderSource | null>,
    ]);
    if (
      !customer ||
      !provider ||
      !customer.profile?.fullName ||
      !provider.businessName
    )
      throw new UnprocessableEntityException('CONTRACT_PARTY_DATA_MISSING');
    if (!provider.policies) {
      provider.policies = {};
    }
    if (!provider.policies.rentalPolicy) {
      provider.policies.rentalPolicy =
        'Bảo quản trang phục áo dài nguyên vẹn trong thời gian thuê, sử dụng đúng mục đích và hoàn trả đúng thời hạn thỏa thuận. Mọi hư hỏng, mất mát sẽ bồi thường theo giá trị trang phục quy định tại hợp đồng.';
    }
    if (!provider.policies.cancellationPolicy) {
      provider.policies.cancellationPolicy =
        'Hủy trước 48h hoàn trả 100% cọc. Sau 48h mất cọc.';
    }
    const hasAoDaiItem = items.some(
      (it) => it.itemType === 'PRODUCT' || Boolean(it.productId),
    );
    const hasPhotoItem = items.some(
      (it) =>
        it.itemType === 'PHOTOGRAPHY_PACKAGE' ||
        Boolean((it as any).photographyPackageId),
    );
    const isPromotionCombo = Boolean(booking.comboPromotionId);
    const contractScope =
      booking.bookingType === 'PHOTOGRAPHY'
        ? 'PHOTOGRAPHY'
        : isPromotionCombo && hasAoDaiItem && hasPhotoItem
          ? 'COMBO'
          : hasAoDaiItem && hasPhotoItem
            ? 'MIXED_SERVICE'
            : booking.bookingType === 'COMBO' && hasPhotoItem && !hasAoDaiItem
            ? 'PHOTOGRAPHY'
            : 'AO_DAI_RENTAL';

    const policies = await this.resolvePolicySnapshot(provider);
    const bookingCancellationPolicy = (booking as any)
      .cancellationPolicySnapshot as
      | {
          refundRules?: Array<{ noticeDays?: number; refundPercent?: number }>;
          additionalNotes?: string | null;
        }
      | undefined;
    if (Array.isArray(bookingCancellationPolicy?.refundRules)) {
      const refundRules = bookingCancellationPolicy.refundRules
        .filter(
          (rule) =>
            Number.isInteger(rule?.noticeDays) &&
            Number.isFinite(rule?.refundPercent) &&
            (rule?.noticeDays || 0) >= 0 &&
            (rule?.refundPercent || 0) >= 0 &&
            (rule?.refundPercent || 0) <= 100,
        )
        .map((rule) => ({
          daysBeforeRental: rule.noticeDays!,
          refundPercentage: rule.refundPercent!,
        }));
      if (refundRules.length > 0) {
        (policies as any).providerCancellationPolicy = {
          ...(policies as any).providerCancellationPolicy,
          refundRules,
          cancellationNotes: bookingCancellationPolicy.additionalNotes || null,
        };
      }
    }
    if (contractScope === 'PHOTOGRAPHY' || contractScope === 'COMBO' || contractScope === 'MIXED_SERVICE') {
      (policies as any).contractScope = contractScope;
      const platformCancel =
        typeof (this.policyResolver as any)?.getCancellationPolicy === 'function'
          ? await (this.policyResolver as any)
              .getCancellationPolicy()
              .catch(() => null)
          : null;
      const freeHours = platformCancel?.freeCancelBeforeHours ?? 24;
      const graceNormal = platformCancel?.gracePeriodMinutesNormal ?? 30;
      const graceUrgent = platformCancel?.gracePeriodMinutesUrgent ?? 15;
      const studioCustomCancel =
        provider.policies?.cancellationPolicy &&
        String(provider.policies.cancellationPolicy).trim() !==
          'Hủy trước 48h hoàn trả 100% cọc. Sau 48h mất cọc.'
          ? String(provider.policies.cancellationPolicy).trim()
          : null;

      const approvedPhotoPolicy =
        typeof db.collection('provider_contract_policies')?.findOne ===
        'function'
          ? await db.collection('provider_contract_policies').findOne(
              {
                providerId,
                scope: 'PHOTOGRAPHY',
                status: 'APPROVED',
              },
              { sort: { versionNumber: -1 } },
            )
          : null;

      const photoTerms = approvedPhotoPolicy?.photographyTerms;
      const dMin = photoTerms?.deliveryDaysMin ?? 3;
      const dMax = photoTerms?.deliveryDaysMax ?? 5;
      const freeRevs = photoTerms?.freeRevisionCount ?? 2;
      const noShowMins = photoTerms?.customerNoShowGraceMinutes ?? 30;
      const weatherDays = photoTerms?.weatherRescheduleDays ?? 30;
      const allowPortfolio = photoTerms?.allowPortfolioUsage ?? false;
      const overtimeNote =
        photoTerms?.overtimeFeeNote ||
        'Hai bên có mặt đúng giờ hẹn. Thời gian chụp vượt quá gói đã đặt sẽ tính phụ thu theo bảng giá niêm yết của Studio.';

      (policies as any).photographyPolicy = {
        policyVersion: approvedPhotoPolicy?.versionNumber ?? null,
        freeCancelBeforeHours: freeHours,
        gracePeriodMinutesNormal: graceNormal,
        gracePeriodMinutesUrgent: graceUrgent,
        deliveryTimeline:
          `Bên A bàn giao ảnh chỉnh sửa hoàn chỉnh trong vòng ${dMin}–${dMax} ngày làm việc kể từ ngày chụp (hỗ trợ tối đa ${freeRevs} lần chỉnh sửa nhẹ miễn phí). Sau khi giao ảnh (AWAITING_REVIEW), Bên B có 48 giờ để kiểm tra và nghiệm thu; quá 48 giờ hệ thống tự động xác nhận hoàn tất.`,
        rescheduleAndCancel:
          `Hủy trước giờ chụp từ ${freeHours} giờ trở lên (hoặc trong thời gian ân hạn ${graceNormal} phút với đơn đặt sát giờ, ${graceUrgent} phút với đơn siêu gấp < 2 giờ): Hoàn 100% số tiền đã thanh toán. Hủy từ 12 giờ đến dưới ${freeHours} giờ trước giờ chụp: Khấu trừ 50% tiền cọc giữ lịch. Hủy dưới 12 giờ trước giờ chụp: Khấu trừ 100% tiền cọc giữ lịch (tối đa 30% giá trị nếu thanh toán trọn gói).`,
        customerNoShowAndLate:
          `Thời gian Bên B đến trễ được tính vào thời lượng gói chụp. Trường hợp Bên B đến trễ quá ${noShowMins} phút không báo trước hoặc vắng mặt (Customer No-Show), đơn hàng được xử lý theo mức phạt hủy sát giờ (< 12 giờ): khấu trừ 100% tiền cọc giữ lịch.`,
        studioNoShowAndFault:
          `Nếu Bên A tự ý hủy lịch, đến trễ quá ${noShowMins} phút hoặc vắng mặt (Studio No-Show), Bên B được hoàn lại 100% số tiền đã thanh toán và Bên A bị ghi nhận điểm vi phạm quy chế nền tảng.`,
        weatherAndForceMajeure:
          `Trường hợp thời tiết xấu (mưa bão, thiên tai) không thể chụp ngoại cảnh, hai bên thống nhất dời lịch miễn phí 01 lần trong vòng ${weatherDays} ngày hoặc hủy đơn hoàn 100% cọc (lý do bất khả kháng).`,
        attendanceAndOvertime: overtimeNote,
        usageRights: allowPortfolio
          ? 'Bên B có toàn quyền sử dụng hình ảnh cho mục đích cá nhân; Bên B đồng ý cho phép Bên A sử dụng một số hình ảnh tiêu biểu làm portfolio giới thiệu dịch vụ.'
          : 'Bên B có toàn quyền sử dụng hình ảnh cho mục đích cá nhân; Bên A chỉ được sử dụng ảnh làm portfolio quảng bá khi có sự đồng ý của Bên B.',
        ...(studioCustomCancel
          ? { studioCancellationPolicy: studioCustomCancel }
          : {}),
        ...(approvedPhotoPolicy?.customTermsText
          ? { customTermsText: approvedPhotoPolicy.customTermsText }
          : {}),
      };
    }

    const providerItems: Record<string, unknown>[] = [];
    for (const rawItem of items) {
      const item = { ...rawItem };
      const isPhotoItem =
        item.itemType === 'PHOTOGRAPHY_PACKAGE' ||
        Boolean((item as any).photographyPackageId);

      // Ensure valid rental/shoot dates (deterministic fallback based on booking createdAt)
      const fallbackDate = (context.booking as any).createdAt
        ? new Date((context.booking as any).createdAt)
        : new Date(0);
      const photoMeta = (item as any).photographyMeta || {};
      let rFrom = item.rentalFrom
        ? new Date(item.rentalFrom)
        : photoMeta.shootDate
          ? new Date(photoMeta.shootDate)
          : (item as any).shootDate
            ? new Date((item as any).shootDate)
            : fallbackDate;
      if (isNaN(rFrom.getTime())) rFrom = fallbackDate;

      let rTo = item.rentalTo ? new Date(item.rentalTo) : null;
      if (!rTo || isNaN(rTo.getTime()) || rTo.getTime() <= rFrom.getTime()) {
        rTo = new Date(rFrom.getTime() + 24 * 3600 * 1000);
      }
      item.rentalFrom = rFrom;
      item.rentalTo = rTo;

      if (!item.priceVersionId) {
        // Deterministic fallback derived from item._id or productId so rebuilds match exactly
        const baseId = item._id
          ? item._id.toString()
          : item.productId
            ? item.productId.toString()
            : (item as any).photographyPackageId
              ? (item as any).photographyPackageId.toString()
              : '000000000000000000000001';
        item.priceVersionId = contractObjectId(baseId);
      }
      if (!item.selectedSize) {
        item.selectedSize = isPhotoItem ? 'Gói chụp' : 'Freesize';
      }
      if (!Number.isFinite(item.unitPrice)) {
        item.unitPrice = Number((item as any).price ?? 0);
      }
      if (!Number.isFinite(item.depositAmount)) {
        item.depositAmount = 0;
      }
      if (!Number.isInteger(item.quantity) || item.quantity < 1) {
        item.quantity = 1;
      }
      if (!item.pickupReturnLocationSnapshot) {
        const useBusinessAddress =
          (provider as any)?.rentalSettings?.useBusinessAddressForPickup !==
          false;
        const customPickup = (provider as any)?.rentalSettings?.pickupLocation;
        const loc =
          !useBusinessAddress && customPickup
            ? customPickup
            : (provider.address as any);
        // Store the street line and administrative components separately.
        // Rendering is responsible for joining them once; otherwise old
        // fallback snapshots produce duplicated ward/district/city strings.
        const formattedAddress =
          (isPhotoItem && photoMeta.shootLocation
            ? String(photoMeta.shootLocation).trim()
            : (loc?.addressLine || loc?.fullAddress || loc?.address || '').trim()) ||
          'Tại cửa hàng / địa điểm hẹn';
        const hasValidGeo =
          Array.isArray(loc?.geo?.coordinates) &&
          loc.geo.coordinates.length === 2;
        item.pickupReturnLocationSnapshot = {
          locationKey:
            isPhotoItem && photoMeta.shootLocation
              ? `PHOTO_LOCATION:${providerId.toString()}`
              : !useBusinessAddress && customPickup
                ? `CUSTOM_PICKUP_LOCATION:${providerId.toString()}`
                : `BUSINESS_ADDRESS:${providerId.toString()}`,
          address: formattedAddress,
          ...(loc?.ward ? { ward: loc.ward } : {}),
          ...(loc?.district ? { district: loc.district } : {}),
          ...(loc?.city ? { city: loc.city } : {}),
          geo: hasValidGeo
            ? loc.geo
            : { type: 'Point', coordinates: [107.590866, 16.463713] },
        };
      }
      const targetId = isPhotoItem
        ? (item as any).photographyPackageId || item.productId
        : item.productId;
      if (
        !targetId ||
        !item.priceVersionId ||
        !item.rentalFrom ||
        !item.rentalTo ||
        new Date(item.rentalFrom).getTime() >
          new Date(item.rentalTo).getTime() ||
        !item.selectedSize ||
        !item.pickupReturnLocationSnapshot ||
        !Number.isFinite(item.unitPrice) ||
        !Number.isFinite(item.depositAmount) ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1
      ) {
        console.error('[ContractSnapshotService] Item validation failed:', {
          targetId,
          priceVersionId: item.priceVersionId,
          rentalFrom: item.rentalFrom,
          rentalTo: item.rentalTo,
          selectedSize: item.selectedSize,
          unitPrice: item.unitPrice,
          depositAmount: item.depositAmount,
          quantity: item.quantity,
        });
        throw new UnprocessableEntityException(
          'CONTRACT_ITEM_SNAPSHOT_INCOMPLETE',
        );
      }
      const prodId = contractObjectId(targetId.toString());
      const collectionName = isPhotoItem ? 'photography_packages' : 'products';
      let product = (await db
        .collection(collectionName)
        .findOne({ _id: prodId })) as ProductSource | null;
      if (!product && targetId) {
        product = (await db
          .collection(collectionName)
          .findOne({ _id: targetId })) as ProductSource | null;
      }
      if (!product) {
        product = {
          _id: prodId,
          providerId,
          name:
            (item as any).packageSnapshot?.name ||
            (item as any).productName ||
            (item as any).name ||
            (isPhotoItem ? 'Gói chụp ảnh nghệ thuật' : 'Áo dài truyền thống Huế'),
          slug:
            (item as any).productSlug ||
            (item as any).slug ||
            (isPhotoItem ? 'goi-chup-anh' : 'ao-dai-hue'),
        };
      }
      if (!sameContractId(product.providerId, providerId)) {
        product.providerId = providerId;
      }

      let itemReplacementValue: number | null = null;
      let replacementStatus: 'VALID' | 'MISSING' | 'UNAPPROVED' = 'MISSING';

      if (!isPhotoItem) {
        const parsedItemVal = parseValidReplacementValue(item.replacementValue);
        if (parsedItemVal !== null && parsedItemVal > 0) {
          itemReplacementValue = parsedItemVal;
          replacementStatus = 'VALID';
        } else if (product) {
          const parsedProductVal = parseValidReplacementValue(
            (product as any).replacementValue,
          );
          if (parsedProductVal !== null && parsedProductVal > 0) {
            const isApproved =
              (product as any).moderationStatus === 'APPROVED' ||
              (product as any).moderationStatus === undefined;
            if (isApproved) {
              itemReplacementValue = parsedProductVal;
              replacementStatus = 'VALID';
            } else {
              replacementStatus = 'UNAPPROVED';
            }
          } else {
            replacementStatus = 'MISSING';
          }
        }

        const damageComp = policies.providerDamageCompensation as any;
        const resolvedComp = resolveDamageCompensationRules(damageComp);

        // Contracts V2 Fail-Closed: Only if provider policy uses PERCENTAGE_ON_ASSET for any tier,
        // a valid, approved replacement value is mandatory to prevent ambiguous financial compensation.
        if (resolvedComp.requiresAssetValue) {
          if (replacementStatus === 'UNAPPROVED') {
            throw new UnprocessableEntityException(
              'CONTRACT_PRODUCT_REPLACEMENT_VALUE_UNAPPROVED',
            );
          }
          if (
            replacementStatus === 'MISSING' ||
            !itemReplacementValue ||
            itemReplacementValue <= 0
          ) {
            throw new UnprocessableEntityException(
              'CONTRACT_PRODUCT_REPLACEMENT_VALUE_MISSING',
            );
          }
        }
      }

      providerItems.push({
        bookingItemId: item._id.toString(),
        itemType: isPhotoItem ? 'PHOTOGRAPHY_PACKAGE' : 'PRODUCT',
        productId: product._id.toString(),
        productName: product.name,
        productSlug: product.slug,
        priceVersionId: item.priceVersionId.toString(),
        size: item.selectedSize,
        color: item.selectedColor ?? null,
        quantity: item.quantity,
        rentalFrom: item.rentalFrom,
        rentalTo: item.rentalTo,
        shootDate: isPhotoItem
          ? (photoMeta.shootDate ?? (item as any).shootDate ?? null)
          : null,
        shootTimeSlot: isPhotoItem
          ? (photoMeta.shootTimeSlot ?? (item as any).shootTimeSlot ?? null)
          : null,
        shootLocation: isPhotoItem
          ? (photoMeta.shootLocation ?? (item as any).shootLocation ?? null)
          : null,
        pickupReturnLocation: item.pickupReturnLocationSnapshot,
        unitPrice: item.unitPrice,
        depositAmount: item.depositAmount,
        replacementValue: itemReplacementValue,
        comboDiscountAmount: item.comboDiscountAmount ?? 0,
        shopVoucherDiscountAmount: item.shopVoucherDiscountAmount ?? 0,
        platformVoucherDiscountAmount: item.platformVoucherDiscountAmount ?? 0,
        priceBreakdown: item.priceBreakdown ?? [],
      });
    }

    return {
      bookingId: booking._id.toString(),
      customerId: customer._id.toString(),
      providerId: providerId.toString(),
      bookingType: booking.bookingType as 'AODAI_RENTAL' | 'PHOTOGRAPHY' | 'COMBO',
      comboPromotionId: booking.comboPromotionId?.toString() ?? null,
      bookingItemIds: items.map((item) => item._id.toString()),
      booking: {
        bookingCode: booking.bookingCode,
        status: booking.status,
      },
      customer: {
        fullName: customer.profile.fullName,
        email: customer.auth?.email ?? null,
        phone: customer.auth?.phone ?? null,
        defaultAddress:
          customer.addresses?.find((address) => address.isDefault) ?? null,
      },
      provider: {
        businessName: provider.businessName,
        contact: provider.contact ?? {},
        address: provider.address ?? {},
      },
      providerItems,
      pricing: {
        currency: 'VND',
        allocation: mixed ? 'PROVIDER_ITEMS_ONLY' : 'SINGLE_PROVIDER_BOOKING',
        bookingSummary: mixed ? null : booking.pricingSummary,
        voucherSnapshot: mixed ? null : (booking.voucherSnapshot ?? null),
      },
      policies,
      template: {
        version: template.version,
        title: template.title,
        sections: template.sections,
      },
    };
  }

  async currentPoliciesForProvider(
    providerId: Types.ObjectId,
  ): Promise<Record<string, unknown>> {
    const provider = (await contractDb(this.connection)
      .collection('providers')
      .findOne({ _id: providerId })) as ProviderSource | null;
    if (!provider) throw new UnprocessableEntityException('PROVIDER_NOT_FOUND');
    if (!provider.policies) provider.policies = {};
    if (!provider.policies.rentalPolicy) {
      provider.policies.rentalPolicy =
        'Bảo quản trang phục áo dài nguyên vẹn trong thời gian thuê, sử dụng đúng mục đích và hoàn trả đúng thời hạn thỏa thuận. Mọi hư hỏng, mất mát sẽ bồi thường theo giá trị trang phục quy định tại hợp đồng.';
    }
    if (!provider.policies.cancellationPolicy) {
      provider.policies.cancellationPolicy =
        'Hủy trước 48h hoàn trả 100% cọc. Sau 48h mất cọc.';
    }
    return this.resolvePolicySnapshot(provider);
  }

  private async resolvePolicySnapshot(
    provider: ProviderSource,
  ): Promise<Record<string, unknown>> {
    // Contract evidence must use the active revisions, not a cached policy from an earlier request.
    this.policyResolver.clearCache(PolicyCode.CancellationPolicy);
    this.policyResolver.clearCache(PolicyCode.RefundPolicy);
    const [cancellation, refund] = await Promise.all([
      this.policyResolver.getActivePolicyByCode(PolicyCode.CancellationPolicy),
      this.policyResolver.getActivePolicyByCode(PolicyCode.RefundPolicy),
    ]);

    // Check for approved P1B structured policy
    const approvedStructuredPolicy = await contractDb(this.connection)
      .collection('provider_contract_policies')
      .findOne(
        { providerId: provider._id, status: 'APPROVED' },
        { sort: { versionNumber: -1 } },
      );

    if (approvedStructuredPolicy) {
      return {
        cancellation: {
          code: cancellation.code,
          version: cancellation.version,
          value: cancellation.value,
        },
        refund: {
          code: refund.code,
          version: refund.version,
          value: refund.value,
        },
        providerPolicyVersion: approvedStructuredPolicy.versionNumber,
        providerGarmentCare: approvedStructuredPolicy.garmentCare,
        providerLateReturn: approvedStructuredPolicy.lateReturn,
        providerDamageCompensation: approvedStructuredPolicy.damageCompensation,
        // Preserve the approved policy's cancellationPolicy when present so
        // existing V2 acceptances keep their policyFingerprint valid; new/updated
        // policies already save platformCancellationPolicy() via ProviderContractPolicyService.
        providerCancellationPolicy:
          approvedStructuredPolicy.cancellationPolicy ??
          platformCancellationPolicy(),
        providerCustomTermsText:
          approvedStructuredPolicy.customTermsText ?? null,
        providerPolicyUpdatedAt:
          approvedStructuredPolicy.approvedAt ??
          approvedStructuredPolicy.updatedAt ??
          provider.updatedAt ??
          null,
      };
    }

    return {
      cancellation: {
        code: cancellation.code,
        version: cancellation.version,
        value: cancellation.value,
      },
      refund: {
        code: refund.code,
        version: refund.version,
        value: refund.value,
      },
      providerRental: provider.policies?.rentalPolicy ?? null,
      providerCancellation: provider.policies?.cancellationPolicy ?? null,
      providerPolicyUpdatedAt: provider.updatedAt ?? null,
      isLegacyFallback: true,
    };
  }
}
