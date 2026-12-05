import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import { Booking, BookingStatus, BookingType } from '../schemas/booking.schema';
import { BookingItem, BookingItemType } from '../schemas/booking-item.schema';
import { RentalEvidenceUpload } from '../schemas/rental-evidence-upload.schema';
import {
  FulfillmentEvidence,
  RentalActorSnapshot,
  RentalInventoryStatus,
  RentalFulfillmentStatus,
  RentalIssueStatus,
} from '../schemas/rental-fulfillment.types';
import { Provider } from '../../providers/schemas/provider.schema';
import {
  ProviderSchedule,
  ScheduleType,
  ScheduleCapability,
} from '../../products/schemas/provider-schedule.schema';
import { PaymentsService } from '../../payments/services/payments.service';
import { RentalFulfillmentService } from './rental-fulfillment.service';
import { RentalDepositRefundCoordinatorService } from './rental-deposit-refund-coordinator.service';
import { InventorySlotLeaseService } from './inventory-slot-lease.service';
import {
  ShopScheduleConfig,
  TimeSlotEngineService,
} from './time-slot-engine.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { NotificationType } from '../../notifications/schemas/notification.schema';
import { RentalOverdueDominoService } from './rental-overdue-domino.service';
import { IdentityService } from '../../identity/services/identity.service';
import { IdentityAuditService } from '../../identity/services/identity-audit.service';
import { IdentityAuditAction } from '../../identity/schemas/identity-audit-log.schema';
import { IdentityPurpose } from '../../identity/schemas/identity-document.schema';
import {
  assertRentalEvidenceUploadWindow,
  RENTAL_EVIDENCE_DISPUTE_RETENTION_MS,
  RENTAL_EVIDENCE_RETENTION_MS,
  RENTAL_EVIDENCE_UNATTACHED_TTL_MS,
} from './rental-evidence-policy';

const TERMINAL_NORMAL_EVIDENCE_STATUSES = new Set<string>([
  BookingStatus.Completed,
  BookingStatus.Refunded,
  BookingStatus.PartiallyRefunded,
  BookingStatus.Cancelled,
]);

interface RentalItemAccess {
  bookingId: Types.ObjectId;
  itemId: Types.ObjectId;
  actor: RentalActorSnapshot;
  fulfillmentStatus: RentalFulfillmentStatus;
  bookingStatus: BookingStatus;
  uploadPurpose?: 'PICKUP' | 'RETURN';
  pickupDueAt?: Date | null;
  returnDueAt?: Date | null;
}

@Injectable()
export class RentalFulfillmentWorkflowService {
  constructor(
    @InjectModel(Booking.name) private readonly bookingModel: Model<Booking>,
    @InjectModel(BookingItem.name)
    private readonly bookingItemModel: Model<BookingItem>,
    @InjectModel(Provider.name) private readonly providerModel: Model<Provider>,
    @InjectModel(RentalEvidenceUpload.name)
    private readonly evidenceUploadModel: Model<RentalEvidenceUpload>,
    private readonly rentalFulfillment: RentalFulfillmentService,
    private readonly rentalDepositRefundCoordinator: RentalDepositRefundCoordinatorService,
    private readonly paymentsService: PaymentsService,
    @Optional()
    private readonly slotLeaseService?: InventorySlotLeaseService,
    @Optional()
    private readonly timeEngineService?: TimeSlotEngineService,
    @Optional()
    @InjectModel(ProviderSchedule.name)
    private readonly providerScheduleModel?: Model<ProviderSchedule>,
    @Optional()
    private readonly notificationsService?: NotificationsService,
    @Optional()
    @Inject(forwardRef(() => RentalOverdueDominoService))
    private readonly overdueDominoService?: RentalOverdueDominoService,
    @Optional()
    private readonly identityService?: IdentityService,
    @Optional()
    private readonly identityAudit?: IdentityAuditService,
  ) {}

  private async getProviderScheduleConfig(
    providerId: Types.ObjectId,
  ): Promise<ShopScheduleConfig | undefined> {
    if (!this.providerScheduleModel) return undefined;
    try {
      const schedules = await this.providerScheduleModel
        .find({
          providerId,
          $or: [
            { capability: null },
            { capability: ScheduleCapability.AodaiRental },
          ],
        })
        .lean()
        .exec();

      if (!schedules || schedules.length === 0) return undefined;

      const recurringSchedules = schedules.filter(
        (s) =>
          s.scheduleType === ScheduleType.Recurring &&
          typeof s.dayOfWeek === 'number',
      );
      let weeklyOffDays: number[] | undefined = undefined;
      if (recurringSchedules.length > 0) {
        const workingDays = new Set(
          recurringSchedules.map((s) => s.dayOfWeek as number),
        );
        weeklyOffDays = [0, 1, 2, 3, 4, 5, 6].filter(
          (d) => !workingDays.has(d),
        );
      }

      const offDays: string[] = [];
      for (const s of schedules) {
        if (
          s.scheduleType === ScheduleType.SpecificDate &&
          Array.isArray(s.offDays)
        ) {
          for (const d of s.offDays) {
            const dateStr = new Date(d).toLocaleDateString('en-CA', {
              timeZone: 'Asia/Ho_Chi_Minh',
            });
            offDays.push(dateStr);
          }
        }
      }

      return {
        weeklyOffDays,
        offDays: offDays.length > 0 ? offDays : undefined,
      };
    } catch {
      return undefined;
    }
  }

  async markReady(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    note?: string,
  ) {
    const access = await this.requireProviderOrAdmin(bookingId, itemId, user);
    this.requireOperationalBooking(access.bookingStatus, 'chuẩn bị áo dài');
    const updated = await this.rentalFulfillment.markReady({
      itemId: access.itemId.toString(),
      actor: access.actor,
      note,
    });
    // Note: Do NOT release turnaround leases in markReady (which is only READY_FOR_PICKUP before customer pickup)
    await this.syncBookingProgress(access.bookingId, access.actor);
    return updated;
  }

  async markPickedUp(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    input: { fileIds: string[]; note?: string; conditionNote?: string },
  ) {
    const access = await this.requireProviderOrAdmin(bookingId, itemId, user);
    this.requireOperationalBooking(access.bookingStatus, 'bàn giao áo dài');
    const currentItem = await this.bookingItemModel
      .findById(access.itemId)
      .select({
        'rentalFulfillment.status': 1,
        'rentalFulfillment.pickupEvidence': 1,
      })
      .lean()
      .exec();
    if (currentItem?.rentalFulfillment?.pickupEvidence?.files?.length) {
      throw new ConflictException(
        'Shop đã gửi ảnh bàn giao cho áo dài này. Vui lòng chờ khách xác nhận nhận áo.',
      );
    }
    const evidence = await this.resolveEvidence(access, user, input, 'PICKUP');
    // Uploading the provider's evidence is not a customer pickup.  Keep the
    // item READY_FOR_PICKUP until the customer has reviewed these private
    // photos and explicitly confirms receipt.
    const updated = await this.rentalFulfillment.submitPickupEvidence({
      itemId: access.itemId.toString(),
      actor: access.actor,
      evidence,
      note: input.note,
      conditionNote: input.conditionNote,
    });
    await this.emitBookingRefresh(access.bookingId);
    return updated;
  }

  async markReturned(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    input: { fileIds?: string[]; note?: string; conditionNote?: string },
  ) {
    const access = await this.requireProviderOrAdmin(bookingId, itemId, user);
    this.requireOperationalBooking(access.bookingStatus, 'nhận lại áo dài');
    // Customer-return evidence already exists. Shop evidence is required only
    // if the shop later submits an incident/compensation request.
    const evidence = await this.resolveEvidence(
      access,
      user,
      input,
      'RETURN',
      true,
    );
    const updated = await this.rentalFulfillment.markReturned({
      itemId: access.itemId.toString(),
      actor: access.actor,
      evidence,
      note: input.note,
      conditionNote: input.conditionNote,
    });

    // markReturned chỉ chuyển hiện vật sang trạng thái chờ kiểm tra (ReturnedPendingInspection).
    // Tuyệt đối KHÔNG tự chuyển sang CLEANING và KHÔNG gọi refund coordinator trước khi shop kiểm tra.
    // Kể cả đơn quá hạn cũng phải chờ Shop xác nhận "Không có sự cố (Hoàn cọc)" hoặc "Yêu cầu đền bù".
    await this.syncBookingProgress(access.bookingId, access.actor);
    return updated;
  }

  async confirmNoIncident(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    note?: string,
  ) {
    const access = await this.requireProviderOrAdmin(bookingId, itemId, user);
    this.requireOperationalBooking(
      access.bookingStatus,
      'xác nhận không có sự cố',
    );
    const updated = await this.rentalFulfillment.confirmNoIncident({
      itemId: access.itemId.toString(),
      actor: access.actor,
      note,
    });

    // Nếu đơn từng quá hạn: thực hiện đối soát phí phạt quá hạn + hoàn cọc dư + cộng ví/quyết toán Shop tại bước xác nhận không có sự cố này
    if (this.overdueDominoService) {
      const settledOverdue =
        await this.overdueDominoService.settleIfFullyReturned(
          access.bookingId.toString(),
        );
      if (settledOverdue) return updated;
    }

    // Sau khi xác nhận không có sự cố, chuyển hiện vật sang CLEANING và gán operationalAvailableFrom
    const item = await this.bookingItemModel
      .findById(access.itemId)
      .lean()
      .exec();
    const actualReturnedAt = new Date();
    const contractualRentalTo = (item as any)?.rentalTo || actualReturnedAt;
    const turnaroundSlotsCount = Number(
      (item as any)?.rentalFulfillment?.turnaroundSlotsSnapshot ?? 1,
    );
    const scheduleConfig = (item as any)?.providerId
      ? await this.getProviderScheduleConfig((item as any).providerId)
      : undefined;
    const availableFrom = this.timeEngineService
      ? this.timeEngineService.calculateReturnAvailableFrom(
          contractualRentalTo,
          actualReturnedAt,
          turnaroundSlotsCount,
          scheduleConfig,
        )
      : actualReturnedAt;

    const inventoryModel = this.bookingItemModel.db.model('InventoryItem');
    const reservationModel = this.bookingItemModel.db.model(
      'InventoryReservation',
    );
    const reservations = await reservationModel
      .find({ bookingItemId: access.itemId })
      .select({ inventoryItemId: 1 })
      .lean()
      .exec();
    const inventoryItemIds = (reservations as any[])
      .map((r) => r.inventoryItemId)
      .filter(Boolean);
    if (inventoryItemIds.length === 0 && (item as any)?.inventoryItemId) {
      inventoryItemIds.push((item as any).inventoryItemId);
    }
    for (const invId of inventoryItemIds) {
      await inventoryModel
        .updateOne(
          {
            _id: invId,
            status: { $ne: 'MAINTENANCE' },
            conditionStatus: { $nin: ['LOCKED', 'RETIRED', 'MINOR_DAMAGE'] },
          },
          {
            $set: {
              status: 'CLEANING',
              operationalAvailableFrom: availableFrom,
              activeTurnaroundBookingItemId: access.itemId,
            },
          },
        )
        .exec();
    }
    if (this.slotLeaseService && (item as any)?.slotLeaseRequired) {
      await this.slotLeaseService.reconcileTurnaroundLeases(
        access.itemId,
        availableFrom,
      );
    }

    await reservationModel
      .updateMany(
        {
          bookingItemId: access.itemId,
          status: { $in: ['CONFIRMED', 'TEMP_RESERVED'] },
        },
        { $set: { status: 'COMPLETED' } },
      )
      .exec();

    await this.rentalDepositRefundCoordinator.coordinate(
      access.bookingId.toString(),
    );
    await this.syncBookingProgress(access.bookingId, access.actor);
    return updated;
  }

  async requestCustomerReturn(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    input: { fileIds?: string[]; evidencePhotos?: string[]; note?: string },
  ) {
    const access = await this.requireCustomerOrAdmin(bookingId, itemId, user);
    this.requireOperationalBooking(access.bookingStatus, 'yêu cầu trả áo dài');
    const evidence = await this.resolveEvidence(access, user, input, 'RETURN');
    const updated = await this.rentalFulfillment.requestCustomerReturn({
      itemId: access.itemId.toString(),
      actor: access.actor,
      evidence,
      note: input.note,
    });
    await this.syncBookingProgress(access.bookingId, access.actor);
    return updated;
  }

  async markCleaningCompleted(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    note?: string,
  ) {
    const access = await this.requireProviderOrAdmin(bookingId, itemId, user);
    if (
      ![
        RentalFulfillmentStatus.Returned,
        RentalFulfillmentStatus.Completed,
      ].includes(access.fulfillmentStatus)
    ) {
      throw new ConflictException(
        'Chỉ có thể xác nhận hoàn tất giặt ủi sau khi đã nhận lại đồ (Returned).',
      );
    }

    const item = await this.bookingItemModel
      .findById(access.itemId)
      .lean()
      .exec();
    const issueStatus = (item as any)?.rentalFulfillment?.issueStatus;
    if (
      issueStatus &&
      issueStatus !== RentalIssueStatus.None &&
      issueStatus !== RentalIssueStatus.Resolved
    ) {
      throw new ConflictException(
        'Không thể hoàn tất giặt ủi khi sự cố chưa được giải quyết.',
      );
    }

    const inventoryModel = this.bookingItemModel.db.model('InventoryItem');
    const reservationModel = this.bookingItemModel.db.model(
      'InventoryReservation',
    );
    const reservations = await reservationModel
      .find({ bookingItemId: access.itemId })
      .select({ inventoryItemId: 1 })
      .lean()
      .exec();
    const inventoryItemIds = (reservations as any[])
      .map((r) => r.inventoryItemId)
      .filter(Boolean);
    if (inventoryItemIds.length === 0 && (item as any)?.inventoryItemId) {
      inventoryItemIds.push((item as any).inventoryItemId);
    }

    if (inventoryItemIds.length === 0) {
      throw new ConflictException(
        'Không tìm thấy hiện vật kho tương ứng với đơn thuê này.',
      );
    }

    const items = await inventoryModel
      .find({ _id: { $in: inventoryItemIds } })
      .lean()
      .exec();
    const hasBlockedStatus = items.some(
      (it: any) =>
        it.status === 'MAINTENANCE' ||
        ['RETIRED', 'LOCKED', 'MINOR_DAMAGE'].includes(it.conditionStatus),
    );
    if (hasBlockedStatus) {
      throw new ConflictException(
        'Hiện vật đang ở trạng thái bảo trì, hư hại hoặc đã ngừng cho thuê, không thể mở kho hoặc hoàn tất giặt ủi.',
      );
    }

    const updateResult = await inventoryModel
      .updateMany(
        {
          _id: { $in: inventoryItemIds },
          status: 'CLEANING',
          conditionStatus: { $nin: ['RETIRED', 'LOCKED', 'MINOR_DAMAGE'] },
        },
        {
          $set: {
            status: 'AVAILABLE',
            operationalAvailableFrom: null,
            activeTurnaroundBookingItemId: null,
          },
        },
      )
      .exec();

    if (updateResult.modifiedCount === 0) {
      throw new ConflictException(
        'Hiện vật không ở trạng thái đang giặt ủi (CLEANING), hoặc thao tác hoàn tất giặt ủi đã được xác nhận trước đó.',
      );
    }

    if (this.slotLeaseService) {
      await this.slotLeaseService.reconcileTurnaroundLeases(
        access.itemId,
        new Date(),
      );
    }
    await this.bookingItemModel
      .updateOne(
        { _id: access.itemId },
        {
          $set: {
            'rentalFulfillment.status': RentalFulfillmentStatus.Completed,
            'rentalFulfillment.completedAt': new Date(),
            'rentalFulfillment.inventoryStatus':
              RentalInventoryStatus.Available,
          },
          $push: {
            'rentalFulfillment.history': {
              action: 'CLEANING_COMPLETED',
              actor: access.actor,
              occurredAt: new Date(),
              note:
                note?.trim() ||
                'Giặt ủi hoàn tất sớm, trang phục sẵn sàng phục vụ',
            },
          },
        },
      )
      .exec();
    await this.syncBookingProgress(access.bookingId, access.actor);
    return {
      message: 'Xác nhận hoàn tất giặt ủi thành công',
      itemId: access.itemId.toString(),
    };
  }

  async proposeCharge(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    input: {
      chargeType: 'lateFee' | 'damageFee' | 'compensationAmount';
      amount: number;
      reason: string;
      note?: string;
    },
  ) {
    const access = await this.requireProviderOrAdmin(bookingId, itemId, user);
    if (access.actor.role !== 'PROVIDER')
      throw new ForbiddenException(
        'Chỉ shop sở hữu áo dài mới được đề xuất phí.',
      );
    return this.rentalFulfillment.proposeCharge({
      itemId: access.itemId.toString(),
      actor: access.actor,
      ...input,
    });
  }

  async reviewCharge(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    chargeType: 'lateFee' | 'damageFee' | 'compensationAmount',
    approved: boolean,
    note?: string,
  ) {
    if (!['lateFee', 'damageFee', 'compensationAmount'].includes(chargeType)) {
      throw new BadRequestException('Loại phí không hợp lệ.');
    }
    const access = await this.requireAdmin(bookingId, itemId, user);
    return this.rentalFulfillment.reviewCharge({
      itemId: access.itemId.toString(),
      actor: access.actor,
      chargeType,
      approved,
      note,
    });
  }

  async settleDeposit(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    input: {
      deductAmount: number;
      inventoryStatus: RentalInventoryStatus;
      note?: string;
    },
  ) {
    const access = await this.requireAdmin(bookingId, itemId, user);
    const updated = await this.rentalFulfillment.settleDeposit({
      itemId: access.itemId.toString(),
      actor: access.actor,
      ...input,
    });
    await this.syncPhysicalInventoryAtSettlement(updated as any);
    await this.rentalDepositRefundCoordinator.coordinate(bookingId);
    return updated;
  }
  async markCompleted(
    bookingId: string,
    itemId: string,
    user: AuthUser,
    inventoryStatus: RentalInventoryStatus,
    note?: string,
  ) {
    const access = await this.requireProviderOrAdmin(bookingId, itemId, user);
    const updated = await this.rentalFulfillment.markCompleted(
      { itemId: access.itemId.toString(), actor: access.actor, note },
      inventoryStatus,
    );
    if (
      this.slotLeaseService &&
      inventoryStatus === RentalInventoryStatus.Available
    ) {
      await this.slotLeaseService.reconcileTurnaroundLeases(
        access.itemId,
        new Date(),
      );
    }
    await this.syncBookingProgress(access.bookingId, access.actor);
    const reservationModel = this.bookingItemModel.db.model(
      'InventoryReservation',
    );
    await reservationModel
      .updateMany(
        {
          bookingItemId: access.itemId,
          status: { $in: ['CONFIRMED', 'TEMP_RESERVED'] },
        },
        { $set: { status: 'COMPLETED' } },
      )
      .exec();

    await this.rentalDepositRefundCoordinator.coordinate(
      access.bookingId.toString(),
    );
    return updated;
  }

  async authorizeEvidenceUpload(
    bookingId: string,
    itemId: string,
    user: AuthUser,
  ): Promise<RentalItemAccess> {
    const access = await this.requireProviderOrAdmin(bookingId, itemId, user);
    if (
      ![
        RentalFulfillmentStatus.ReadyForPickup,
        RentalFulfillmentStatus.PickedUp,
      ].includes(access.fulfillmentStatus)
    ) {
      throw new BadRequestException(
        'Chỉ có thể tải ảnh evidence ở bước giao hoặc nhận lại áo dài.',
      );
    }
    this.requireOperationalBooking(access.bookingStatus, 'tải evidence áo dài');
    const uploadPurpose = access.fulfillmentStatus === RentalFulfillmentStatus.ReadyForPickup ? 'PICKUP' : 'RETURN';
    assertRentalEvidenceUploadWindow({
      purpose: uploadPurpose,
      dueAt: uploadPurpose === 'PICKUP' ? access.pickupDueAt : access.returnDueAt,
      isAdmin: access.actor.role === 'ADMIN',
    });
    return { ...access, uploadPurpose };
  }

  async registerEvidenceUpload(
    access: RentalItemAccess,
    user: AuthUser,
    file: {
      fileId: string;
      bucket: string;
      storageKey: string;
      mimeType: string;
    },
  ) {
    await this.evidenceUploadModel.create({
      fileId: file.fileId,
      bookingId: access.bookingId,
      bookingItemId: access.itemId,
      uploadedBy: new Types.ObjectId(user.sub),
      bucket: file.bucket,
      storageKey: file.storageKey,
      mimeType: file.mimeType,
      expiresAt: new Date(Date.now() + RENTAL_EVIDENCE_UNATTACHED_TTL_MS),
    });
    return { fileId: file.fileId, type: 'IMAGE' as const };
  }

  async getEvidenceForViewing(
    bookingId: string,
    itemId: string,
    fileId: string,
    user: AuthUser,
  ) {
    const access = await this.requireAuthorizedViewer(bookingId, itemId, user);
    const now = new Date();
    const evidence = await this.evidenceUploadModel
      .findOne({
        fileId,
        bookingId: access.bookingId,
        bookingItemId: access.itemId,
      })
      .lean()
      .exec();
    if (!evidence) {
      throw new NotFoundException('Không tìm thấy ảnh bằng chứng.');
    }
    if (!(evidence as any).consumedAt) {
      const expiresAtMs = (evidence as any).expiresAt
        ? new Date((evidence as any).expiresAt).getTime()
        : NaN;
      if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) {
        throw new NotFoundException('Không tìm thấy ảnh bằng chứng.');
      }
      return evidence;
    }

    const retentionPolicy = await this.resolveBookingEvidenceRetention(
      access.bookingId,
      access.bookingStatus,
    );
    if (
      !this.isConsumedEvidenceWithinRetention(
        (evidence as any).consumedAt,
        retentionPolicy,
        now,
      )
    ) {
      throw new NotFoundException('Không tìm thấy ảnh bằng chứng.');
    }
    return evidence;
  }

  /** Return non-sensitive evidence metadata so provider/customer UIs can
   * reconcile a handover after the booking list was refreshed. */
  async getEvidenceSummary(bookingId: string, itemId: string, user: AuthUser) {
    const access = await this.requireAuthorizedViewer(bookingId, itemId, user);
    const now = new Date();
    const uploads = await this.evidenceUploadModel
      .find({
        bookingId: access.bookingId,
        bookingItemId: access.itemId,
        consumedFor: { $in: ['PICKUP', 'RETURN'] },
        consumedAt: { $ne: null },
      })
      .select('fileId mimeType createdAt consumedFor consumedAt')
      .sort({ createdAt: 1 })
      .lean()
      .exec();
    const retentionPolicy =
      uploads.length > 0
        ? await this.resolveBookingEvidenceRetention(
            access.bookingId,
            access.bookingStatus,
          )
        : null;
    const retainedUploads = retentionPolicy
      ? (uploads as any[]).filter((upload) =>
          this.isConsumedEvidenceWithinRetention(
            upload.consumedAt,
            retentionPolicy,
            now,
          ),
        )
      : [];
    return {
      pickup: retainedUploads
        .filter((upload: any) => upload.consumedFor === 'PICKUP')
        .map((upload: any) => ({
          fileId: upload.fileId,
          type: 'IMAGE',
          uploadedAt: upload.createdAt,
        })),
      return: retainedUploads
        .filter((upload: any) => upload.consumedFor === 'RETURN')
        .map((upload: any) => ({
          fileId: upload.fileId,
          type: 'IMAGE',
          uploadedAt: upload.createdAt,
        })),
    };
  }

  private getOptionalEvidenceModel(name: string): any {
    const fromEvidenceDb = (this.evidenceUploadModel as any).db?.model;
    if (typeof fromEvidenceDb === 'function') {
      try {
        return fromEvidenceDb.call((this.evidenceUploadModel as any).db, name);
      } catch {
        // Fallback to bookingModel db below
      }
    }
    const fromBookingDb = (this.bookingModel as any).db?.model;
    if (typeof fromBookingDb === 'function') {
      try {
        return fromBookingDb.call((this.bookingModel as any).db, name);
      } catch {
        return null;
      }
    }
    return null;
  }

  private async resolveBookingEvidenceRetention(
    bookingId: Types.ObjectId,
    bookingStatus: BookingStatus,
  ): Promise<{
    alwaysViewable: boolean;
    anchorMs: number | null;
    retentionMs: number;
  }> {
    if (
      !TERMINAL_NORMAL_EVIDENCE_STATUSES.has(
        String(bookingStatus || '').toUpperCase(),
      )
    ) {
      return {
        alwaysViewable: true,
        anchorMs: null,
        retentionMs: RENTAL_EVIDENCE_RETENTION_MS,
      };
    }

    const booking: any = await this.bookingModel
      .findById(bookingId)
      .select('status completedAt updatedAt disputeResult')
      .lean()
      .exec();

    if (
      !booking ||
      !TERMINAL_NORMAL_EVIDENCE_STATUSES.has(
        String(booking.status || '').toUpperCase(),
      )
    ) {
      return {
        alwaysViewable: true,
        anchorMs: null,
        retentionMs: RENTAL_EVIDENCE_RETENTION_MS,
      };
    }

    const incidentModel = this.getOptionalEvidenceModel('IncidentReport');
    const disputeModel = this.getOptionalEvidenceModel('Dispute');
    const [unresolvedIncident, unresolvedDispute, anyIncident, anyDispute] =
      await Promise.all([
        incidentModel?.exists?.({
          bookingId,
          status: { $ne: 'RESOLVED' },
        }) ?? Promise.resolve(false),
        disputeModel?.exists?.({
          bookingId,
          status: { $ne: 'RESOLVED' },
        }) ?? Promise.resolve(false),
        incidentModel?.exists?.({ bookingId }) ?? Promise.resolve(false),
        disputeModel?.exists?.({ bookingId }) ?? Promise.resolve(false),
      ]);

    if (unresolvedIncident || unresolvedDispute) {
      return {
        alwaysViewable: true,
        anchorMs: null,
        retentionMs: RENTAL_EVIDENCE_DISPUTE_RETENTION_MS,
      };
    }

    const hadDispute = Boolean(
      booking.disputeResult || anyIncident || anyDispute,
    );
    const retentionMs = hadDispute
      ? RENTAL_EVIDENCE_DISPUTE_RETENTION_MS
      : RENTAL_EVIDENCE_RETENTION_MS;
    const anchorRaw = booking.completedAt || booking.updatedAt || null;

    return {
      alwaysViewable: false,
      anchorMs: anchorRaw ? new Date(anchorRaw).getTime() : null,
      retentionMs,
    };
  }

  private isConsumedEvidenceWithinRetention(
    consumedAt: Date | string,
    policy: {
      alwaysViewable: boolean;
      anchorMs: number | null;
      retentionMs: number;
    },
    now: Date,
  ): boolean {
    if (policy.alwaysViewable) return true;
    const anchorMs = policy.anchorMs ?? new Date(consumedAt).getTime();
    return now.getTime() - anchorMs < policy.retentionMs;
  }

  private async resolveEvidence(
    access: RentalItemAccess,
    user: AuthUser,
    input: { fileIds?: string[]; note?: string },
    purpose: 'PICKUP' | 'RETURN',
    allowEmpty = false,
  ): Promise<FulfillmentEvidence> {
    const uniqueFileIds = [...new Set(input.fileIds ?? [])];
    if (!uniqueFileIds.length) {
      if (allowEmpty)
        return { files: [], note: input.note?.trim() || undefined };
      throw new BadRequestException('Cần có ít nhất một ảnh bằng chứng.');
    }
    if (uniqueFileIds.length > 5)
      throw new BadRequestException(
        'Tối đa năm ảnh bằng chứng cho mỗi lần bàn giao.',
      );
    const uploads = await this.evidenceUploadModel
      .find({
        fileId: { $in: uniqueFileIds },
        bookingId: access.bookingId,
        bookingItemId: access.itemId,
        uploadedBy: new Types.ObjectId(user.sub),
        consumedAt: null,
      })
      .lean()
      .exec();
    if (uploads.length !== uniqueFileIds.length) {
      throw new ForbiddenException(
        'Một hoặc nhiều ảnh bằng chứng không thuộc quyền sử dụng của bạn cho áo dài này, hoặc đã được dùng ở lần bàn giao khác.',
      );
    }
    const consumedAt = new Date();
    const consumption = await this.evidenceUploadModel.updateMany({
      fileId: { $in: uniqueFileIds },
      bookingId: access.bookingId,
      bookingItemId: access.itemId,
      uploadedBy: new Types.ObjectId(user.sub),
      consumedAt: null,
    }, { $set: {
      consumedAt,
      consumedFor: purpose,
      expiresAt: new Date(consumedAt.getTime() + RENTAL_EVIDENCE_RETENTION_MS),
    } }).exec();
    if (consumption.modifiedCount !== uniqueFileIds.length) {
      throw new ForbiddenException(
        'Evidence đã được dùng bởi thao tác khác. Vui lòng tải ảnh mới.',
      );
    }
    const uploadedAt = consumedAt;
    return {
      files: uniqueFileIds.map((fileId) => ({
        fileId,
        type: 'IMAGE' as const,
        uploadedAt,
        uploadedBy: access.actor,
      })),
      note: input.note?.trim() || undefined,
    };
  }

  /** The operational snapshot and the physical unit are reconciled only after Admin has settled the deposit. */
  private async syncPhysicalInventoryAtSettlement(item: any): Promise<void> {
    const inventoryItemId = item?.inventoryItemId;
    const finalStatus = item?.rentalFulfillment?.inventoryStatus as
      | RentalInventoryStatus
      | undefined;
    if (!inventoryItemId || !finalStatus) return;
    const inventoryModel = this.bookingItemModel.db.model('InventoryItem');
    const reservationModel = this.bookingItemModel.db.model(
      'InventoryReservation',
    );
    const finalUpdate: Record<string, unknown> =
      finalStatus === RentalInventoryStatus.Available
        ? { status: 'CLEANING' }
        : finalStatus === RentalInventoryStatus.Lost
          ? { status: 'MAINTENANCE', conditionStatus: 'RETIRED' }
          : finalStatus === RentalInventoryStatus.Damaged
            ? { status: 'MAINTENANCE', conditionStatus: 'MINOR_DAMAGE' }
            : { status: 'MAINTENANCE' };
    await inventoryModel
      .updateOne({ _id: inventoryItemId }, { $set: finalUpdate })
      .exec();
    await reservationModel
      .updateOne(
        { bookingItemId: item._id, status: 'CONFIRMED' },
        { $set: { status: 'COMPLETED' } },
      )
      .exec();
  }
  /** Booking status is a derived aggregate for rental-only and combo bookings; item history remains the source of truth. */
  private async syncBookingProgress(
    bookingId: Types.ObjectId,
    actor: RentalActorSnapshot,
  ): Promise<void> {
    const booking = await this.bookingModel.findById(bookingId).lean().exec();
    if (
      !booking ||
      (booking.bookingType !== BookingType.AoDaiRental &&
        booking.bookingType !== BookingType.Combo) ||
      [
        BookingStatus.Cancelled,
        BookingStatus.Refunded,
        BookingStatus.Disputed,
      ].includes(booking.status)
    )
      return;

    const items = await this.bookingItemModel
      .find({
        bookingId,
        itemType: BookingItemType.Product,
        'rentalFulfillment.status': { $exists: true },
      })
      .lean()
      .exec();
    if (!items.length) return;

    const statuses = items.map((item) => item.rentalFulfillment?.status);
    let nextStatus: BookingStatus | null = null;
    if (
      statuses.every((status) => status === RentalFulfillmentStatus.Completed)
    ) {
      if (booking.bookingType === BookingType.Combo) {
        const isComboPhotoDelivered =
          Boolean((booking as any).photosApproved) ||
          Boolean((booking as any).deliveredPhotos?.length > 0) ||
          Boolean((booking as any).deliveryDriveUrl) ||
          booking.statusTimeline?.some(
            (t) =>
              t.status === BookingStatus.ComboPhotosApproved ||
              t.status === BookingStatus.Completed,
          );
        nextStatus = isComboPhotoDelivered
          ? BookingStatus.Completed
          : BookingStatus.Returned;
      } else {
        nextStatus = BookingStatus.Completed;
      }
    } else if (
      statuses.every((status) =>
        [
          RentalFulfillmentStatus.Returned,
          RentalFulfillmentStatus.Completed,
        ].includes(status as RentalFulfillmentStatus),
      )
    ) {
      if (booking.bookingType === BookingType.Combo) {
        const isComboPhotoDelivered =
          Boolean((booking as any).photosApproved) ||
          Boolean((booking as any).deliveredPhotos?.length > 0) ||
          Boolean((booking as any).deliveryDriveUrl) ||
          booking.statusTimeline?.some(
            (t) =>
              t.status === BookingStatus.ComboPhotosApproved ||
              t.status === BookingStatus.Completed,
          );
        const isDepositSettled = items.every((it) =>
          ['FULLY_RELEASED', 'PARTIALLY_DEDUCTED', 'FULLY_DEDUCTED'].includes(
            (it as any).rentalFulfillment?.depositSettlementStatus,
          ),
        );
        nextStatus =
          isComboPhotoDelivered && isDepositSettled
            ? BookingStatus.Completed
            : BookingStatus.Returned;
      } else {
        nextStatus = BookingStatus.Returned;
      }
    } else if (
      statuses.some(
        (status) => status === RentalFulfillmentStatus.CustomerReturnRequested,
      )
    ) {
      nextStatus = BookingStatus.ReturnPending;
    } else if (
      statuses.some((status) =>
        [
          RentalFulfillmentStatus.PickedUp,
          RentalFulfillmentStatus.Returned,
        ].includes(status as RentalFulfillmentStatus),
      )
    ) {
      nextStatus = BookingStatus.PickedUp;
    } else if (
      statuses.some(
        (status) => status === RentalFulfillmentStatus.ReadyForPickup,
      )
    ) {
      nextStatus = BookingStatus.PickupPending;
    }
    if (!nextStatus || booking.status === nextStatus) return;

    // Guard: Do not downgrade booking status for Combo if photography has already progressed
    if (booking.bookingType === BookingType.Combo) {
      const advancedStatuses = [
        BookingStatus.InProgress,
        BookingStatus.AwaitingReview,
        BookingStatus.ComboPhotosApproved,
        BookingStatus.Completed,
      ];
      if (
        advancedStatuses.includes(booking.status) &&
        (nextStatus === BookingStatus.PickupPending ||
          nextStatus === BookingStatus.PickedUp)
      ) {
        return;
      }
    }

    const changed = await this.bookingModel
      .findOneAndUpdate(
        {
          _id: bookingId,
          status: {
            $nin: [
              BookingStatus.Cancelled,
              BookingStatus.Refunded,
              BookingStatus.Disputed,
            ],
          },
        },
        {
          $set: { status: nextStatus },
          $push: {
            statusTimeline: {
              status: nextStatus,
              changedAt: new Date(),
              note: `Đồng bộ từ lifecycle áo dài (${actor.role}).`,
            },
          },
        },
        { new: true },
      )
      .lean()
      .exec();
    if (changed && nextStatus === BookingStatus.Completed) {
      try {
        await this.paymentsService.settleBooking(bookingId.toString());
      } catch (err: any) {
        console.warn(
          `Failed to auto-settle booking ${bookingId} upon completion:`,
          err?.message || err,
        );
      }
    }

    const recipientUserIds: string[] = [];
    if (booking.customerId) {
      recipientUserIds.push(booking.customerId.toString());
    }
    const providerDocIds = (booking.providerIds || []).map((id: any) =>
      (id?._id || id).toString(),
    );
    if (providerDocIds.length > 0) {
      try {
        const providers = await this.providerModel
          .find({ _id: { $in: providerDocIds } })
          .select({ userId: 1 })
          .lean()
          .exec();
        providers.forEach((p) => {
          if (p.userId) recipientUserIds.push(p.userId.toString());
        });
      } catch (err) {
        console.warn(
          'Failed to resolve provider user IDs in syncBookingProgress:',
          err,
        );
      }
    }

    this.notificationsService?.emitBookingUpdate(
      {
        bookingId: bookingId.toString(),
        bookingCode: booking.bookingCode,
        status: nextStatus || booking.status,
      },
      recipientUserIds,
    );
  }

  private async emitBookingRefresh(bookingId: Types.ObjectId): Promise<void> {
    if (!this.notificationsService) return;
    try {
      const booking = await this.bookingModel
        .findById(bookingId)
        .select({ bookingCode: 1, status: 1, customerId: 1, providerIds: 1 })
        .lean()
        .exec();
      if (!booking) return;

      const recipientUserIds = booking.customerId ? [booking.customerId.toString()] : [];
      const providerIds = (booking.providerIds || []).map((id: any) => (id?._id || id).toString());
      if (providerIds.length > 0) {
        const providers = await this.providerModel
          .find({ _id: { $in: providerIds } })
          .select({ userId: 1 })
          .lean()
          .exec();
        providers.forEach((provider) => {
          if (provider.userId) recipientUserIds.push(provider.userId.toString());
        });
      }

      this.notificationsService.emitBookingUpdate({
        bookingId: bookingId.toString(),
        bookingCode: booking.bookingCode,
        status: booking.status,
      }, recipientUserIds);
    } catch (error) {
      console.warn(`Failed to emit booking refresh after pickup evidence ${bookingId}:`, error);
    }
  }

  private requireOperationalBooking(status: BookingStatus, action: string): void {
    const allowed = [
      BookingStatus.DepositPaid,
      BookingStatus.Confirmed,
      BookingStatus.PickupPending,
      BookingStatus.PickedUp,
      BookingStatus.ReturnPending,
      BookingStatus.Returned,
      BookingStatus.ComboPhotosApproved,
      BookingStatus.Overdue,
    ];
    if (!allowed.includes(status)) {
      throw new BadRequestException(
        `Không thể ${action} khi booking đang ở trạng thái ${status}.`,
      );
    }
  }
  private async requireAdmin(
    bookingId: string,
    itemId: string,
    user: AuthUser,
  ): Promise<RentalItemAccess> {
    const access = await this.resolveItemAccess(bookingId, itemId, user);
    if (!this.isAdmin(user))
      throw new ForbiddenException(
        'Chỉ quản trị viên mới được duyệt phí và tất toán cọc.',
      );
    return { ...access, actor: this.actor(user, 'ADMIN') };
  }

  private async requireCustomerOrAdmin(
    bookingId: string,
    itemId: string,
    user: AuthUser,
  ): Promise<RentalItemAccess> {
    const access = await this.resolveItemAccess(bookingId, itemId, user);
    if (this.isAdmin(user))
      return { ...access, actor: this.actor(user, 'ADMIN') };
    if (access.customerId.toString() !== user.sub) {
      throw new ForbiddenException(
        'Chỉ khách hàng của đơn hàng hoặc quản trị viên mới được gửi yêu cầu trả áo.',
      );
    }
    return { ...access, actor: this.actor(user, 'CUSTOMER') };
  }

  private async requireProviderOrAdmin(
    bookingId: string,
    itemId: string,
    user: AuthUser,
  ): Promise<RentalItemAccess> {
    const access = await this.resolveItemAccess(bookingId, itemId, user);
    if (this.isAdmin(user))
      return { ...access, actor: this.actor(user, 'ADMIN') };
    const provider = await this.providerModel
      .findOne({
        _id: access.providerId,
        userId: new Types.ObjectId(user.sub),
      })
      .lean()
      .exec();
    if (!provider)
      throw new ForbiddenException(
        'Chỉ shop sở hữu áo dài hoặc quản trị viên mới được thao tác bàn giao.',
      );
    return { ...access, actor: this.actor(user, 'PROVIDER') };
  }

  private async requireAuthorizedViewer(
    bookingId: string,
    itemId: string,
    user: AuthUser,
  ): Promise<RentalItemAccess> {
    const access = await this.resolveItemAccess(bookingId, itemId, user);
    if (this.isAdmin(user))
      return { ...access, actor: this.actor(user, 'ADMIN') };
    if (access.customerId.toString() === user.sub) {
      return { ...access, actor: this.actor(user, 'CUSTOMER') };
    }
    const provider = await this.providerModel
      .findOne({
        _id: access.providerId,
        userId: new Types.ObjectId(user.sub),
      })
      .lean()
      .exec();
    if (!provider)
      throw new ForbiddenException(
        'Bạn không có quyền xem ảnh bằng chứng của áo dài này.',
      );
    return { ...access, actor: this.actor(user, 'PROVIDER') };
  }

  private async resolveItemAccess(
    bookingId: string,
    itemId: string,
    user: AuthUser,
  ) {
    if (
      !Types.ObjectId.isValid(bookingId) ||
      !Types.ObjectId.isValid(itemId) ||
      !Types.ObjectId.isValid(user.sub)
    ) {
      throw new BadRequestException(
        'Booking, áo dài hoặc tài khoản không hợp lệ.',
      );
    }
    const bookingObjectId = new Types.ObjectId(bookingId);
    const itemObjectId = new Types.ObjectId(itemId);
    const [booking, item] = await Promise.all([
      this.bookingModel.findById(bookingObjectId).lean().exec(),
      this.bookingItemModel
        .findOne({
          _id: itemObjectId,
          bookingId: bookingObjectId,
          itemType: BookingItemType.Product,
        })
        .lean()
        .exec(),
    ]);
    if (!booking) throw new NotFoundException('Không tìm thấy booking.');
    if (!item)
      throw new NotFoundException('Không tìm thấy áo dài thuộc booking này.');
    if (!item.rentalFulfillment)
      throw new BadRequestException(
        'Áo dài này chưa có dữ liệu bàn giao. Booking cũ cần được chuyển đổi dữ liệu trước khi thao tác.',
      );
    return {
      bookingId: bookingObjectId,
      itemId: itemObjectId,
      customerId: booking.customerId,
      providerId: item.providerId,
      actor: this.actor(user, 'SYSTEM'),
      fulfillmentStatus: item.rentalFulfillment.status as RentalFulfillmentStatus,
      bookingStatus: booking.status as BookingStatus,
      pickupDueAt: item.rentalFulfillment.pickupDueAt ?? item.rentalFrom ?? null,
      returnDueAt: item.rentalFulfillment.returnDueAt ?? item.rentalTo ?? null,
    };
  }

  private isAdmin(user: AuthUser) {
    return user.roles?.some((role) => role.toUpperCase() === 'ADMIN');
  }

  private actor(
    user: AuthUser,
    role: RentalActorSnapshot['role'],
  ): RentalActorSnapshot {
    return { id: user.sub, role };
  }

  async resolveBookingAccess(bookingId: string, user: AuthUser) {
    if (!Types.ObjectId.isValid(bookingId) || !Types.ObjectId.isValid(user.sub)) {
      throw new BadRequestException('Mã đơn hoặc tài khoản không hợp lệ.');
    }
    const booking = await this.bookingModel
      .findById(new Types.ObjectId(bookingId))
      .lean()
      .exec();
    if (!booking) throw new NotFoundException('Không tìm thấy đơn hàng.');

    if (this.isAdmin(user)) {
      return { booking, role: 'ADMIN' };
    }
    if (booking.customerId?.toString() === user.sub) {
      return { booking, role: 'CUSTOMER' };
    }
    const provider = await this.providerModel
      .findOne({
        _id: { $in: booking.providerIds },
        userId: new Types.ObjectId(user.sub),
      })
      .lean()
      .exec();
    if (provider) {
      return {
        booking,
        role: 'PROVIDER' as const,
        providerId: provider._id,
        providerName: (provider as any).businessName || null,
      };
    }
    throw new ForbiddenException(
      'Bạn không có quyền truy cập thông tin danh tính của đơn hàng này.',
    );
  }

  private async assertRentalProviderOrAdmin(bookingId: string, user: AuthUser) {
    const access = await this.resolveBookingAccess(bookingId, user);
    if (access.role === 'CUSTOMER') {
      throw new ForbiddenException(
        'Chỉ cửa hàng cho thuê áo dài hoặc quản trị viên mới có quyền thực hiện thao tác này.',
      );
    }
    const bookingType = String((access.booking as any).bookingType || '').toUpperCase();
    if (bookingType === BookingType.Photography) {
      throw new ForbiddenException(
        'Đơn chụp ảnh lẻ không áp dụng đối soát CCCD bàn giao trang phục.',
      );
    }
    if (access.role === 'PROVIDER' && access.providerId) {
      const ownsRentalItem = await this.bookingItemModel.exists({
        bookingId: access.booking._id,
        itemType: BookingItemType.Product,
        providerId: access.providerId,
      });
      if (!ownsRentalItem) {
        throw new ForbiddenException(
          bookingType === BookingType.Combo
            ? 'Chỉ cửa hàng cho thuê áo dài mới được thao tác đối soát CCCD của đơn Combo này.'
            : 'Chỉ cửa hàng phụ trách bàn giao trang phục thuê mới được thao tác đối soát CCCD.',
        );
      }
    }
    return access;
  }

  private async getRentalStakeholderUserIds(booking: any): Promise<{
    customerUserId: string | null;
    rentalProviderUserIds: string[];
  }> {
    const customerUserId = booking.customerId?.toString() || null;
    let providerIds: Types.ObjectId[] = [];
    try {
      const rentalItems = await this.bookingItemModel
        .find({ bookingId: booking._id, itemType: BookingItemType.Product })
        .select('providerId')
        .lean()
        .exec();
      providerIds = rentalItems
        .map((it: any) => it?.providerId)
        .filter((id: any) => id && Types.ObjectId.isValid(id.toString()))
        .map((id: any) => new Types.ObjectId(id.toString()));
    } catch {
      providerIds = [];
    }
    if (providerIds.length === 0 && Array.isArray(booking.providerIds)) {
      providerIds = booking.providerIds
        .filter((id: any) => id && Types.ObjectId.isValid(id.toString()))
        .map((id: any) => new Types.ObjectId(id.toString()));
    }
    if (providerIds.length === 0) {
      return { customerUserId, rentalProviderUserIds: [] };
    }
    const providers = await this.providerModel
      .find({ _id: { $in: providerIds } })
      .select('userId')
      .lean()
      .exec();
    const rentalProviderUserIds = [
      ...new Set(
        providers
          .map((p: any) => p?.userId?.toString())
          .filter((id: any): id is string => Boolean(id)),
      ),
    ];
    return { customerUserId, rentalProviderUserIds };
  }

  private buildBookingHandoverIdentityMeta(booking: any) {
    const auth = booking?.pickupAuthorization ?? null;
    const isApprovedProxy =
      auth?.mode === 'PROXY' &&
      auth?.status === 'APPROVED' &&
      Boolean(auth?.proxyFullName?.trim());
    return {
      expectedRecipientMode: (isApprovedProxy ? 'PROXY' : 'SELF') as
        | 'SELF'
        | 'PROXY',
      expectedRecipientName: isApprovedProxy
        ? auth.proxyFullName.trim()
        : (booking?.contactInfo?.fullName ?? null),
      pickupAuthorization: auth,
      identityCounterVerification: booking?.identityCounterVerification ?? null,
      identityReuploadRequest: booking?.identityReuploadRequest ?? null,
    };
  }

  private validatePhoneNumber(raw: string): string {
    const cleaned = String(raw || '')
      .trim()
      .replace(/[\s.-]/g, '');
    if (!/^(\+84|84|0)\d{8,10}$/.test(cleaned)) {
      throw new BadRequestException(
        'Số điện thoại người nhận hộ không hợp lệ (cần 9–11 chữ số, bắt đầu bằng 0 hoặc +84).',
      );
    }
    return cleaned;
  }

  private async emitBookingIdentityRefresh(booking: any) {
    if (!this.notificationsService?.emitBookingUpdate) return;
    try {
      const { customerUserId, rentalProviderUserIds } =
        await this.getRentalStakeholderUserIds(booking);
      const recipients = [
        ...(customerUserId ? [customerUserId] : []),
        ...rentalProviderUserIds,
      ];
      this.notificationsService.emitBookingUpdate(
        {
          bookingId: booking._id.toString(),
          bookingCode: booking.bookingCode,
          status: booking.status,
        },
        recipients,
      );
    } catch {
      // Best-effort realtime notification
    }
  }

  async notifyCustomerIdentityUploaded(bookingId: string) {
    if (!Types.ObjectId.isValid(bookingId)) return;
    try {
      const booking = await this.bookingModel
        .findById(new Types.ObjectId(bookingId))
        .lean()
        .exec();
      if (!booking) return;
      const { rentalProviderUserIds } =
        await this.getRentalStakeholderUserIds(booking);
      const code = booking.bookingCode || bookingId.slice(-6).toUpperCase();
      if (this.notificationsService?.createNotification) {
        for (const pUserId of rentalProviderUserIds) {
          await this.notificationsService
            .createNotification(
              pUserId,
              `Khách hàng đã cập nhật CCCD đơn #${code}`,
              `Khách hàng vừa tải/cập nhật ảnh CCCD bảo mật cho đơn #${code}. Vui lòng đối chiếu CCCD bản gốc / VNeID trực tiếp khi bàn giao tại quầy.`,
              NotificationType.Handover,
              {
                bookingId: booking._id.toString(),
                bookingCode: code,
                action: 'CUSTOMER_IDENTITY_UPDATED',
                targetRole: 'provider',
              },
            )
            .catch(() => {});
        }
      }
      await this.emitBookingIdentityRefresh(booking);
    } catch {
      // Best-effort
    }
  }

  async verifyCounterIdentity(
    bookingId: string,
    user: AuthUser,
    body: {
      verificationMethod?: 'PHYSICAL_CCCD' | 'VNEID' | string;
      proxyIdLast4?: string;
      note?: string;
    },
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const access = await this.assertRentalProviderOrAdmin(bookingId, user);
    const booking: any = access.booking;
    const status = String(booking.status || '').toUpperCase();

    if (status !== BookingStatus.PickupPending) {
      throw new BadRequestException(
        'Chỉ có thể xác nhận đối chiếu CCCD bản gốc khi đơn đang ở bước Chờ nhận đồ (PICKUP_PENDING).',
      );
    }

    const hasValidId = this.identityService
      ? await this.identityService.hasValidBookingIdentity(bookingId)
      : Boolean(
          booking.customerIdentityCard?.hasIdentityCard &&
            !booking.customerIdentityCard?.purgedAt,
        );
    if (!hasValidId) {
      throw new BadRequestException(
        'Khách hàng chưa tải ảnh CCCD. Vui lòng nhắc khách tự tải CCCD trên tài khoản của mình trước khi đối chiếu.',
      );
    }

    const auth = booking.pickupAuthorization;
    const isLegacyProxyReupload =
      booking.identityReuploadRequest?.status === 'PENDING' &&
      booking.identityReuploadRequest?.reasonCode === 'PROXY_CCCD_REQUIRED' &&
      auth?.mode === 'PROXY' &&
      auth?.status === 'APPROVED';

    if (
      booking.identityReuploadRequest?.status === 'PENDING' &&
      !isLegacyProxyReupload
    ) {
      throw new BadRequestException(
        'Đơn hàng đang chờ khách tải lại ảnh CCCD mới theo yêu cầu của cửa hàng. Chưa thể xác nhận đối chiếu.',
      );
    }

    if (auth?.status === 'REQUESTED_BY_PROVIDER') {
      throw new BadRequestException(
        'Chính chủ chưa phản hồi yêu cầu xác nhận người nhận hộ. Không được phép xác nhận bàn giao trước khi chính chủ duyệt.',
      );
    }
    if (auth?.status === 'REJECTED') {
      throw new BadRequestException(
        'Chính chủ đã TỪ CHỐI yêu cầu người nhận hộ. Tuyệt đối không bàn giao trang phục cho người không được ủy quyền.',
      );
    }

    const rawMethod = String(body?.verificationMethod || 'PHYSICAL_CCCD')
      .trim()
      .toUpperCase();
    if (rawMethod !== 'PHYSICAL_CCCD' && rawMethod !== 'VNEID') {
      throw new BadRequestException(
        'Hình thức đối chiếu phải là CCCD bản gốc (PHYSICAL_CCCD) hoặc VNeID.',
      );
    }
    const cleanNote = body?.note?.trim().slice(0, 300) || null;
    const isProxy = auth?.mode === 'PROXY' && auth?.status === 'APPROVED';
    const rawLast4 = String(body?.proxyIdLast4 || '').trim();
    let proxyIdLast4: string | null = null;
    if (isProxy && rawLast4) {
      if (!/^\d{4}$/.test(rawLast4)) {
        throw new BadRequestException(
          '4 số cuối CCCD người nhận hộ phải gồm đúng 4 chữ số.',
        );
      }
      proxyIdLast4 = rawLast4;
    }
    const recipientName = isProxy
      ? auth?.proxyFullName?.trim() || null
      : booking.contactInfo?.fullName?.trim() ||
        booking.customerIdentityCard?.fullName?.trim() ||
        null;
    const recipientPhone = isProxy
      ? auth?.proxyPhone?.trim() || null
      : booking.contactInfo?.phone?.trim() || null;

    const now = new Date();
    const record = {
      verified: true,
      verifiedAt: now,
      verifiedByUserId: user.sub,
      verifiedByProviderId:
        access.role === 'PROVIDER' && access.providerId
          ? access.providerId.toString()
          : null,
      verifiedByLabel:
        (access.role === 'PROVIDER' && (access as any).providerName) ||
        user.email ||
        user.sub,
      verificationMethod: rawMethod as 'PHYSICAL_CCCD' | 'VNEID',
      recipientMode: (isProxy ? 'PROXY' : 'SELF') as 'SELF' | 'PROXY',
      recipientNameSnapshot: recipientName,
      recipientPhoneSnapshot: recipientPhone,
      proxyIdLast4,
      identityDocumentId:
        booking.customerIdentityCard?.identityDocumentId || null,
      note: cleanNote,
    };

    const verifyUpdateSet: Record<string, any> = {
      identityCounterVerification: record,
    };
    if (isLegacyProxyReupload) {
      verifyUpdateSet.identityReuploadRequest = {
        ...booking.identityReuploadRequest,
        status: 'RESOLVED',
        resolvedAt: now,
      };
    }

    await this.bookingModel.updateOne(
      { _id: booking._id },
      { $set: verifyUpdateSet },
    );

    if (this.identityAudit) {
      const docId = booking.customerIdentityCard?.identityDocumentId;
      await this.identityAudit.record({
        documentId:
          docId && Types.ObjectId.isValid(docId)
            ? new Types.ObjectId(docId)
            : null,
        ownerUserId: booking.customerId,
        actorUserId: user.sub,
        actorRole: access.role,
        actorLabel: record.verifiedByLabel,
        action: IdentityAuditAction.CounterVerified,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
        reason:
          cleanNote ||
          `Đã đối chiếu ${rawMethod === 'VNEID' ? 'VNeID' : 'CCCD bản gốc'} tại quầy (${isProxy ? `Người nhận hộ: ${recipientName || 'N/A'}` : 'Chính chủ'}).`,
        ipAddress: meta?.ipAddress ?? null,
        userAgent: meta?.userAgent ?? null,
        metadata: {
          verificationMethod: rawMethod,
          recipientMode: record.recipientMode,
          recipientName: recipientName,
          ...(proxyIdLast4 ? { proxyIdLast4 } : {}),
        },
      });
    }

    const code = booking.bookingCode || bookingId.slice(-6).toUpperCase();
    if (this.notificationsService?.createNotification && booking.customerId) {
      await this.notificationsService
        .createNotification(
          booking.customerId.toString(),
          `Cửa hàng đã đối chiếu CCCD đơn #${code}`,
          `Cửa hàng đã xác nhận đối chiếu ${rawMethod === 'VNEID' ? 'VNeID' : 'CCCD bản gốc'} tại quầy${isProxy && recipientName ? ` cho người nhận hộ ${recipientName}` : ''}. Bạn đã có thể bấm "Xác nhận nhận áo" trên ứng dụng.`,
          NotificationType.Handover,
          {
            bookingId: booking._id.toString(),
            bookingCode: code,
            action: 'IDENTITY_COUNTER_VERIFIED',
            targetRole: 'customer',
          },
        )
        .catch(() => {});
    }

    await this.emitBookingIdentityRefresh(booking);

    return {
      success: true,
      message: 'Đã xác nhận đối chiếu CCCD bản gốc tại quầy thành công.',
      identityCounterVerification: record,
    };
  }

  async requestIdentityReupload(
    bookingId: string,
    user: AuthUser,
    body: {
      reasonCode?: string;
      reason?: string;
    },
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const access = await this.assertRentalProviderOrAdmin(bookingId, user);
    const booking: any = access.booking;
    const status = String(booking.status || '').toUpperCase();
    const allowedStatuses = new Set<string>([
      BookingStatus.DepositPaid,
      BookingStatus.Confirmed,
      BookingStatus.PickupPending,
    ]);
    if (!allowedStatuses.has(status)) {
      throw new BadRequestException(
        'Chỉ có thể gửi yêu cầu tải lại CCCD trước khi khách xác nhận nhận trang phục.',
      );
    }

    const validCodes = new Set([
      'IMAGE_BLURRY',
      'NAME_MISMATCH',
      'NOT_MATCH_PERSON',
      'PROXY_CCCD_REQUIRED',
      'OTHER',
    ]);
    const rawCode = String(body?.reasonCode || 'OTHER')
      .trim()
      .toUpperCase();
    const reasonCode = (validCodes.has(rawCode) ? rawCode : 'OTHER') as
      | 'IMAGE_BLURRY'
      | 'NAME_MISMATCH'
      | 'NOT_MATCH_PERSON'
      | 'PROXY_CCCD_REQUIRED'
      | 'OTHER';

    const defaultLabels: Record<string, string> = {
      IMAGE_BLURRY: 'Ảnh CCCD bị mờ, chói sáng hoặc không đọc rõ thông tin.',
      NAME_MISMATCH: 'Họ tên trên CCCD chưa khớp với thông tin người nhận.',
      NOT_MATCH_PERSON:
        'Ảnh CCCD không khớp với giấy tờ bản gốc / người đứng nhận tại quầy.',
      PROXY_CCCD_REQUIRED:
        'Vui lòng tải ảnh CCCD của người trực tiếp đến nhận hộ trang phục.',
      OTHER: 'Vui lòng tải lại ảnh CCCD rõ nét để đối chiếu tại quầy.',
    };
    const reason =
      body?.reason?.trim().slice(0, 350) || defaultLabels[reasonCode];

    const now = new Date();
    const reuploadRecord = {
      status: 'PENDING' as const,
      reasonCode,
      reason,
      requestedAt: now,
      requestedByUserId: user.sub,
      requestedByProviderId:
        access.role === 'PROVIDER' && access.providerId
          ? access.providerId.toString()
          : null,
      resolvedAt: null,
    };
    const resetVerification = {
      verified: false,
      verifiedAt: null,
      verifiedByUserId: null,
      verifiedByProviderId: null,
      verifiedByLabel: null,
      verificationMethod: null,
      recipientMode: null,
      recipientNameSnapshot: null,
      recipientPhoneSnapshot: null,
      identityDocumentId: null,
      note: 'Tạm hủy đối chiếu do cửa hàng yêu cầu tải lại CCCD mới.',
    };

    await this.bookingModel.updateOne(
      { _id: booking._id },
      {
        $set: {
          identityReuploadRequest: reuploadRecord,
          identityCounterVerification: resetVerification,
        },
      },
    );

    if (this.identityAudit) {
      const docId = booking.customerIdentityCard?.identityDocumentId;
      await this.identityAudit.record({
        documentId:
          docId && Types.ObjectId.isValid(docId)
            ? new Types.ObjectId(docId)
            : null,
        ownerUserId: booking.customerId,
        actorUserId: user.sub,
        actorRole: access.role,
        actorLabel:
          (access.role === 'PROVIDER' && (access as any).providerName) ||
          user.email ||
          user.sub,
        action: IdentityAuditAction.ReuploadRequested,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
        reason,
        ipAddress: meta?.ipAddress ?? null,
        userAgent: meta?.userAgent ?? null,
        metadata: { reasonCode },
      });
    }

    const code = booking.bookingCode || bookingId.slice(-6).toUpperCase();
    if (this.notificationsService?.createNotification && booking.customerId) {
      await this.notificationsService
        .createNotification(
          booking.customerId.toString(),
          `Yêu cầu tải lại CCCD cho đơn #${code}`,
          `Cửa hàng đề nghị bạn tự tải lại ảnh CCCD trên ứng dụng cho đơn #${code}. Lý do: ${reason}`,
          NotificationType.Handover,
          {
            bookingId: booking._id.toString(),
            bookingCode: code,
            action: 'IDENTITY_REUPLOAD_REQUESTED',
            reasonCode,
            targetRole: 'customer',
          },
        )
        .catch(() => {});
    }

    await this.emitBookingIdentityRefresh(booking);

    return {
      success: true,
      message: 'Đã gửi yêu cầu tải lại CCCD đến khách hàng.',
      identityReuploadRequest: reuploadRecord,
      identityCounterVerification: resetVerification,
    };
  }

  async requestPickupAuthorization(
    bookingId: string,
    user: AuthUser,
    body: {
      proxyFullName?: string;
      proxyPhone?: string;
      proxyRelationship?: string;
      providerNote?: string;
      requireCccdReupload?: boolean;
    },
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const access = await this.assertRentalProviderOrAdmin(bookingId, user);
    const booking: any = access.booking;
    const status = String(booking.status || '').toUpperCase();
    const allowedStatuses = new Set<string>([
      BookingStatus.DepositPaid,
      BookingStatus.Confirmed,
      BookingStatus.PickupPending,
    ]);
    if (!allowedStatuses.has(status)) {
      throw new BadRequestException(
        'Chỉ có thể gửi yêu cầu xác nhận người nhận hộ trước khi đơn đã nhận trang phục.',
      );
    }

    const proxyFullName = String(body?.proxyFullName || '').trim().slice(0, 120);
    if (proxyFullName.length < 2) {
      throw new BadRequestException(
        'Vui lòng nhập họ tên đầy đủ của người đến nhận hộ.',
      );
    }
    const proxyPhone = this.validatePhoneNumber(body?.proxyPhone || '');
    const proxyRelationship =
      body?.proxyRelationship?.trim().slice(0, 60) || null;
    const providerNote = body?.providerNote?.trim().slice(0, 300) || null;

    const now = new Date();
    const authRecord = {
      mode: 'PROXY' as const,
      status: 'REQUESTED_BY_PROVIDER' as const,
      proxyFullName,
      proxyPhone,
      proxyRelationship,
      responsibilityAccepted: false,
      requestedBy: 'PROVIDER' as const,
      requestedByUserId: user.sub,
      requestedAt: now,
      providerNote,
      respondedAt: null,
      respondedByUserId: null,
      customerNote: null,
      rejectionReason: null,
    };
    const resetVerification = {
      verified: false,
      verifiedAt: null,
      verifiedByUserId: null,
      verifiedByProviderId: null,
      verifiedByLabel: null,
      verificationMethod: null,
      recipientMode: null,
      recipientNameSnapshot: null,
      recipientPhoneSnapshot: null,
      identityDocumentId: null,
      note: 'Chờ chính chủ xác nhận ủy quyền người nhận hộ.',
    };

    // Keep booking owner's CCCD intact; proxy recipient only presents physical ID/VNeID at the counter
    // once the booking owner approves the authorization request.
    const updateSet: Record<string, any> = {
      pickupAuthorization: authRecord,
      identityCounterVerification: resetVerification,
    };

    await this.bookingModel.updateOne(
      { _id: booking._id },
      { $set: updateSet },
    );

    if (this.identityAudit) {
      const docId = booking.customerIdentityCard?.identityDocumentId;
      await this.identityAudit.record({
        documentId:
          docId && Types.ObjectId.isValid(docId)
            ? new Types.ObjectId(docId)
            : null,
        ownerUserId: booking.customerId,
        actorUserId: user.sub,
        actorRole: access.role,
        actorLabel:
          (access.role === 'PROVIDER' && (access as any).providerName) ||
          user.email ||
          user.sub,
        action: IdentityAuditAction.ProxyRequested,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
        reason: `Yêu cầu chính chủ xác nhận người nhận hộ: ${proxyFullName} (${proxyPhone}).`,
        ipAddress: meta?.ipAddress ?? null,
        userAgent: meta?.userAgent ?? null,
        metadata: {
          proxyFullName,
          proxyPhone,
          proxyRelationship,
          requireCccdReupload: Boolean(body?.requireCccdReupload),
        },
      });
    }

    const code = booking.bookingCode || bookingId.slice(-6).toUpperCase();
    const shopLabel =
      (access.role === 'PROVIDER' && (access as any).providerName) ||
      'Cửa hàng';
    if (this.notificationsService?.createNotification && booking.customerId) {
      await this.notificationsService
        .createNotification(
          booking.customerId.toString(),
          `Xác nhận người nhận hộ cho đơn #${code}`,
          `${shopLabel} thông báo có ${proxyFullName} (SĐT: ${proxyPhone}${proxyRelationship ? ` - ${proxyRelationship}` : ''}) đang yêu cầu nhận hộ áo dài cho đơn #${code}. Vui lòng mở đơn để Xác nhận ủy quyền hoặc Từ chối.`,
          NotificationType.Handover,
          {
            bookingId: booking._id.toString(),
            bookingCode: code,
            action: 'PROXY_PICKUP_REQUESTED',
            proxyFullName,
            proxyPhone,
            targetRole: 'customer',
          },
        )
        .catch(() => {});
    }

    await this.emitBookingIdentityRefresh(booking);

    return {
      success: true,
      message: 'Đã gửi yêu cầu xác nhận người nhận hộ đến chính chủ đơn hàng.',
      pickupAuthorization: authRecord,
      identityReuploadRequest:
        updateSet.identityReuploadRequest ??
        booking.identityReuploadRequest ??
        null,
    };
  }

  async respondPickupAuthorization(
    bookingId: string,
    user: AuthUser,
    body: {
      action?: 'DECLARE_PROXY' | 'APPROVE' | 'REJECT' | 'RESET_SELF' | string;
      proxyFullName?: string;
      proxyPhone?: string;
      proxyRelationship?: string;
      responsibilityAccepted?: boolean;
      customerNote?: string;
      rejectionReason?: string;
    },
    meta?: { ipAddress?: string | null; userAgent?: string | null },
  ) {
    const access = await this.resolveBookingAccess(bookingId, user);
    if (access.role !== 'CUSTOMER' && access.role !== 'ADMIN') {
      throw new ForbiddenException(
        'Chỉ chính chủ tài khoản đặt đơn mới có quyền khai báo hoặc duyệt ủy quyền nhận hộ.',
      );
    }

    const booking: any = access.booking;
    const status = String(booking.status || '').toUpperCase();
    const allowedStatuses = new Set<string>([
      BookingStatus.PendingPayment,
      BookingStatus.DepositPaid,
      BookingStatus.Confirmed,
      BookingStatus.PickupPending,
    ]);
    if (!allowedStatuses.has(status)) {
      throw new BadRequestException(
        'Không thể thay đổi thông tin người nhận hộ ở trạng thái đơn hàng hiện tại.',
      );
    }

    const action = String(body?.action || '')
      .trim()
      .toUpperCase();
    const now = new Date();
    const existingAuth = booking.pickupAuthorization || null;
    const resetVerification = {
      verified: false,
      verifiedAt: null,
      verifiedByUserId: null,
      verifiedByProviderId: null,
      verifiedByLabel: null,
      verificationMethod: null,
      recipientMode: null,
      recipientNameSnapshot: null,
      recipientPhoneSnapshot: null,
      identityDocumentId: null,
      note: 'Thông tin người nhận đã thay đổi — cần cửa hàng đối chiếu lại bản gốc tại quầy.',
    };

    let nextAuth: any;
    let auditAction: IdentityAuditAction | null = null;
    let auditReason = '';
    let providerNotifTitle = '';
    let providerNotifContent = '';
    const code = booking.bookingCode || bookingId.slice(-6).toUpperCase();

    if (action === 'DECLARE_PROXY' || action === 'APPROVE') {
      if (
        action === 'APPROVE' &&
        existingAuth?.status !== 'REQUESTED_BY_PROVIDER'
      ) {
        throw new BadRequestException(
          'Hiện không có yêu cầu nhận hộ nào từ cửa hàng đang chờ bạn duyệt.',
        );
      }
      if (!body?.responsibilityAccepted) {
        throw new BadRequestException(
          'Vui lòng tích xác nhận bạn đồng ý ủy quyền nhận hộ và vẫn chịu trách nhiệm hợp đồng thuê.',
        );
      }
      const proxyFullName = String(
        body?.proxyFullName ?? existingAuth?.proxyFullName ?? '',
      )
        .trim()
        .slice(0, 120);
      if (proxyFullName.length < 2) {
        throw new BadRequestException(
          'Vui lòng nhập họ tên đầy đủ của người nhận hộ.',
        );
      }
      const proxyPhone = this.validatePhoneNumber(
        String(body?.proxyPhone ?? existingAuth?.proxyPhone ?? ''),
      );
      const proxyRelationship =
        String(body?.proxyRelationship ?? existingAuth?.proxyRelationship ?? '')
          .trim()
          .slice(0, 60) || null;
      const customerNote = body?.customerNote?.trim().slice(0, 300) || null;

      nextAuth = {
        mode: 'PROXY',
        status: 'APPROVED',
        proxyFullName,
        proxyPhone,
        proxyRelationship,
        responsibilityAccepted: true,
        requestedBy: action === 'APPROVE' ? 'PROVIDER' : 'CUSTOMER',
        requestedByUserId:
          action === 'APPROVE'
            ? existingAuth?.requestedByUserId || null
            : user.sub,
        requestedAt:
          action === 'APPROVE' ? existingAuth?.requestedAt || now : now,
        providerNote:
          action === 'APPROVE' ? existingAuth?.providerNote || null : null,
        respondedAt: now,
        respondedByUserId: user.sub,
        customerNote,
        rejectionReason: null,
      };
      auditAction = IdentityAuditAction.ProxyApproved;
      auditReason = `Chính chủ xác nhận ủy quyền cho ${proxyFullName} (${proxyPhone}) nhận hộ trang phục.`;
      providerNotifTitle = `Chính chủ đã duyệt người nhận hộ đơn #${code}`;
      providerNotifContent = `Khách hàng đã xác nhận ủy quyền cho ${proxyFullName} (SĐT: ${proxyPhone}${proxyRelationship ? ` - ${proxyRelationship}` : ''}) đến nhận hộ áo dài đơn #${code}. Vui lòng đối chiếu CCCD bản gốc của người nhận hộ tại quầy.`;
    } else if (action === 'REJECT') {
      if (existingAuth?.status !== 'REQUESTED_BY_PROVIDER') {
        throw new BadRequestException(
          'Hiện không có yêu cầu nhận hộ nào từ cửa hàng để từ chối.',
        );
      }
      const rejectionReason =
        body?.rejectionReason?.trim().slice(0, 300) ||
        'Tôi không nhờ người này đến nhận hộ.';
      nextAuth = {
        ...existingAuth,
        mode: 'PROXY',
        status: 'REJECTED',
        responsibilityAccepted: false,
        respondedAt: now,
        respondedByUserId: user.sub,
        rejectionReason,
      };
      auditAction = IdentityAuditAction.ProxyRejected;
      auditReason = `Chính chủ TỪ CHỐI ủy quyền nhận hộ (${existingAuth?.proxyFullName || 'N/A'}): ${rejectionReason}`;
      providerNotifTitle = `CẢNH BÁO: Từ chối nhận hộ đơn #${code}`;
      providerNotifContent = `Chính chủ đơn #${code} đã TỪ CHỐI yêu cầu nhận hộ của ${existingAuth?.proxyFullName || 'người tại quầy'}. Lý do: ${rejectionReason}. KHÔNG bàn giao trang phục!`;
    } else if (action === 'RESET_SELF') {
      nextAuth = {
        mode: 'SELF',
        status: 'NONE',
        proxyFullName: null,
        proxyPhone: null,
        proxyRelationship: null,
        responsibilityAccepted: false,
        requestedBy: null,
        requestedByUserId: null,
        requestedAt: null,
        providerNote: null,
        respondedAt: now,
        respondedByUserId: user.sub,
        customerNote: null,
        rejectionReason: null,
      };
      providerNotifTitle = `Đơn #${code} chuyển về chính chủ tự nhận`;
      providerNotifContent = `Khách hàng đã chuyển đơn #${code} về hình thức chính chủ trực tiếp đến nhận trang phục.`;
    } else {
      throw new BadRequestException(
        'Hành động ủy quyền không hợp lệ (DECLARE_PROXY, APPROVE, REJECT hoặc RESET_SELF).',
      );
    }

    await this.bookingModel.updateOne(
      { _id: booking._id },
      {
        $set: {
          pickupAuthorization: nextAuth,
          identityCounterVerification: resetVerification,
        },
      },
    );

    if (this.identityAudit && auditAction) {
      const docId = booking.customerIdentityCard?.identityDocumentId;
      await this.identityAudit.record({
        documentId:
          docId && Types.ObjectId.isValid(docId)
            ? new Types.ObjectId(docId)
            : null,
        ownerUserId: booking.customerId,
        actorUserId: user.sub,
        actorRole: access.role,
        actorLabel: user.email || user.sub,
        action: auditAction,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
        reason: auditReason,
        ipAddress: meta?.ipAddress ?? null,
        userAgent: meta?.userAgent ?? null,
        metadata: {
          action,
          proxyFullName: nextAuth.proxyFullName,
          proxyPhone: nextAuth.proxyPhone,
        },
      });
    }

    if (this.notificationsService?.createNotification && providerNotifTitle) {
      const { rentalProviderUserIds } =
        await this.getRentalStakeholderUserIds(booking);
      for (const pUserId of rentalProviderUserIds) {
        await this.notificationsService
          .createNotification(
            pUserId,
            providerNotifTitle,
            providerNotifContent,
            NotificationType.Handover,
            {
              bookingId: booking._id.toString(),
              bookingCode: code,
              action: `PROXY_PICKUP_${action}`,
              targetRole: 'provider',
            },
          )
          .catch(() => {});
      }
    }

    await this.emitBookingIdentityRefresh(booking);

    return {
      success: true,
      message:
        action === 'REJECT'
          ? 'Đã từ chối yêu cầu nhận hộ và cảnh báo ngay tới cửa hàng.'
          : action === 'RESET_SELF'
            ? 'Đã chuyển về chế độ chính chủ tự nhận trang phục.'
            : 'Đã xác nhận ủy quyền người nhận hộ thành công.',
      pickupAuthorization: nextAuth,
      identityCounterVerification: resetVerification,
    };
  }

  async saveCustomerIdentityCard(
    bookingId: string,
    user: AuthUser,
    data: {
      frontStorageKey?: string;
      backStorageKey?: string;
      idNumber?: string;
      fullName?: string;
      notes?: string;
    },
  ) {
    const { booking, role } = await this.resolveBookingAccess(bookingId, user);
    if (role === 'PROVIDER') {
      throw new ForbiddenException(
        'Để đảm bảo bảo mật theo NĐ 13/2023/NĐ-CP và không lưu bản sao CCCD trên thiết bị của cửa hàng, chỉ khách hàng mới được tự tải CCCD từ tài khoản của mình.',
      );
    }
    const existingCard =
      (booking as any).customerIdentityCard &&
      typeof (booking as any).customerIdentityCard === 'object'
        ? (booking as any).customerIdentityCard
        : {};

    const nextCard: Record<string, any> = {
      ...existingCard,
      capturedAt: new Date(),
      capturedBy: role,
    };
    if (data.frontStorageKey) nextCard.frontImage = data.frontStorageKey;
    if (data.backStorageKey) nextCard.backImage = data.backStorageKey;
    if (data.idNumber !== undefined)
      nextCard.idNumber = data.idNumber?.trim() || null;
    if (data.fullName !== undefined)
      nextCard.fullName = data.fullName?.trim() || null;
    if (data.notes !== undefined) nextCard.notes = data.notes?.trim() || null;

    await this.bookingModel.updateOne(
      { _id: booking._id },
      { $set: { customerIdentityCard: nextCard } },
    );
    return {
      success: true,
      message: 'Đã lưu thông tin CCCD khách hàng an toàn.',
    };
  }

  async getCustomerIdentityCard(bookingId: string, user: AuthUser) {
    const { booking } = await this.resolveBookingAccess(bookingId, user);
    const card = (booking as any).customerIdentityCard;
    const handoverMeta = this.buildBookingHandoverIdentityMeta(booking);
    if (!card || (!card.frontImage && !card.backImage && !card.hasIdentityCard)) {
      return {
        hasIdentityCard: false,
        idNumberMasked: null,
        fullName: null,
        ocrStatus: 'NOT_STARTED',
        ocrWarnings: [],
        capturedAt: null,
        capturedBy: null,
        hasFrontImage: false,
        hasBackImage: false,
        ...handoverMeta,
      };
    }
    const rawId = card.idNumber || '';
    const idNumberMasked =
      card.idNumberMasked ||
      (rawId.length >= 8
        ? `${rawId.slice(0, 3)}******${rawId.slice(-3)}`
        : rawId
          ? '******'
          : null);

    return {
      identityDocumentId: card.identityDocumentId || null,
      hasIdentityCard: Boolean(
        !card.purgedAt &&
          (card.hasIdentityCard || card.frontImage || card.backImage),
      ),
      hasFrontImage: Boolean(
        !card.purgedAt && (card.hasFrontImage || card.frontImage),
      ),
      hasBackImage: Boolean(
        !card.purgedAt && (card.hasBackImage || card.backImage),
      ),
      idNumberMasked,
      fullName: card.fullName || null,
      ocrStatus: card.ocrStatus || 'NOT_STARTED',
      ocrWarnings: Array.isArray(card.ocrWarnings) ? card.ocrWarnings : [],
      capturedAt: card.capturedAt || null,
      capturedBy: card.capturedBy || null,
      notes: card.notes || null,
      purgedAt: card.purgedAt || null,
      purgeReason: card.purgeReason || null,
      frontUrl:
        !card.purgedAt && card.frontImage
          ? `/api/bookings/${bookingId}/customer-identity/image/front`
          : null,
      backUrl:
        !card.purgedAt && card.backImage
          ? `/api/bookings/${bookingId}/customer-identity/image/back`
          : null,
      ...handoverMeta,
    };
  }

  async getCustomerIdentityImage(
    bookingId: string,
    side: 'front' | 'back',
    user: AuthUser,
  ) {
    const { booking } = await this.resolveBookingAccess(bookingId, user);
    const card = (booking as any).customerIdentityCard;
    const storageKey = side === 'front' ? card?.frontImage : card?.backImage;
    if (!storageKey) {
      throw new NotFoundException(
        `Không tìm thấy ảnh mặt ${side === 'front' ? 'trước' : 'sau'} CCCD.`,
      );
    }
    return {
      bucket: 'rental-fulfillment-private',
      storageKey,
    };
  }
}
