import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, Types } from 'mongoose';
import { Booking, BookingStatus } from '../../bookings/schemas/booking.schema';
import {
  ProviderVerification,
  VerificationStatus,
} from '../../providers/schemas/provider-verification.schema';
import { IdentityAuditAction } from '../schemas/identity-audit-log.schema';
import {
  IdentityDocument,
  IdentityPurpose,
  IdentityRetentionStatus,
} from '../schemas/identity-document.schema';
import { IdentityAuditService } from './identity-audit.service';
import { IdentityService } from './identity.service';

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const RETENTION_BATCH_SIZE = 200;
const MAX_BATCHES_PER_SWEEP = 50;

@Injectable()
export class IdentityRetentionScheduler {
  private readonly logger = new Logger(IdentityRetentionScheduler.name);
  private isSweeping = false;

  constructor(
    @InjectModel(IdentityDocument.name)
    private readonly identityModel: Model<IdentityDocument>,
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<Booking>,
    @InjectModel(ProviderVerification.name)
    private readonly verificationModel: Model<ProviderVerification>,
    private readonly identityService: IdentityService,
    private readonly auditService: IdentityAuditService,
  ) {}

  @Cron(CronExpression.EVERY_HOUR)
  async runRetentionSweep(): Promise<{
    checked: number;
    purgedCount: number;
    legalHoldCount: number;
  }> {
    if (this.isSweeping) {
      this.logger.warn(
        'Identity retention sweep is already running; skipping overlapping trigger.',
      );
      return { checked: 0, purgedCount: 0, legalHoldCount: 0 };
    }

    this.isSweeping = true;
    let checked = 0;
    let purgedCount = 0;
    let legalHoldCount = 0;
    const now = new Date();
    const nowMs = now.getTime();
    const bookingRetentionMs = this.identityService.getBookingRetentionMs();
    const kycRetentionMs = this.identityService.getKycRetentionMs();

    try {
      let lastId: Types.ObjectId | null = null;
      for (let batchIndex = 0; batchIndex < MAX_BATCHES_PER_SWEEP; batchIndex += 1) {
        const filter: Record<string, unknown> = {
          'retention.status': { $ne: IdentityRetentionStatus.Purged },
        };
        if (lastId) {
          filter._id = { $gt: lastId };
        }

        const candidates = await this.identityModel
          .find(filter)
          .sort({ _id: 1 })
          .limit(RETENTION_BATCH_SIZE)
          .exec();

        if (!candidates.length) {
          break;
        }
        checked += candidates.length;

        for (const doc of candidates) {
          try {
            if (doc.purpose === IdentityPurpose.BookingHandover) {
              const booking = Types.ObjectId.isValid(doc.contextId)
                ? await this.bookingModel
                    .findById(doc.contextId)
                    .select('status updatedAt')
                    .lean()
                    .exec()
                : null;

              if (!booking) {
                await this.identityService.purgeDocument(
                  doc,
                  { actorRole: 'SYSTEM' },
                  'AUTO_PURGE_ORPHAN_BOOKING',
                );
                purgedCount += 1;
                continue;
              }

              const status = String(booking.status || '').toUpperCase();
              if (
                status === BookingStatus.Disputed ||
                status === BookingStatus.LostItem
              ) {
                if (doc.retention?.status !== IdentityRetentionStatus.LegalHold) {
                  doc.retention = {
                    ...doc.retention,
                    status: IdentityRetentionStatus.LegalHold,
                    expiresAt: null,
                    legalHoldReason: `Đơn hàng đang ở trạng thái ${status}`,
                    legalHoldAppliedAt: now,
                  };
                  doc.markModified('retention');
                  await doc.save();
                  await this.auditService.record({
                    documentId: doc._id,
                    ownerUserId: doc.ownerUserId,
                    actorRole: 'SYSTEM',
                    action: IdentityAuditAction.LegalHoldApplied,
                    purpose: doc.purpose,
                    contextId: doc.contextId,
                    reason: status,
                  });
                }
                legalHoldCount += 1;
                continue;
              }

              if (doc.retention?.status === IdentityRetentionStatus.LegalHold) {
                // Dispute resolved cleanly; release LegalHold and schedule 24h expiry
                const releasedExpiresAt = new Date(nowMs + bookingRetentionMs);
                doc.retention = {
                  ...doc.retention,
                  status: IdentityRetentionStatus.Active,
                  expiresAt: releasedExpiresAt,
                  legalHoldReason: null,
                  legalHoldAppliedAt: null,
                };
                doc.markModified('retention');
                await doc.save();
                await this.auditService.record({
                  documentId: doc._id,
                  ownerUserId: doc.ownerUserId,
                  actorRole: 'SYSTEM',
                  action: IdentityAuditAction.LegalHoldReleased,
                  purpose: doc.purpose,
                  contextId: doc.contextId,
                });
                continue;
              }

              if (
                status === BookingStatus.Completed ||
                status === BookingStatus.Cancelled ||
                status === BookingStatus.Refunded ||
                status === BookingStatus.PartiallyRefunded
              ) {
                const bookingUpdatedAt = (booking as { updatedAt?: Date | string })
                  .updatedAt;
                const baseTime = bookingUpdatedAt
                  ? new Date(bookingUpdatedAt).getTime()
                  : nowMs;
                const targetExpiresAt =
                  doc.retention?.expiresAt
                    ? new Date(doc.retention.expiresAt)
                    : new Date(baseTime + bookingRetentionMs);

                if (!doc.retention?.expiresAt) {
                  doc.retention = {
                    ...doc.retention,
                    status: IdentityRetentionStatus.Active,
                    expiresAt: targetExpiresAt,
                  };
                  doc.markModified('retention');
                  await doc.save();
                }

                if (targetExpiresAt.getTime() <= nowMs) {
                  await this.identityService.purgeDocument(
                    doc,
                    { actorRole: 'SYSTEM' },
                    'AUTO_PURGE_24H_AFTER_BOOKING',
                  );
                  purgedCount += 1;
                }
              }
            } else if (doc.purpose === IdentityPurpose.ProviderKyc) {
              const verification = Types.ObjectId.isValid(doc.contextId)
                ? await this.verificationModel
                    .findById(doc.contextId)
                    .select('status review.reviewedAt updatedAt')
                    .lean()
                    .exec()
                : null;

              if (!verification) {
                await this.identityService.purgeDocument(
                  doc,
                  { actorRole: 'SYSTEM' },
                  'AUTO_PURGE_ORPHAN_KYC',
                );
                purgedCount += 1;
                continue;
              }

              const vStatus = String(verification.status || '').toUpperCase();
              const verificationUpdatedAt = (
                verification as { updatedAt?: Date | string }
              ).updatedAt;
              if (
                vStatus === VerificationStatus.Approved ||
                vStatus === VerificationStatus.Rejected ||
                vStatus === VerificationStatus.Cancelled
              ) {
                const decisionTime = verification.review?.reviewedAt
                  ? new Date(verification.review.reviewedAt).getTime()
                  : verificationUpdatedAt
                    ? new Date(verificationUpdatedAt).getTime()
                    : nowMs;
                const targetExpiresAt = doc.retention?.expiresAt
                  ? new Date(doc.retention.expiresAt)
                  : new Date(decisionTime + kycRetentionMs);

                if (!doc.retention?.expiresAt) {
                  doc.retention = {
                    ...doc.retention,
                    status: IdentityRetentionStatus.Active,
                    expiresAt: targetExpiresAt,
                  };
                  doc.markModified('retention');
                  await doc.save();
                }

                if (targetExpiresAt.getTime() <= nowMs) {
                  await this.identityService.purgeDocument(
                    doc,
                    { actorRole: 'SYSTEM' },
                    `AUTO_PURGE_72H_AFTER_KYC_${vStatus}`,
                  );
                  purgedCount += 1;
                }
              } else if (vStatus === VerificationStatus.Draft) {
                const updatedMs = verificationUpdatedAt
                  ? new Date(verificationUpdatedAt).getTime()
                  : doc.updatedAt
                    ? new Date(doc.updatedAt).getTime()
                    : nowMs;
                if (nowMs - updatedMs >= THIRTY_DAYS_MS) {
                  await this.identityService.purgeDocument(
                    doc,
                    { actorRole: 'SYSTEM' },
                    'AUTO_PURGE_STALE_DRAFT_30D',
                  );
                  purgedCount += 1;
                }
              }
            }
          } catch (err) {
            this.logger.warn(
              `Retention sweep failed for IdentityDocument ${doc._id.toString()}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
        }

        if (candidates.length < RETENTION_BATCH_SIZE) {
          break;
        }
        const nextCursor = candidates[candidates.length - 1]?._id;
        if (!nextCursor) {
          break;
        }
        lastId = nextCursor;
      }

      if (purgedCount > 0) {
        this.logger.log(
          `Identity retention sweep completed: checked=${checked}, purged=${purgedCount}, legalHold=${legalHoldCount}`,
        );
      }

      return {
        checked,
        purgedCount,
        legalHoldCount,
      };
    } finally {
      this.isSweeping = false;
    }
  }
}
