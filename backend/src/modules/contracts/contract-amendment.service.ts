import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, Model, Types } from 'mongoose';
import {
  AmendmentScheduleSnapshot,
  ContractAmendment,
  ContractAmendmentDocument,
  ContractAmendmentStatus,
} from './schemas/contract-amendment.schema';
import {
  ContractVersion,
  ContractVersionState,
} from './schemas/contract-version.schema';
import { DigitalContract } from '../bookings/schemas/digital-contract.schema';
import { hashContract } from './canonical-contract';

export interface RecordRescheduleAmendmentInput {
  bookingId: string;
  bookingItemId: string;
  requestedBy: string;
  approvedBy: string;
  requestedAt?: Date;
  approvedAt?: Date;
  oldSchedule: AmendmentScheduleSnapshot;
  newSchedule: AmendmentScheduleSnapshot;
  reason?: string | null;
  providerNote?: string | null;
  priceDelta?: number;
  depositDelta?: number;
  requiresCustomerReconfirm?: boolean;
}

@Injectable()
export class ContractAmendmentService {
  constructor(
    @InjectModel(ContractAmendment.name)
    private readonly amendments: Model<ContractAmendment>,
    @InjectModel(ContractVersion.name)
    private readonly versions: Model<ContractVersion>,
    @InjectModel(DigitalContract.name)
    private readonly contracts: Model<DigitalContract>,
  ) {}

  async recordRescheduleAmendment(
    input: RecordRescheduleAmendmentInput,
    session?: ClientSession,
  ): Promise<ContractAmendmentDocument | null> {
    if (!Types.ObjectId.isValid(input.bookingId)) return null;
    const bookingObjectId = new Types.ObjectId(input.bookingId);

    const activeVersion = (await this.versions
      .findOne({
        bookingId: bookingObjectId,
        state: ContractVersionState.Effective,
      })
      .sort({ version: -1 })
      .session(session ?? null)
      .lean()) as (ContractVersion & { _id: Types.ObjectId }) | null;

    if (!activeVersion) {
      return null;
    }

    const latestAmendment = (await this.amendments
      .findOne({ contractId: activeVersion.contractId })
      .sort({ amendmentNumber: -1 })
      .select('amendmentNumber')
      .session(session ?? null)
      .lean()) as { amendmentNumber?: number } | null;

    const amendmentNumber = (latestAmendment?.amendmentNumber ?? 0) + 1;
    const requestedAt = input.requestedAt ?? new Date();
    const approvedAt = input.approvedAt ?? new Date();
    const priceDelta = Number(input.priceDelta ?? 0);
    const depositDelta = Number(input.depositDelta ?? 0);
    const requiresCustomerReconfirm = Boolean(
      input.requiresCustomerReconfirm || priceDelta !== 0 || depositDelta !== 0,
    );

    const contract = (await this.contracts
      .findById(activeVersion.contractId)
      .session(session ?? null)
      .lean()) as { customerId?: Types.ObjectId; providerId?: Types.ObjectId } | null;

    const requestedById = Types.ObjectId.isValid(input.requestedBy)
      ? new Types.ObjectId(input.requestedBy)
      : contract?.customerId || bookingObjectId;
    const approvedById = Types.ObjectId.isValid(input.approvedBy)
      ? new Types.ObjectId(input.approvedBy)
      : contract?.providerId || bookingObjectId;
    const bookingItemObjectId = Types.ObjectId.isValid(input.bookingItemId)
      ? new Types.ObjectId(input.bookingItemId)
      : bookingObjectId;

    const contentHash = hashContract({
      type: 'CONTRACT_AMENDMENT_RESCHEDULE',
      contractId: activeVersion.contractId.toString(),
      baseVersionId: activeVersion._id.toString(),
      amendmentNumber,
      bookingId: bookingObjectId.toString(),
      bookingItemId: bookingItemObjectId.toString(),
      requestedBy: requestedById.toString(),
      approvedBy: approvedById.toString(),
      oldSchedule: input.oldSchedule,
      newSchedule: input.newSchedule,
      priceDelta,
      depositDelta,
    });

    const created = await this.amendments.create(
      [
        {
          contractId: activeVersion.contractId,
          baseVersionId: activeVersion._id,
          amendmentNumber,
          bookingId: bookingObjectId,
          bookingItemId: bookingItemObjectId,
          type: 'RESCHEDULE',
          requestedBy: requestedById,
          approvedBy: approvedById,
          requestedAt,
          approvedAt,
          oldSchedule: input.oldSchedule,
          newSchedule: input.newSchedule,
          reason: input.reason ?? null,
          providerNote: input.providerNote ?? null,
          priceDelta,
          depositDelta,
          requiresCustomerReconfirm,
          status: requiresCustomerReconfirm
            ? ContractAmendmentStatus.PendingCustomerReconfirm
            : ContractAmendmentStatus.Effective,
          contentHash,
        },
      ],
      session ? { session } : undefined,
    );

    return created[0];
  }

  async listForContract(contractId: string) {
    if (!Types.ObjectId.isValid(contractId)) return [];
    return this.amendments
      .find({ contractId: new Types.ObjectId(contractId) })
      .sort({ amendmentNumber: 1 })
      .lean();
  }

  async listForBooking(bookingId: string) {
    if (!Types.ObjectId.isValid(bookingId)) return [];
    return this.amendments
      .find({ bookingId: new Types.ObjectId(bookingId) })
      .sort({ amendmentNumber: 1 })
      .lean();
  }

  async confirmAmendment(userId: string, amendmentId: string) {
    if (!Types.ObjectId.isValid(amendmentId)) {
      throw new BadRequestException('Mã phụ lục không hợp lệ.');
    }
    const amendment = await this.amendments.findById(amendmentId);
    if (!amendment) {
      throw new NotFoundException('Không tìm thấy phụ lục hợp đồng.');
    }
    const contract = await this.contracts.findById(amendment.contractId).lean();
    if (!contract || contract.customerId?.toString() !== userId) {
      throw new ForbiddenException('Bạn không có quyền xác nhận phụ lục này.');
    }
    if (amendment.status === ContractAmendmentStatus.Effective) {
      return amendment;
    }
    amendment.status = ContractAmendmentStatus.Effective;
    amendment.customerReconfirmedAt = new Date();
    await amendment.save();
    return amendment;
  }
}
