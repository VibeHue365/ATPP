import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ProductsRepository } from '../repositories/products.repository';
import { InventoryItem } from '../schemas/inventory-item.schema';
import {
  InventoryReservation,
} from '../schemas/inventory-reservation.schema';
import {
  ProviderSchedule,
  ScheduleCapability,
} from '../schemas/provider-schedule.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import {
  InventorySlotLease,
  SlotLeaseStatus,
} from '../../bookings/schemas/inventory-slot-lease.schema';
import { TimeSlotEngineService } from '../../bookings/services/time-slot-engine.service';
import { buildReservationOverlapFilter } from '../../bookings/services/reservation-overlap-filter';
import {
  AodaiScheduleResolverService,
  enumerateVnDateKeys,
  parseClockToMinutes,
  ResolvedDaySchedule,
  resolveAodaiScheduleFromRecords,
  toScheduleDateKey,
  validateRentalAgainstSchedule,
} from './aodai-schedule-resolver.service';

@Injectable()
export class ProductAvailabilityService {
  constructor(
    private readonly products: ProductsRepository,
    @InjectModel(InventoryItem.name)
    private readonly inventory: Model<InventoryItem>,
    @InjectModel(InventoryReservation.name)
    private readonly reservations: Model<InventoryReservation>,
    @InjectModel(ProviderSchedule.name)
    private readonly providerSchedule: Model<ProviderSchedule>,
    @InjectModel(Provider.name) private readonly providerModel: Model<Provider>,
    @InjectModel(InventorySlotLease.name)
    private readonly leaseModel: Model<InventorySlotLease>,
    private readonly timeEngine: TimeSlotEngineService,
    @Optional()
    private readonly scheduleResolver?: AodaiScheduleResolverService,
  ) {}

  async check(
    productIdValue: string,
    sizeValue: string,
    color: string,
    fromValue: string,
    toValue: string,
    quantityValue?: number,
    rentalType = 'DAILY',
    startTime?: string,
    endTime?: string,
  ) {
    if (!Types.ObjectId.isValid(productIdValue) || !sizeValue || !color) {
      throw new BadRequestException('Invalid availability query');
    }

    const parseDateLocal = (str: string) => {
      const parts = str.split('T')[0].split('-').map(Number);
      if (parts.length === 3 && !parts.some(isNaN)) {
        return new Date(parts[0], parts[1] - 1, parts[2]);
      }
      return new Date(str);
    };

    const parsedFrom = parseDateLocal(fromValue);
    const parsedTo = parseDateLocal(toValue);
    if (
      Number.isNaN(parsedFrom.getTime()) ||
      Number.isNaN(parsedTo.getTime()) ||
      parsedTo < parsedFrom
    ) {
      throw new BadRequestException('Invalid rental period');
    }

    const fromKey = toScheduleDateKey(fromValue.includes('T') ? parsedFrom : fromValue);
    const toKey = toScheduleDateKey(toValue.includes('T') ? parsedTo : toValue);
    if (toKey < fromKey) {
      throw new BadRequestException('Invalid rental period');
    }

    if (rentalType === 'HOURLY') {
      if (!startTime || !endTime) {
        throw new BadRequestException('Start and end time are required');
      }
      this.timeEngine.parseAndValidateTimeSlot(`${startTime}-${endTime}`);
      const [sh, sm] = startTime.split(':').map(Number);
      const [eh, em] = endTime.split(':').map(Number);
      if (eh * 60 + em <= sh * 60 + sm) {
        throw new BadRequestException('Invalid hourly rental period');
      }
    }

    const productId = new Types.ObjectId(productIdValue);
    const product = await this.products.findPublicById(productId);
    if (!product) throw new NotFoundException('Product not found');

    const requestedQuantity = Math.max(1, Math.floor(quantityValue || 1));

    // 1. Kiểm tra Lịch làm việc của Provider (ProviderSchedule) dùng chung logic với booking creation
    const providerId = (product.providerId as any)?._id || product.providerId;
    let startDaySchedule: ResolvedDaySchedule | null = null;
    let endDaySchedule: ResolvedDaySchedule | null = null;

    if (providerId) {
      const providerObjId = new Types.ObjectId(providerId.toString());
      const resolved = this.scheduleResolver
        ? await this.scheduleResolver.resolveForProvider(providerObjId)
        : resolveAodaiScheduleFromRecords(
            await this.providerSchedule
              .find({
                providerId: providerObjId,
                $or: [
                  { capability: null },
                  { capability: ScheduleCapability.AodaiRental },
                ],
              })
              .lean()
              .exec(),
          );

      const validation = validateRentalAgainstSchedule(resolved, {
        rentalType: rentalType === 'HOURLY' ? 'HOURLY' : 'DAILY',
        fromDateKey: fromKey,
        toDateKey: rentalType === 'HOURLY' ? fromKey : toKey,
        startTime,
        endTime,
      });

      if (!validation.valid) {
        return {
          available: false,
          availableQuantity: 0,
          requestedQuantity,
          reason: validation.code,
          message: validation.message,
          workingHours: validation.daySchedule?.workingHours ?? [],
          validSlots: validation.daySchedule?.validSlots ?? [],
          pickupTime: validation.daySchedule?.pickupTime ?? null,
          returnTime: validation.daySchedule?.returnTime ?? null,
        };
      }

      startDaySchedule = validation.startDay;
      endDaySchedule = validation.endDay;
    }

    const { year: fy, month: fm, day: fd } = this.timeEngine.parseDateStr(fromKey);
    const { year: ty, month: tm, day: td } = this.timeEngine.parseDateStr(toKey);

    let from: Date;
    let to: Date;

    if (rentalType === 'HOURLY') {
      const [sh, sm] = startTime!.split(':').map(Number);
      const [eh, em] = endTime!.split(':').map(Number);
      from = this.timeEngine.makeVnDate(fy, fm, fd, sh, sm);
      to = this.timeEngine.makeVnDate(fy, fm, fd, eh, em);
    } else {
      const openMin =
        startDaySchedule?.pickupTime !== null && startDaySchedule?.pickupTime !== undefined
          ? (parseClockToMinutes(startDaySchedule.pickupTime) ?? 420)
          : 420;
      const closeMin =
        endDaySchedule?.returnTime !== null && endDaySchedule?.returnTime !== undefined
          ? (parseClockToMinutes(endDaySchedule.returnTime) ?? 1260)
          : 1260;

      from = this.timeEngine.makeVnDate(
        fy,
        fm,
        fd,
        Math.floor(openMin / 60),
        openMin % 60,
      );
      to = this.timeEngine.makeVnDate(
        ty,
        tm,
        td,
        Math.floor(closeMin / 60),
        closeMin % 60,
      );
    }

    // Daily rentals reserve the item through the provider's turnaround day.
    // Checkout already applies this rule; availability must use the same end
    // boundary or the product page can say "available" while checkout rejects
    // the exact same selection.
    let reservationTo = new Date(to);
    if (rentalType !== 'HOURLY') {
      const turnaroundDate = new Date(Date.UTC(ty, tm - 1, td + 1));
      reservationTo = new Date(
        `${turnaroundDate.toISOString().slice(0, 10)}T23:59:59.999+07:00`,
      );
    }

    const size = sizeValue.trim().toUpperCase();
    const normalizedColor = color.trim().toUpperCase();

    // Candidate items query:
    // 1. Condition must not be LOCKED or RETIRED
    // 2. Status: AVAILABLE is always a candidate.
    // 3. Status: CLEANING is a candidate ONLY IF operationalAvailableFrom <= from (turnaround will finish before requested start)
    // 4. MAINTENANCE, LOCKED, RETIRED are strictly excluded.
    const items = await this.inventory
      .find({
        productId,
        size,
        color: normalizedColor,
        conditionStatus: { $nin: ['LOCKED', 'RETIRED'] },
        $or: [
          { status: 'AVAILABLE' },
          {
            status: 'CLEANING',
            operationalAvailableFrom: { $ne: null, $lte: from },
          },
        ],
      } as any)
      .exec();

    if (!items.length) {
      return {
        available: false,
        availableQuantity: 0,
        requestedQuantity,
        message: 'Không có trang phục sẵn sàng cho lịch thuê đã chọn.',
      };
    }

    // Check provider's useSlotLeases feature flag
    const providerDoc = providerId
      ? await this.providerModel
          .findById(providerId)
          .select({ useSlotLeases: 1 })
          .lean()
          .exec()
      : null;
    // Legacy leases are indexed only on the former fixed two-hour grid.
    // Dynamic slots must use the exact reservation-overlap query below.
    const isLegacyLeaseSlot = Boolean(
      startTime && endTime && /^(07|09|11|13|15|17|19):00-(09|11|13|15|17|19|21):00$/.test(`${startTime}-${endTime}`.replace(/\s/g, '')),
    );
    const useSlotLeases = !!providerDoc?.useSlotLeases && isLegacyLeaseSlot;

    let bookedIds = new Set<string>();

    if (useSlotLeases && rentalType === 'HOURLY' && startTime && endTime) {
      const { startSlotIndex, rentalSlotCount } =
        this.timeEngine.parseAndValidateTimeSlot(`${startTime}-${endTime}`);
      const slotIndices = Array.from(
        { length: rentalSlotCount },
        (_, idx) => startSlotIndex + idx,
      );
      const dateStr = this.timeEngine.getVnParts(from).dateStr;
      const now = new Date();

      const busyLeases = await this.leaseModel
        .find({
          inventoryItemId: { $in: items.map((i) => i._id) },
          dateStr,
          slotIndex: { $in: slotIndices },
          $or: [
            { status: SlotLeaseStatus.Confirmed },
            { status: SlotLeaseStatus.Temp, expiresAt: { $gt: now } },
          ],
        })
        .select({ inventoryItemId: 1 })
        .lean()
        .exec();

      bookedIds = new Set(busyLeases.map((l) => l.inventoryItemId.toString()));
    } else {
      // Keep this exactly in sync with booking creation. In particular, an
      // expired temporary reservation must not consume stock, whereas an
      // unexpired one and every confirmed reservation must.
      const booked = await this.reservations
        .find({
          inventoryItemId: { $in: items.map((item) => item._id) },
          ...buildReservationOverlapFilter(
            from,
            reservationTo,
            rentalType === 'HOURLY',
            new Date(),
          ),
        })
        .select({ inventoryItemId: 1 })
        .lean()
        .exec();

      bookedIds = new Set(
        booked.map((item) => item.inventoryItemId.toString()),
      );

      // Daily checkout also blocks confirmed/temporary slot leases (including
      // turnaround days). Mirror that rule here so the product page cannot say
      // "available" while booking creation later rejects the same dates.
      // Older bookings may have active daily/turnaround slot leases even when
      // the provider no longer has useSlotLeases enabled. Checkout blocks
      // those leases, therefore the public availability endpoint must block
      // them too; otherwise a customer can add an invalid range to the cart.
      if (rentalType !== 'HOURLY' && this.leaseModel) {
        const turnaroundDateKey = this.timeEngine.getVnParts(reservationTo).dateStr;
        const dateStrs = enumerateVnDateKeys(fromKey, turnaroundDateKey);
        const now = new Date();
        const busyLeases = await this.leaseModel
          .find({
            inventoryItemId: { $in: items.map((item) => item._id) },
            dateStr: { $in: dateStrs },
            $or: [
              { status: SlotLeaseStatus.Confirmed },
              { status: SlotLeaseStatus.Temp, expiresAt: { $gt: now } },
            ],
          })
          .select({ inventoryItemId: 1 })
          .lean()
          .exec();
        for (const lease of busyLeases)
          bookedIds.add(lease.inventoryItemId.toString());
      }
    }

    const availableQuantity = items.filter(
      (item) => !bookedIds.has(item._id.toString()),
    ).length;

    return {
      available: availableQuantity >= requestedQuantity,
      availableQuantity,
      requestedQuantity,
      message:
        availableQuantity >= requestedQuantity
          ? undefined
          : 'Không đủ số lượng cho lịch thuê đã chọn.',
      ...(startDaySchedule
        ? {
            workingHours: startDaySchedule.workingHours,
            validSlots: startDaySchedule.validSlots,
            pickupTime: startDaySchedule.pickupTime,
            returnTime: endDaySchedule?.returnTime ?? startDaySchedule.returnTime,
          }
        : {}),
    };
  }

  async getSummary(
    productIdValue: string,
    fromValue: string,
    toValue: string,
    sizeFilter?: string,
    colorFilter?: string,
  ) {
    if (!Types.ObjectId.isValid(productIdValue)) {
      throw new BadRequestException('Invalid product id');
    }
    const productId = new Types.ObjectId(productIdValue);
    const product = await this.products.findPublicById(productId);
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const invQuery: Record<string, any> = {
      productId,
      conditionStatus: { $nin: ['LOCKED', 'RETIRED'] },
    };
    if (sizeFilter?.trim()) {
      invQuery.size = sizeFilter.trim().toUpperCase();
    }
    if (colorFilter?.trim()) {
      invQuery.color = colorFilter.trim().toUpperCase();
    }

    const rawItems = await this.inventory
      .find(invQuery)
      .select({ size: 1, color: 1 })
      .lean()
      .exec();

    if (!rawItems.length) {
      return {
        status: 'NO_INVENTORY',
        available: false,
        productId: productIdValue,
        productName: product.name,
        rentalFrom: fromValue,
        rentalTo: toValue,
        variants: [],
        message: 'Sản phẩm hiện chưa có dữ liệu tồn kho trên hệ thống.',
      };
    }

    const pairMap = new Map<string, { size: string; color: string }>();
    for (const item of rawItems) {
      const s = String(item.size || '').trim().toUpperCase();
      const c = String(item.color || '').trim().toUpperCase();
      if (s && c) {
        pairMap.set(`${s}::${c}`, { size: s, color: c });
      }
    }

    const checked = await Promise.all(
      Array.from(pairMap.values()).map(async (pair) => {
        const res = await this.check(
          productIdValue,
          pair.size,
          pair.color,
          fromValue,
          toValue,
          1,
          'DAILY',
        );
        return { pair, res };
      }),
    );

    const noSched = checked.find(
      ({ res }) => (res as any).reason === 'NO_SCHEDULE',
    );
    if (noSched) {
      return {
        status: 'NO_SCHEDULE',
        available: false,
        productId: productIdValue,
        productName: product.name,
        rentalFrom: fromValue,
        rentalTo: toValue,
        variants: [],
        message:
          (noSched.res as any).message ||
          'Nhà cung cấp chưa thiết lập lịch làm việc.',
      };
    }

    const variants = checked.map(({ pair, res }) => ({
      size: pair.size,
      color: pair.color,
      available: res.available,
      availableQuantity: res.availableQuantity,
      reason: (res as any).reason,
    }));

    const anyAvailable = variants.some((v) => v.available);
    return {
      status: anyAvailable ? 'AVAILABLE' : 'UNAVAILABLE',
      available: anyAvailable,
      productId: productIdValue,
      productName: product.name,
      rentalFrom: fromValue,
      rentalTo: toValue,
      variants,
    };
  }
}
