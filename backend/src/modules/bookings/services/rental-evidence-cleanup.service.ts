import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PrivateStorageService } from '../../storage/services/private-storage.service';
import { RentalEvidenceUpload } from '../schemas/rental-evidence-upload.schema';
import {
  RENTAL_EVIDENCE_DISPUTE_RETENTION_MS,
  RENTAL_EVIDENCE_RETENTION_MS,
} from './rental-evidence-policy';

const TERMINAL_NORMAL_STATUSES = new Set([
  'COMPLETED',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
  'CANCELLED',
]);

@Injectable()
export class RentalEvidenceCleanupService {
  private readonly logger = new Logger(RentalEvidenceCleanupService.name);

  constructor(
    @InjectModel(RentalEvidenceUpload.name)
    private readonly uploadModel: Model<RentalEvidenceUpload>,
    private readonly privateStorage: PrivateStorageService,
  ) {}

  @Cron('0 */10 * * * *')
  async removeExpiredEvidence(now = new Date()): Promise<number> {
    const retentionCutoff = new Date(
      now.getTime() - RENTAL_EVIDENCE_RETENTION_MS,
    );
    const expiredFilter = {
      $or: [
        { expiresAt: { $lte: now } },
        { consumedAt: { $ne: null, $lte: retentionCutoff } },
      ],
    };
    const expired = await this.uploadModel
      .find(expiredFilter)
      .limit(200)
      .lean()
      .exec();
    let removed = 0;
    const bookingModel = this.uploadModel.db.model('Booking');
    let incidentModel: any = null;
    let disputeModel: any = null;
    try {
      incidentModel = this.uploadModel.db.model('IncidentReport');
    } catch {
      incidentModel = null;
    }
    try {
      disputeModel = this.uploadModel.db.model('Dispute');
    } catch {
      disputeModel = null;
    }

    for (const upload of expired as any[]) {
      if (upload.consumedAt) {
        const booking: any = await bookingModel
          .findById(upload.bookingId)
          .select('status completedAt updatedAt disputeResult')
          .lean()
          .exec();

        // Đơn chưa ở trạng thái kết thúc hoặc đang tranh chấp -> tuyệt đối không xóa
        if (!booking || !TERMINAL_NORMAL_STATUSES.has(booking.status)) {
          continue;
        }

        const [unresolvedIncident, unresolvedDispute, anyIncident, anyDispute] =
          await Promise.all([
            incidentModel?.exists?.({
              bookingId: upload.bookingId,
              status: { $ne: 'RESOLVED' },
            }) ?? Promise.resolve(false),
            disputeModel?.exists?.({
              bookingId: upload.bookingId,
              status: { $ne: 'RESOLVED' },
            }) ?? Promise.resolve(false),
            incidentModel?.exists?.({ bookingId: upload.bookingId }) ??
              Promise.resolve(false),
            disputeModel?.exists?.({ bookingId: upload.bookingId }) ??
              Promise.resolve(false),
          ]);

        if (unresolvedIncident || unresolvedDispute) {
          continue;
        }

        const hadDispute = Boolean(
          booking.disputeResult || anyIncident || anyDispute,
        );
        const anchorTime = new Date(
          booking.completedAt || booking.updatedAt || upload.consumedAt,
        ).getTime();
        const requiredRetentionMs = hadDispute
          ? RENTAL_EVIDENCE_DISPUTE_RETENTION_MS
          : RENTAL_EVIDENCE_RETENTION_MS;

        if (now.getTime() - anchorTime < requiredRetentionMs) {
          continue;
        }
      }
      try {
        await this.privateStorage.deletePrivateFile(upload.bucket, upload.storageKey);
        const result = await this.uploadModel
          .deleteOne({ _id: upload._id, ...expiredFilter })
          .exec();
        if (result.deletedCount) removed += 1;
      } catch (error) {
        this.logger.warn(`Không thể dọn ảnh bàn giao ${upload.fileId}: ${String(error)}`);
      }
    }
    return removed;
  }
}
