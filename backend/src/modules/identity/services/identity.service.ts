import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'crypto';
import { Model, Types } from 'mongoose';
import type { Readable } from 'stream';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import {
  BookingItem,
  BookingItemType,
} from '../../bookings/schemas/booking-item.schema';
import { Booking, BookingStatus } from '../../bookings/schemas/booking.schema';
import { Provider } from '../../providers/schemas/provider.schema';
import {
  DocumentUploadStatus,
  ProviderDocumentType,
  ProviderVerification,
  VerificationStatus,
} from '../../providers/schemas/provider-verification.schema';
import { PrivateStorageService } from '../../storage/services/private-storage.service';
import { User } from '../../users/schemas/user.schema';
import { IdentityAuditAction } from '../schemas/identity-audit-log.schema';
import {
  IdentityDocument,
  IdentityDocumentRecord,
  IdentityEncryptionInfo,
  IdentityOcrSummaryStatus,
  IdentityPurpose,
  IdentityRetentionStatus,
  IdentityStoredSide,
} from '../schemas/identity-document.schema';
import { IdentityAuditService } from './identity-audit.service';
import { IdentityCryptoService } from './identity-crypto.service';
import { IdentityOcrService } from './identity-ocr.service';
import { IdentityWatermarkService } from './identity-watermark.service';

export const IDENTITY_VAULT_BUCKET = 'identity-vault-private';
export const DEFAULT_IDENTITY_CONSENT_VERSION = 'nd13-2023-identity-v1';

const ADMIN_VIEW_REASONS = new Set([
  'KYC_REVIEW',
  'DISPUTE_INVESTIGATION',
  'LOST_ITEM_HANDLING',
  'AUDIT_CHECK',
]);

export interface IdentityRequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface UploadedIdentityInput {
  frontBuffer?: Buffer;
  frontMimeType?: string;
  backBuffer?: Buffer;
  backMimeType?: string;
}

export interface IdentityDocumentSummary {
  documentId: string | null;
  hasIdentityCard: boolean;
  purpose: IdentityPurpose;
  contextId: string;
  contextCode: string | null;
  hasFrontImage: boolean;
  hasBackImage: boolean;
  idNumberMasked: string | null;
  fullName: string | null;
  ocrStatus: IdentityOcrSummaryStatus;
  ocrConfidence: number | null;
  ocrWarnings: string[];
  consentAccepted: boolean;
  consentVersion: string | null;
  consentedAt: Date | null;
  encryptionAlgorithm: string;
  encryptionKeyId: string | null;
  retention: {
    status: IdentityRetentionStatus;
    expiresAt: Date | null;
    remainingSeconds: number | null;
    legalHoldReason: string | null;
    purgedAt: Date | null;
    purgeReason: string | null;
  };
  canViewImages: boolean;
  canPurgeEarly: boolean;
  capturedAt: Date | null;
  capturedBy: string | null;
  notes: string | null;
  frontUrl: string | null;
  backUrl: string | null;
  expectedRecipientMode?: 'SELF' | 'PROXY';
  expectedRecipientName?: string | null;
  pickupAuthorization?: Booking['pickupAuthorization'];
  identityCounterVerification?: Booking['identityCounterVerification'];
  identityReuploadRequest?: Booking['identityReuploadRequest'];
}

const MAX_BASE64_DATA_URL_LENGTH = 14 * 1024 * 1024; // ~10.5MB decoded

function parseDataUrl(
  raw?: string | null,
): { buffer: Buffer; mimeType: string } | null {
  if (!raw || typeof raw !== 'string') return null;
  if (raw.length > MAX_BASE64_DATA_URL_LENGTH) {
    throw new BadRequestException(
      'Ảnh CCCD vượt quá giới hạn dung lượng 10MB cho phép.',
    );
  }
  const match = raw.trim().match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  const mimeType = match[1].trim().toLowerCase();
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length) return null;
  if (buffer.length > 10 * 1024 * 1024) {
    throw new BadRequestException(
      'Ảnh CCCD vượt quá giới hạn dung lượng 10MB cho phép.',
    );
  }
  return { buffer, mimeType };
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

@Injectable()
export class IdentityService {
  private readonly viewTimestampsByActor = new Map<string, number[]>();

  constructor(
    @InjectModel(IdentityDocument.name)
    private readonly identityModel: Model<IdentityDocument>,
    @InjectModel(Booking.name)
    private readonly bookingModel: Model<Booking>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<Provider>,
    @InjectModel(ProviderVerification.name)
    private readonly verificationModel: Model<ProviderVerification>,
    private readonly privateStorage: PrivateStorageService,
    private readonly configService: ConfigService,
    private readonly cryptoService: IdentityCryptoService,
    private readonly watermarkService: IdentityWatermarkService,
    private readonly ocrService: IdentityOcrService,
    private readonly auditService: IdentityAuditService,
    @Optional()
    @InjectModel(BookingItem.name)
    private readonly bookingItemModel?: Model<BookingItem>,
    @Optional()
    @InjectModel(User.name)
    private readonly userModel?: Model<User>,
  ) {}

  getBookingRetentionHours(): number {
    const raw = Number(
      this.configService.get<string>('IDENTITY_BOOKING_RETENTION_HOURS', '24'),
    );
    return Number.isFinite(raw) && raw > 0 ? raw : 24;
  }

  getKycRetentionHours(): number {
    const raw = Number(
      this.configService.get<string>('IDENTITY_KYC_RETENTION_HOURS', '72'),
    );
    return Number.isFinite(raw) && raw > 0 ? raw : 72;
  }

  getBookingRetentionMs(): number {
    return this.getBookingRetentionHours() * 60 * 60 * 1000;
  }

  getKycRetentionMs(): number {
    return this.getKycRetentionHours() * 60 * 60 * 1000;
  }

  private getHourlyViewLimit(): number {
    const raw = Number(
      this.configService.get<string>('IDENTITY_VIEW_HOURLY_LIMIT', '30'),
    );
    return Number.isFinite(raw) && raw > 0 ? raw : 30;
  }

  private isAdmin(user: AuthUser): boolean {
    return Boolean(
      user?.roles?.some((r) => String(r).toUpperCase() === 'ADMIN'),
    );
  }

  async assertViewRateLimit(
    actor: AuthUser,
    purpose: IdentityPurpose,
    contextId: string,
    side: 'front' | 'back',
    meta: IdentityRequestMeta,
  ): Promise<void> {
    const limit = this.getHourlyViewLimit();
    const key = actor.sub;
    const now = Date.now();
    const oneHourAgo = now - 60 * 60 * 1000;

    if (this.viewTimestampsByActor.size > 500) {
      for (const [actorKey, timestamps] of this.viewTimestampsByActor) {
        const active = timestamps.filter((ts) => ts >= oneHourAgo);
        if (active.length === 0) {
          this.viewTimestampsByActor.delete(actorKey);
        } else {
          this.viewTimestampsByActor.set(actorKey, active);
        }
      }
    }

    const recent = (this.viewTimestampsByActor.get(key) ?? []).filter(
      (ts) => ts >= oneHourAgo,
    );
    if (recent.length >= limit) {
      await this.auditService.record({
        actorUserId: actor.sub,
        actorRole: this.isAdmin(actor) ? 'ADMIN' : 'USER',
        actorLabel: actor.email,
        action: IdentityAuditAction.ViewDenied,
        purpose,
        contextId,
        side,
        denialReason: 'VIEW_RATE_LIMIT_EXCEEDED',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new HttpException(
        'Bạn đã vượt quá số lượt xem CCCD cho phép trong 1 giờ. Vui lòng thử lại sau.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.viewTimestampsByActor.set(key, recent);
  }

  async assertAdminBreakGlassReason(params: {
    actor: AuthUser;
    documentId?: Types.ObjectId | string | null;
    ownerUserId?: Types.ObjectId | string | null;
    purpose: IdentityPurpose;
    contextId: string;
    side: 'front' | 'back';
    reason?: string | null;
    meta: IdentityRequestMeta;
  }): Promise<string> {
    const clean = params.reason?.trim() || null;
    if (!clean || !ADMIN_VIEW_REASONS.has(clean)) {
      await this.auditService.record({
        documentId: params.documentId ?? null,
        ownerUserId: params.ownerUserId ?? null,
        actorUserId: params.actor.sub,
        actorRole: 'ADMIN',
        actorLabel: params.actor.email || params.actor.sub,
        action: IdentityAuditAction.ViewDenied,
        purpose: params.purpose,
        contextId: params.contextId,
        side: params.side,
        denialReason: 'ADMIN_BREAK_GLASS_REASON_REQUIRED',
        ipAddress: params.meta.ipAddress,
        userAgent: params.meta.userAgent,
      });
      throw new BadRequestException(
        'Quản trị viên phải chọn lý do hợp lệ (reason) trước khi mở xem ảnh CCCD.',
      );
    }
    return clean;
  }

  private async resolveBookingContext(bookingId: string, actor: AuthUser) {
    if (
      !Types.ObjectId.isValid(bookingId) ||
      !Types.ObjectId.isValid(actor.sub)
    ) {
      throw new BadRequestException('Mã đơn hàng hoặc tài khoản không hợp lệ.');
    }
    const booking = await this.bookingModel
      .findById(new Types.ObjectId(bookingId))
      .lean()
      .exec();
    if (!booking) {
      throw new NotFoundException('Không tìm thấy đơn hàng.');
    }
    if (this.isAdmin(actor)) {
      return {
        booking,
        role: 'ADMIN' as const,
        providerName: null as string | null,
      };
    }
    if (booking.customerId?.toString() === actor.sub) {
      return {
        booking,
        role: 'CUSTOMER' as const,
        providerName: null as string | null,
      };
    }
    const provider = await this.providerModel
      .findOne({
        _id: { $in: booking.providerIds || [] },
        userId: new Types.ObjectId(actor.sub),
      })
      .select('_id businessName')
      .lean()
      .exec();
    if (provider) {
      // Multi-provider COMBO isolation: only the provider fulfilling a Product
      // (Ao Dai rental) item may access the booking's customer CCCD.
      if (this.bookingItemModel) {
        const rentalItem = await this.bookingItemModel
          .findOne({
            bookingId: booking._id,
            providerId: provider._id,
            itemType: BookingItemType.Product,
          })
          .select('_id')
          .lean()
          .exec();
        if (!rentalItem) {
          throw new ForbiddenException(
            'Chỉ cửa hàng phụ trách bàn giao trang phục thuê trong đơn này mới có quyền truy cập CCCD khách hàng.',
          );
        }
      }
      return {
        booking,
        role: 'PROVIDER' as const,
        providerId: provider._id,
        providerName: provider.businessName || 'Cửa hàng TàGo',
      };
    }
    throw new ForbiddenException(
      'Bạn không có quyền truy cập thông tin CCCD của đơn hàng này.',
    );
  }

  private async resolveVerificationContext(
    verificationId: string,
    actor: AuthUser,
  ) {
    if (
      !Types.ObjectId.isValid(verificationId) ||
      !Types.ObjectId.isValid(actor.sub)
    ) {
      throw new BadRequestException('Mã hồ sơ KYC không hợp lệ.');
    }
    const verification = await this.verificationModel
      .findById(new Types.ObjectId(verificationId))
      .lean()
      .exec();
    if (!verification) {
      throw new NotFoundException('Không tìm thấy hồ sơ xác minh đối tác.');
    }
    if (this.isAdmin(actor)) {
      return { verification, role: 'ADMIN' as const };
    }
    if (verification.userId?.toString() === actor.sub) {
      return { verification, role: 'CUSTOMER' as const };
    }
    throw new ForbiddenException(
      'Bạn không có quyền truy cập hồ sơ CCCD đối tác này.',
    );
  }

  async upsertBookingHandoverDocument(
    bookingId: string,
    actor: AuthUser,
    input: UploadedIdentityInput,
    body: {
      consentAccepted?: boolean | string;
      consentVersion?: string;
      idNumber?: string;
      fullName?: string;
      notes?: string;
      frontBase64?: string;
      backBase64?: string;
      allowImplicitLegacyConsent?: boolean;
    },
    meta: IdentityRequestMeta,
  ): Promise<IdentityDocumentSummary> {
    const { booking, role } = await this.resolveBookingContext(bookingId, actor);

    const consentFlag =
      body.consentAccepted === true || body.consentAccepted === 'true';
    if (!consentFlag && !body.allowImplicitLegacyConsent) {
      throw new BadRequestException(
        'Vui lòng xác nhận đồng ý mã hóa và lưu trữ ngắn hạn CCCD theo Nghị định 13/2023/NĐ-CP.',
      );
    }

    const parsedFront = input.frontBuffer
      ? { buffer: input.frontBuffer, mimeType: input.frontMimeType }
      : parseDataUrl(body.frontBase64);
    const parsedBack = input.backBuffer
      ? { buffer: input.backBuffer, mimeType: input.backMimeType }
      : parseDataUrl(body.backBase64);

    let existing = await this.identityModel
      .findOne({
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
      })
      .exec();

    if (!parsedFront && !parsedBack && !existing?.front) {
      throw new BadRequestException(
        'Vui lòng tải lên ít nhất ảnh mặt trước CCCD.',
      );
    }

    const existingStatus = String(booking.status || '').toUpperCase();
    if (
      existingStatus === BookingStatus.Cancelled ||
      existingStatus === BookingStatus.Completed ||
      existingStatus === BookingStatus.Refunded ||
      existingStatus === BookingStatus.PartiallyRefunded
    ) {
      throw new BadRequestException(
        'Đơn hàng đã kết thúc hoặc đã hủy, không được phép tải thêm dữ liệu CCCD mới.',
      );
    }

    if (role === 'PROVIDER') {
      throw new ForbiddenException(
        'Để đảm bảo bảo mật theo NĐ 13/2023/NĐ-CP và không lưu bản sao CCCD trên thiết bị của cửa hàng, chỉ khách hàng mới được tự tải CCCD từ tài khoản của mình.',
      );
    }

    const isDisputeOrLost =
      existingStatus === BookingStatus.Disputed ||
      existingStatus === BookingStatus.LostItem;

    const previousFrontToDelete =
      parsedFront &&
      existing?.retention?.status !== IdentityRetentionStatus.Purged &&
      existing?.front?.storageKey
        ? existing.front
        : null;
    const previousBackToDelete =
      parsedBack &&
      existing?.retention?.status !== IdentityRetentionStatus.Purged &&
      existing?.back?.storageKey
        ? existing.back
        : null;

    // Prepare envelope encryption (reuse DEK only if active and non-purged, else mint fresh DEK)
    let dek: Buffer;
    let encryption: IdentityEncryptionInfo;
    if (
      existing &&
      existing.retention?.status !== IdentityRetentionStatus.Purged &&
      existing.encryption?.encryptedDek
    ) {
      dek = this.cryptoService.unwrapDek(
        existing.encryption.encryptedDek,
        existing.encryption.keyId,
      );
      encryption = existing.encryption;
    } else {
      const minted = this.cryptoService.generateDek();
      dek = minted.dek;
      encryption = {
        algorithm: 'AES-256-GCM',
        keyId: minted.keyId,
        encryptedDek: minted.encryptedDek,
      };
    }

    const now = new Date();
    let frontSide: IdentityStoredSide | null =
      existing?.retention?.status === IdentityRetentionStatus.Purged
        ? null
        : (existing?.front ?? null);
    let backSide: IdentityStoredSide | null =
      existing?.retention?.status === IdentityRetentionStatus.Purged
        ? null
        : (existing?.back ?? null);

    let cleanFrontBuffer: Buffer | null = null;
    if (parsedFront) {
      const normalized = await this.cryptoService.stripExifAndNormalize(
        parsedFront.buffer,
        parsedFront.mimeType,
      );
      cleanFrontBuffer = normalized.buffer;
      const key = `identity/booking-handover/${bookingId}/front_${randomUUID()}.enc`;
      const encrypted = this.cryptoService.encryptBufferWithDek(
        normalized.buffer,
        dek,
      );
      await this.privateStorage.uploadPrivateFile(
        IDENTITY_VAULT_BUCKET,
        key,
        encrypted,
        'application/octet-stream',
      );
      frontSide = {
        bucket: IDENTITY_VAULT_BUCKET,
        storageKey: key,
        mimeType: normalized.mimeType,
        size: normalized.buffer.length,
        sha256: normalized.sha256,
        uploadedAt: now,
      };
    }

    if (parsedBack) {
      const normalized = await this.cryptoService.stripExifAndNormalize(
        parsedBack.buffer,
        parsedBack.mimeType,
      );
      const key = `identity/booking-handover/${bookingId}/back_${randomUUID()}.enc`;
      const encrypted = this.cryptoService.encryptBufferWithDek(
        normalized.buffer,
        dek,
      );
      await this.privateStorage.uploadPrivateFile(
        IDENTITY_VAULT_BUCKET,
        key,
        encrypted,
        'application/octet-stream',
      );
      backSide = {
        bucket: IDENTITY_VAULT_BUCKET,
        storageKey: key,
        mimeType: normalized.mimeType,
        size: normalized.buffer.length,
        sha256: normalized.sha256,
        uploadedAt: now,
      };
    }

    // OCR + quality analysis on clean front buffer (always matched against the booking owner,
    // because uploaded CCCD belongs to the contract owner; proxy recipients present physical ID at counter)
    let customerProfileName: string | null = null;
    if (
      !body.fullName?.trim() &&
      !(booking as any).contactInfo?.fullName &&
      !existing?.extracted?.fullName &&
      this.userModel &&
      booking.customerId
    ) {
      const ownerDoc = await this.userModel
        .findById(booking.customerId)
        .select('profile.fullName')
        .lean()
        .exec();
      customerProfileName = (ownerDoc as any)?.profile?.fullName?.trim() || null;
    }

    const expectedName =
      body.fullName?.trim() ||
      (booking as any).contactInfo?.fullName ||
      existing?.extracted?.fullName ||
      customerProfileName ||
      null;
    let ocrStatus =
      existing?.extracted?.ocrStatus ?? IdentityOcrSummaryStatus.NotStarted;
    let ocrConfidence: number | null =
      existing?.extracted?.ocrConfidence ?? null;
    let warnings: string[] = existing?.extracted?.warnings ?? [];
    let detectedId: string | null = body.idNumber?.trim() || null;
    let detectedName: string | null = body.fullName?.trim() || null;

    if (cleanFrontBuffer) {
      const analyzed = await this.ocrService.analyzeCccdImage(cleanFrontBuffer, {
        side: 'front',
        expectedFullName: expectedName,
      });
      ocrStatus = analyzed.ocrStatus;
      ocrConfidence = analyzed.confidence;
      warnings = analyzed.warnings;
      if (!detectedId && analyzed.detectedIdNumber) {
        detectedId = analyzed.detectedIdNumber;
      }
      if (!detectedName && analyzed.detectedFullName) {
        detectedName = analyzed.detectedFullName;
      }
    }

    const idNumberEncrypted = detectedId
      ? this.cryptoService.encryptTextWithDek(detectedId, dek)
      : (existing?.extracted?.idNumberEncrypted ?? null);
    const idNumberMasked = detectedId
      ? this.cryptoService.maskIdNumber(detectedId)
      : (existing?.extracted?.idNumberMasked ?? null);
    const identityFingerprint = detectedId
      ? this.cryptoService.computeIdentityFingerprint(detectedId)
      : (existing?.extracted?.identityFingerprint ?? null);
    const finalFullName =
      detectedName || expectedName || existing?.extracted?.fullName || null;

    const retentionStatus = isDisputeOrLost
      ? IdentityRetentionStatus.LegalHold
      : IdentityRetentionStatus.Active;
    const isTerminalBooking =
      existingStatus === BookingStatus.Completed ||
      existingStatus === BookingStatus.Cancelled;

    const consentVersion =
      body.consentVersion?.trim() || DEFAULT_IDENTITY_CONSENT_VERSION;

    const ownerUserId = booking.customerId as Types.ObjectId;
    const payload = {
      ownerUserId,
      purpose: IdentityPurpose.BookingHandover,
      contextId: bookingId,
      contextCode: booking.bookingCode || bookingId.slice(-6).toUpperCase(),
      consent: {
        accepted: true,
        version: consentVersion,
        acceptedAt: now,
        ipAddress: meta.ipAddress ?? null,
        userAgent: meta.userAgent ?? null,
      },
      front: frontSide,
      back: backSide,
      encryption,
      extracted: {
        idNumberEncrypted,
        idNumberMasked,
        identityFingerprint,
        fullName: finalFullName,
        ocrStatus,
        ocrConfidence,
        warnings,
        processedAt: cleanFrontBuffer
          ? now
          : (existing?.extracted?.processedAt ?? null),
      },
      retention: {
        status: retentionStatus,
        expiresAt: isTerminalBooking
          ? new Date(now.getTime() + this.getBookingRetentionMs())
          : null,
        legalHoldReason: isDisputeOrLost
          ? `Đơn hàng đang ở trạng thái ${existingStatus}`
          : null,
        legalHoldAppliedAt: isDisputeOrLost ? now : null,
        purgedAt: null,
        purgeReason: null,
      },
      capturedByRole: role,
      notes: body.notes?.trim() || existing?.notes || null,
    };

    if (existing) {
      existing.set(payload);
      await existing.save();
    } else {
      existing = await this.identityModel.create(payload);
    }

    // Delete superseded encrypted objects immediately so no orphan CCCD files linger in MinIO
    for (const oldSide of [previousFrontToDelete, previousBackToDelete]) {
      if (oldSide?.storageKey) {
        try {
          await this.privateStorage.deletePrivateFile(
            oldSide.bucket,
            oldSide.storageKey,
          );
        } catch {
          // Best-effort cleanup of replaced object
        }
      }
    }

    const hasUploadedNewImage = Boolean(parsedFront || parsedBack);
    const prevReuploadRequest = (booking as any).identityReuploadRequest;
    const prevCounterVerification = (booking as any).identityCounterVerification;
    const shouldResolveReupload =
      hasUploadedNewImage && prevReuploadRequest?.status === 'PENDING';
    const shouldResetCounterVerification =
      hasUploadedNewImage && Boolean(prevCounterVerification?.verified);

    const nextReuploadRequest = shouldResolveReupload
      ? {
          ...prevReuploadRequest,
          status: 'RESOLVED' as const,
          resolvedAt: now,
        }
      : (prevReuploadRequest ?? null);

    const nextCounterVerification = shouldResetCounterVerification
      ? {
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
          note: 'Cần đối chiếu lại do khách hàng vừa tải ảnh CCCD mới.',
        }
      : (prevCounterVerification ?? null);

    // Keep sanitized booking snapshot in sync (never store plaintext idNumber or internal storageKey on booking!)
    const bookingUpdateSet: Record<string, any> = {
      customerIdentityCard: {
        identityDocumentId: existing._id.toString(),
        hasIdentityCard: Boolean(frontSide || backSide),
        hasFrontImage: Boolean(frontSide),
        hasBackImage: Boolean(backSide),
        frontImage: null,
        backImage: null,
        idNumber: null,
        idNumberMasked,
        fullName: finalFullName,
        ocrStatus,
        ocrWarnings: warnings,
        capturedAt: now,
        capturedBy: role,
        notes: payload.notes,
        purgedAt: null,
        purgeReason: null,
      },
    };
    if (shouldResolveReupload) {
      bookingUpdateSet.identityReuploadRequest = nextReuploadRequest;
    }
    if (shouldResetCounterVerification) {
      bookingUpdateSet.identityCounterVerification = nextCounterVerification;
    }

    await this.bookingModel.updateOne(
      { _id: booking._id },
      { $set: bookingUpdateSet },
    );

    await this.auditService.record({
      documentId: existing._id,
      ownerUserId,
      actorUserId: actor.sub,
      actorRole: role,
      actorLabel: actor.email,
      action: IdentityAuditAction.ConsentAccepted,
      purpose: IdentityPurpose.BookingHandover,
      contextId: bookingId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { consentVersion },
    });

    await this.auditService.record({
      documentId: existing._id,
      ownerUserId,
      actorUserId: actor.sub,
      actorRole: role,
      actorLabel: actor.email,
      action: IdentityAuditAction.Uploaded,
      purpose: IdentityPurpose.BookingHandover,
      contextId: bookingId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: {
        hasFront: Boolean(frontSide),
        hasBack: Boolean(backSide),
        exifStripped: true,
        encryptionKeyId: encryption.keyId,
      },
    });

    if (cleanFrontBuffer) {
      await this.auditService.record({
        documentId: existing._id,
        ownerUserId,
        actorUserId: 'SYSTEM',
        actorRole: 'SYSTEM',
        action:
          ocrStatus === IdentityOcrSummaryStatus.OcrFailed
            ? IdentityAuditAction.OcrFailed
            : IdentityAuditAction.OcrCompleted,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
        metadata: { ocrStatus, warnings },
      });
    }

    if (shouldResetCounterVerification) {
      await this.auditService.record({
        documentId: existing._id,
        ownerUserId,
        actorUserId: actor.sub,
        actorRole: role,
        actorLabel: actor.email,
        action: IdentityAuditAction.CounterVerificationReset,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
        reason: 'Khách hàng cập nhật ảnh CCCD mới — yêu cầu cửa hàng đối chiếu lại bản gốc tại quầy.',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }

    return this.buildSummary(existing, {
      viewerRole: role,
      bookingStatus: existingStatus,
      booking: {
        ...booking,
        identityReuploadRequest: nextReuploadRequest,
        identityCounterVerification: nextCounterVerification,
      },
    });
  }

  /**
   * Synchronizes CCCD front/back uploads from ProviderVerificationService
   * into the single-source-of-truth IdentityDocument vault.
   */
  async syncProviderKycDocument(params: {
    verificationId: string;
    ownerUserId: Types.ObjectId | string;
    side: 'front' | 'back';
    storedSide: IdentityStoredSide;
    encryption: IdentityEncryptionInfo;
    ownerName?: string | null;
    consent?: {
      accepted?: boolean;
      version?: string | null;
      acceptedAt?: Date | null;
      ipAddress?: string | null;
      userAgent?: string | null;
    } | null;
    actor: AuthUser;
    meta: IdentityRequestMeta;
  }): Promise<IdentityDocumentRecord> {
    const ownerObjId =
      params.ownerUserId instanceof Types.ObjectId
        ? params.ownerUserId
        : new Types.ObjectId(params.ownerUserId);

    let existing = await this.identityModel
      .findOne({
        purpose: IdentityPurpose.ProviderKyc,
        contextId: params.verificationId,
      })
      .exec();

    const now = new Date();
    const consentInfo = {
      accepted: Boolean(params.consent?.accepted ?? true),
      version:
        params.consent?.version?.trim() || 'provider-verification-consent-v1',
      acceptedAt: params.consent?.acceptedAt ?? now,
      ipAddress: params.consent?.ipAddress ?? params.meta.ipAddress ?? null,
      userAgent: params.consent?.userAgent ?? params.meta.userAgent ?? null,
    };

    if (existing) {
      existing.front =
        params.side === 'front' ? params.storedSide : (existing.front ?? null);
      existing.back =
        params.side === 'back' ? params.storedSide : (existing.back ?? null);
      existing.encryption = params.encryption;
      existing.consent = consentInfo;
      if (params.ownerName && !existing.extracted?.fullName) {
        existing.extracted = {
          ...existing.extracted,
          fullName: params.ownerName,
        };
      }
      if (existing.retention?.status === IdentityRetentionStatus.Purged) {
        existing.retention = {
          status: IdentityRetentionStatus.Active,
          expiresAt: null,
          legalHoldReason: null,
          legalHoldAppliedAt: null,
          purgedAt: null,
          purgeReason: null,
        };
      }
      existing.markModified('extracted');
      existing.markModified('retention');
      await existing.save();
    } else {
      existing = await this.identityModel.create({
        ownerUserId: ownerObjId,
        purpose: IdentityPurpose.ProviderKyc,
        contextId: params.verificationId,
        contextCode: `KYC-${params.verificationId.slice(-6).toUpperCase()}`,
        consent: consentInfo,
        front: params.side === 'front' ? params.storedSide : null,
        back: params.side === 'back' ? params.storedSide : null,
        encryption: params.encryption,
        extracted: {
          idNumberEncrypted: null,
          idNumberMasked: null,
          identityFingerprint: null,
          fullName: params.ownerName ?? null,
          ocrStatus: IdentityOcrSummaryStatus.NotStarted,
          ocrConfidence: null,
          warnings: [],
          processedAt: null,
        },
        retention: {
          status: IdentityRetentionStatus.Active,
          expiresAt: null,
          legalHoldReason: null,
          legalHoldAppliedAt: null,
          purgedAt: null,
          purgeReason: null,
        },
        capturedByRole: 'CUSTOMER',
      });
    }

    await this.auditService.record({
      documentId: existing._id,
      ownerUserId: ownerObjId,
      actorUserId: params.actor.sub,
      actorRole: this.isAdmin(params.actor) ? 'ADMIN' : 'CUSTOMER',
      actorLabel: params.actor.email,
      action: IdentityAuditAction.Uploaded,
      purpose: IdentityPurpose.ProviderKyc,
      contextId: params.verificationId,
      side: params.side,
      ipAddress: params.meta.ipAddress,
      userAgent: params.meta.userAgent,
      metadata: {
        exifStripped: true,
        encryptionKeyId: params.encryption.keyId,
      },
    });

    return existing;
  }

  async syncKycOcrResult(params: {
    verificationId: string;
    ocrStatus: string;
    confidence: number | null;
    detectedIdNumber?: string | null;
    detectedFullName?: string | null;
    warnings?: string[];
  }): Promise<void> {
    const doc = await this.identityModel
      .findOne({
        purpose: IdentityPurpose.ProviderKyc,
        contextId: params.verificationId,
      })
      .exec();
    if (!doc || doc.retention?.status === IdentityRetentionStatus.Purged) {
      return;
    }

    let mappedStatus = IdentityOcrSummaryStatus.NeedsManualReview;
    if (params.ocrStatus === 'OCR_PASSED') {
      mappedStatus = IdentityOcrSummaryStatus.OcrPassed;
    } else if (params.ocrStatus === 'OCR_FAILED') {
      mappedStatus = IdentityOcrSummaryStatus.OcrFailed;
    }

    let idNumberEncrypted = doc.extracted?.idNumberEncrypted ?? null;
    let idNumberMasked = doc.extracted?.idNumberMasked ?? null;
    let identityFingerprint = doc.extracted?.identityFingerprint ?? null;

    if (params.detectedIdNumber) {
      if (doc.encryption?.encryptedDek) {
        try {
          const dek = this.cryptoService.unwrapDek(
            doc.encryption.encryptedDek,
            doc.encryption.keyId,
          );
          idNumberEncrypted = this.cryptoService.encryptTextWithDek(
            params.detectedIdNumber,
            dek,
          );
        } catch {
          // ignore if key unavailable
        }
      }
      idNumberMasked = this.cryptoService.maskIdNumber(params.detectedIdNumber);
      identityFingerprint = this.cryptoService.computeIdentityFingerprint(
        params.detectedIdNumber,
      );
    }

    doc.extracted = {
      ...doc.extracted,
      idNumberEncrypted,
      idNumberMasked,
      identityFingerprint,
      fullName: params.detectedFullName || doc.extracted?.fullName || null,
      ocrStatus: mappedStatus,
      ocrConfidence: params.confidence,
      warnings: params.warnings ?? [],
      processedAt: new Date(),
    };
    doc.markModified('extracted');
    await doc.save();

    await this.auditService.record({
      documentId: doc._id,
      ownerUserId: doc.ownerUserId,
      actorUserId: null,
      actorRole: 'SYSTEM',
      action:
        mappedStatus === IdentityOcrSummaryStatus.OcrFailed
          ? IdentityAuditAction.OcrFailed
          : IdentityAuditAction.OcrCompleted,
      purpose: IdentityPurpose.ProviderKyc,
      contextId: params.verificationId,
      metadata: {
        ocrStatus: mappedStatus,
        warnings: params.warnings ?? [],
      },
    });
  }

  async scheduleKycRetention(
    verificationId: string,
    decision: 'APPROVED' | 'REJECTED' | 'CANCELLED',
  ): Promise<void> {
    const doc = await this.identityModel
      .findOne({
        purpose: IdentityPurpose.ProviderKyc,
        contextId: verificationId,
      })
      .exec();
    if (!doc || doc.retention?.status === IdentityRetentionStatus.Purged) {
      return;
    }
    const expiresAt = new Date(Date.now() + this.getKycRetentionMs());
    doc.retention = {
      ...doc.retention,
      status: IdentityRetentionStatus.Active,
      expiresAt,
      purgeReason:
        doc.retention?.purgeReason ??
        `SCHEDULED_AFTER_KYC_${decision}`,
    };
    doc.markModified('retention');
    await doc.save();
  }

  async hasValidBookingIdentity(bookingId: string): Promise<boolean> {
    const doc = await this.identityModel
      .findOne({
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
      })
      .select('retention.status front')
      .lean()
      .exec();

    if (
      doc &&
      doc.retention?.status !== IdentityRetentionStatus.Purged &&
      Boolean(doc.front?.storageKey)
    ) {
      return true;
    }

    if (Types.ObjectId.isValid(bookingId)) {
      const booking = await this.bookingModel
        .findById(bookingId)
        .select(
          'customerIdentityCard.hasIdentityCard customerIdentityCard.hasFrontImage customerIdentityCard.frontImage customerIdentityCard.purgedAt',
        )
        .lean()
        .exec();
      const card = (booking as any)?.customerIdentityCard;
      if (
        (card?.hasIdentityCard || card?.hasFrontImage || card?.frontImage) &&
        !card?.purgedAt
      ) {
        return true;
      }
    }

    return false;
  }

  async getOrInitEncryptionForKycVerification(
    verificationId: string,
  ): Promise<IdentityEncryptionInfo> {
    const existing = await this.identityModel
      .findOne({
        purpose: IdentityPurpose.ProviderKyc,
        contextId: verificationId,
      })
      .select('encryption retention.status')
      .lean()
      .exec();

    if (
      existing &&
      existing.retention?.status !== IdentityRetentionStatus.Purged &&
      existing.encryption?.encryptedDek
    ) {
      return existing.encryption;
    }

    const minted = this.cryptoService.generateDek();
    return {
      algorithm: 'AES-256-GCM',
      keyId: minted.keyId,
      encryptedDek: minted.encryptedDek,
    };
  }

  private isBookingProviderWindowValid(
    booking: any,
    doc: IdentityDocumentRecord,
  ): { allowed: boolean; denialReason?: string } {
    const status = String(booking?.status || '').toUpperCase();
    if (
      status === BookingStatus.Cancelled ||
      status === BookingStatus.Refunded ||
      status === BookingStatus.PartiallyRefunded
    ) {
      return { allowed: false, denialReason: 'BOOKING_CANCELLED_NO_ACCESS' };
    }
    if (
      doc.retention?.status === IdentityRetentionStatus.LegalHold ||
      status === BookingStatus.Disputed ||
      status === BookingStatus.LostItem
    ) {
      return { allowed: true };
    }
    if (status === BookingStatus.Completed) {
      const expiresAt = doc.retention?.expiresAt
        ? new Date(doc.retention.expiresAt)
        : booking?.updatedAt
          ? new Date(
              new Date(booking.updatedAt).getTime() +
                this.getBookingRetentionMs(),
            )
          : null;
      if (expiresAt && Date.now() > expiresAt.getTime()) {
        return {
          allowed: false,
          denialReason: 'BOOKING_RETENTION_WINDOW_EXPIRED',
        };
      }
      return { allowed: true };
    }

    const handoverAllowedStatuses = new Set<string>([
      BookingStatus.PickupPending,
      BookingStatus.PickedUp,
      BookingStatus.ReturnPending,
      BookingStatus.Returned,
      BookingStatus.Overdue,
    ]);
    if (!handoverAllowedStatuses.has(status)) {
      return {
        allowed: false,
        denialReason: 'BOOKING_NOT_IN_HANDOVER_WINDOW',
      };
    }
    return { allowed: true };
  }

  private buildSummary(
    doc: IdentityDocumentRecord,
    ctx: {
      viewerRole: 'CUSTOMER' | 'PROVIDER' | 'ADMIN';
      bookingStatus?: string;
      verificationStatus?: string;
      booking?: any;
    },
  ): IdentityDocumentSummary {
    const isPurged = doc.retention?.status === IdentityRetentionStatus.Purged;
    const now = Date.now();
    const expiresAt = doc.retention?.expiresAt
      ? new Date(doc.retention.expiresAt)
      : null;
    const remainingSeconds =
      !isPurged && expiresAt
        ? Math.max(0, Math.floor((expiresAt.getTime() - now) / 1000))
        : null;

    let canViewImages = !isPurged && Boolean(doc.front || doc.back);
    if (
      canViewImages &&
      ctx.viewerRole === 'PROVIDER' &&
      doc.purpose === IdentityPurpose.BookingHandover
    ) {
      canViewImages = this.isBookingProviderWindowValid(
        ctx.booking,
        doc,
      ).allowed;
    }

    let canPurgeEarly = false;
    if (
      !isPurged &&
      ctx.viewerRole === 'CUSTOMER' &&
      doc.retention?.status !== IdentityRetentionStatus.LegalHold
    ) {
      if (doc.purpose === IdentityPurpose.BookingHandover) {
        const bStatus = String(ctx.bookingStatus || '').toUpperCase();
        canPurgeEarly =
          bStatus === BookingStatus.Completed ||
          bStatus === BookingStatus.Cancelled;
      } else if (doc.purpose === IdentityPurpose.ProviderKyc) {
        const vStatus = String(ctx.verificationStatus || '').toUpperCase();
        canPurgeEarly =
          vStatus !== VerificationStatus.Submitted &&
          vStatus !== VerificationStatus.UnderReview;
      }
    }

    const bookingHandoverMeta =
      doc.purpose === IdentityPurpose.BookingHandover && ctx.booking
        ? (() => {
            const auth = ctx.booking.pickupAuthorization ?? null;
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
                : (ctx.booking.contactInfo?.fullName ?? null),
              pickupAuthorization: auth,
              identityCounterVerification:
                ctx.booking.identityCounterVerification ?? null,
              identityReuploadRequest:
                ctx.booking.identityReuploadRequest ?? null,
            };
          })()
        : {};

    const docId = doc._id.toString();
    return {
      documentId: docId,
      hasIdentityCard: !isPurged && Boolean(doc.front || doc.back),
      purpose: doc.purpose,
      contextId: doc.contextId,
      contextCode: doc.contextCode ?? null,
      hasFrontImage: !isPurged && Boolean(doc.front),
      hasBackImage: !isPurged && Boolean(doc.back),
      idNumberMasked: doc.extracted?.idNumberMasked ?? null,
      fullName: doc.extracted?.fullName ?? null,
      ocrStatus:
        doc.extracted?.ocrStatus ?? IdentityOcrSummaryStatus.NotStarted,
      ocrConfidence: doc.extracted?.ocrConfidence ?? null,
      ocrWarnings: doc.extracted?.warnings ?? [],
      consentAccepted: Boolean(doc.consent?.accepted),
      consentVersion: doc.consent?.version ?? null,
      consentedAt: doc.consent?.acceptedAt ?? null,
      encryptionAlgorithm: doc.encryption?.algorithm ?? 'AES-256-GCM',
      encryptionKeyId: isPurged ? null : (doc.encryption?.keyId ?? null),
      retention: {
        status: doc.retention?.status ?? IdentityRetentionStatus.Active,
        expiresAt,
        remainingSeconds,
        legalHoldReason: doc.retention?.legalHoldReason ?? null,
        purgedAt: doc.retention?.purgedAt ?? null,
        purgeReason: doc.retention?.purgeReason ?? null,
      },
      canViewImages,
      canPurgeEarly,
      capturedAt: doc.front?.uploadedAt ?? doc.createdAt ?? null,
      capturedBy: doc.capturedByRole ?? null,
      notes: doc.notes ?? null,
      frontUrl:
        canViewImages && doc.front
          ? `/api/identity/documents/${docId}/image/front`
          : null,
      backUrl:
        canViewImages && doc.back
          ? `/api/identity/documents/${docId}/image/back`
          : null,
      ...bookingHandoverMeta,
    };
  }

  async getContextSummary(
    purpose: IdentityPurpose,
    contextId: string,
    actor: AuthUser,
  ): Promise<IdentityDocumentSummary | null> {
    let viewerRole: 'CUSTOMER' | 'PROVIDER' | 'ADMIN';
    let booking: any = null;
    let verification: any = null;

    if (purpose === IdentityPurpose.BookingHandover) {
      const resolved = await this.resolveBookingContext(contextId, actor);
      viewerRole = resolved.role;
      booking = resolved.booking;
    } else {
      const resolved = await this.resolveVerificationContext(contextId, actor);
      viewerRole = resolved.role;
      verification = resolved.verification;
    }

    const doc = await this.identityModel
      .findOne({ purpose, contextId })
      .exec();
    if (!doc) {
      return null;
    }

    return this.buildSummary(doc, {
      viewerRole,
      booking,
      bookingStatus: booking?.status,
      verificationStatus: verification?.status,
    });
  }

  async streamSecureImageByDocumentId(
    documentId: string,
    side: 'front' | 'back',
    actor: AuthUser,
    options: { reason?: string; requireAdminReason?: boolean },
    meta: IdentityRequestMeta,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    if (!Types.ObjectId.isValid(documentId)) {
      throw new BadRequestException('Mã tài liệu CCCD không hợp lệ.');
    }
    const doc = await this.identityModel
      .findById(new Types.ObjectId(documentId))
      .exec();
    if (!doc) {
      throw new NotFoundException('Không tìm thấy hồ sơ CCCD.');
    }
    return this.streamSecureImageForRecord(doc, side, actor, options, meta);
  }

  async streamSecureImageByContext(
    purpose: IdentityPurpose,
    contextId: string,
    side: 'front' | 'back',
    actor: AuthUser,
    options: { reason?: string; requireAdminReason?: boolean },
    meta: IdentityRequestMeta,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    const doc = await this.identityModel
      .findOne({ purpose, contextId })
      .exec();
    if (!doc) {
      throw new NotFoundException('Không tìm thấy hồ sơ CCCD.');
    }
    return this.streamSecureImageForRecord(doc, side, actor, options, meta);
  }

  private async streamSecureImageForRecord(
    doc: IdentityDocumentRecord,
    side: 'front' | 'back',
    actor: AuthUser,
    options: { reason?: string; requireAdminReason?: boolean },
    meta: IdentityRequestMeta,
  ): Promise<{ buffer: Buffer; mimeType: string; fileName: string }> {
    if (side !== 'front' && side !== 'back') {
      throw new BadRequestException('Mặt ảnh CCCD phải là front hoặc back.');
    }

    await this.assertViewRateLimit(
      actor,
      doc.purpose,
      doc.contextId,
      side,
      meta,
    );

    let viewerRole: 'CUSTOMER' | 'PROVIDER' | 'ADMIN';
    let viewerLabel = actor.email || actor.sub;
    let booking: any = null;

    try {
      if (doc.purpose === IdentityPurpose.BookingHandover) {
        const resolved = await this.resolveBookingContext(doc.contextId, actor);
        viewerRole = resolved.role;
        booking = resolved.booking;
        if (resolved.role === 'PROVIDER' && resolved.providerName) {
          viewerLabel = resolved.providerName;
        }
      } else {
        const resolved = await this.resolveVerificationContext(
          doc.contextId,
          actor,
        );
        viewerRole = resolved.role;
      }
    } catch (err) {
      await this.auditService.record({
        documentId: doc._id,
        ownerUserId: doc.ownerUserId,
        actorUserId: actor.sub,
        actorRole: this.isAdmin(actor) ? 'ADMIN' : 'UNAUTHORIZED',
        actorLabel: actor.email,
        action: IdentityAuditAction.ViewDenied,
        purpose: doc.purpose,
        contextId: doc.contextId,
        side,
        denialReason: 'UNAUTHORIZED_ACTOR',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw err;
    }

    if (doc.retention?.status === IdentityRetentionStatus.Purged) {
      await this.auditService.record({
        documentId: doc._id,
        ownerUserId: doc.ownerUserId,
        actorUserId: actor.sub,
        actorRole: viewerRole,
        actorLabel: viewerLabel,
        action: IdentityAuditAction.ViewDenied,
        purpose: doc.purpose,
        contextId: doc.contextId,
        side,
        denialReason: 'IDENTITY_ALREADY_PURGED',
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new GoneException(
        'Ảnh CCCD gốc đã được tự động xóa theo chính sách lưu trữ ngắn hạn. Chỉ còn dữ liệu đối soát đã che và dấu vết HMAC.',
      );
    }

    if (
      viewerRole === 'PROVIDER' &&
      doc.purpose === IdentityPurpose.BookingHandover
    ) {
      const check = this.isBookingProviderWindowValid(booking, doc);
      if (!check.allowed) {
        await this.auditService.record({
          documentId: doc._id,
          ownerUserId: doc.ownerUserId,
          actorUserId: actor.sub,
          actorRole: viewerRole,
          actorLabel: viewerLabel,
          action: IdentityAuditAction.ViewDenied,
          purpose: doc.purpose,
          contextId: doc.contextId,
          side,
          denialReason: check.denialReason ?? 'OUTSIDE_VIEW_WINDOW',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        throw new ForbiddenException(
          'Hết thời hạn xem ảnh CCCD khách thuê cho đơn hàng này.',
        );
      }
    }

    const reason = options.reason?.trim() || null;
    if (viewerRole === 'ADMIN' && options.requireAdminReason !== false) {
      if (!reason || !ADMIN_VIEW_REASONS.has(reason)) {
        await this.auditService.record({
          documentId: doc._id,
          ownerUserId: doc.ownerUserId,
          actorUserId: actor.sub,
          actorRole: viewerRole,
          actorLabel: viewerLabel,
          action: IdentityAuditAction.ViewDenied,
          purpose: doc.purpose,
          contextId: doc.contextId,
          side,
          denialReason: 'ADMIN_BREAK_GLASS_REASON_REQUIRED',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
        throw new BadRequestException(
          'Quản trị viên phải chọn lý do hợp lệ (reason) trước khi mở xem ảnh CCCD.',
        );
      }
    }

    const stored = side === 'front' ? doc.front : doc.back;
    if (!stored?.storageKey) {
      throw new NotFoundException(
        `Không tìm thấy ảnh mặt ${side === 'front' ? 'trước' : 'sau'} CCCD.`,
      );
    }

    const stream = await this.privateStorage.readPrivateFile(
      stored.bucket,
      stored.storageKey,
    );
    const rawBuffer = await streamToBuffer(stream);
    const plainBuffer = this.cryptoService.decryptBuffer(
      rawBuffer,
      doc.encryption,
    );

    const shouldWatermark = true;
    const outputBuffer = await this.watermarkService.applyWatermark(
      plainBuffer,
      {
        viewerLabel:
          viewerRole === 'ADMIN'
            ? `ADMIN ${actor.email || actor.sub.slice(-6)}`
            : viewerRole === 'PROVIDER'
              ? `SHOP ${viewerLabel}`
              : `OWNER ${actor.email || actor.sub.slice(-6)}`,
        contextLabel: doc.contextCode || doc.contextId.slice(-8),
      },
    );

    await this.auditService.record({
      documentId: doc._id,
      ownerUserId: doc.ownerUserId,
      actorUserId: actor.sub,
      actorRole: viewerRole,
      actorLabel: viewerLabel,
      action: IdentityAuditAction.ViewGranted,
      purpose: doc.purpose,
      contextId: doc.contextId,
      side,
      reason: reason ?? (viewerRole === 'PROVIDER' ? 'HANDOVER_VERIFICATION' : 'OWNER_SELF_VIEW'),
      watermarkApplied: shouldWatermark,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return {
      buffer: outputBuffer,
      mimeType: shouldWatermark ? 'image/jpeg' : stored.mimeType,
      fileName: `cccd-${side}.jpg`,
    };
  }

  async getAccessAuditLogs(documentId: string, actor: AuthUser) {
    if (!Types.ObjectId.isValid(documentId)) {
      throw new BadRequestException('Mã tài liệu không hợp lệ.');
    }
    const doc = await this.identityModel
      .findById(new Types.ObjectId(documentId))
      .lean()
      .exec();
    if (!doc) {
      throw new NotFoundException('Không tìm thấy tài liệu CCCD.');
    }
    const isAdmin = this.isAdmin(actor);
    const isOwner = doc.ownerUserId?.toString() === actor.sub;
    if (!isAdmin && !isOwner) {
      throw new ForbiddenException(
        'Chỉ chủ sở hữu CCCD hoặc Quản trị viên mới xem được lịch sử truy cập.',
      );
    }
    return this.auditService.listForDocument(doc._id, isAdmin, 50);
  }

  async purgeByOwner(
    documentId: string,
    actor: AuthUser,
    meta: IdentityRequestMeta,
  ) {
    if (!Types.ObjectId.isValid(documentId)) {
      throw new BadRequestException('Mã tài liệu không hợp lệ.');
    }
    const doc = await this.identityModel
      .findById(new Types.ObjectId(documentId))
      .exec();
    if (!doc) {
      throw new NotFoundException('Không tìm thấy tài liệu CCCD.');
    }
    if (doc.ownerUserId?.toString() !== actor.sub) {
      throw new ForbiddenException(
        'Chỉ chủ sở hữu mới có quyền yêu cầu xóa ảnh CCCD.',
      );
    }
    if (doc.retention?.status === IdentityRetentionStatus.Purged) {
      return { success: true, alreadyPurged: true };
    }
    if (doc.retention?.status === IdentityRetentionStatus.LegalHold) {
      throw new ConflictException(
        'Hồ sơ đang được bảo lưu để xử lý tranh chấp hoặc thất lạc trang phục, chưa thể xóa sớm.',
      );
    }

    if (doc.purpose === IdentityPurpose.BookingHandover) {
      const booking = await this.bookingModel
        .findById(doc.contextId)
        .select('status')
        .lean()
        .exec();
      const status = String(booking?.status || '').toUpperCase();
      if (
        status !== BookingStatus.Completed &&
        status !== BookingStatus.Cancelled &&
        status !== BookingStatus.Refunded &&
        status !== BookingStatus.PartiallyRefunded
      ) {
        throw new ConflictException(
          'Chỉ có thể xóa sớm ảnh CCCD sau khi đơn thuê đã Hoàn tất, Đã hủy hoặc Đã hoàn tiền.',
        );
      }
    } else if (doc.purpose === IdentityPurpose.ProviderKyc) {
      const verification = await this.verificationModel
        .findById(doc.contextId)
        .select('status')
        .lean()
        .exec();
      const status = String(verification?.status || '').toUpperCase();
      if (
        status === VerificationStatus.Submitted ||
        status === VerificationStatus.UnderReview
      ) {
        throw new ConflictException(
          'Không thể xóa ảnh CCCD khi hồ sơ Đối tác đang chờ Admin thẩm định.',
        );
      }
    }

    await this.purgeDocument(
      doc,
      {
        actorUserId: actor.sub,
        actorRole: 'CUSTOMER',
        actorLabel: actor.email,
      },
      'USER_REQUESTED_EARLY_PURGE',
      meta,
      IdentityAuditAction.PurgedByUser,
    );

    return {
      success: true,
      message:
        'Đã xóa vĩnh viễn ảnh CCCD gốc và hủy khóa giải mã (Crypto-shredding).',
    };
  }

  async purgeDocument(
    doc: IdentityDocumentRecord,
    actor: {
      actorUserId?: string | null;
      actorRole: string;
      actorLabel?: string | null;
    },
    purgeReason: string,
    meta: IdentityRequestMeta = {},
    auditAction: IdentityAuditAction = IdentityAuditAction.PurgedAuto,
  ): Promise<void> {
    const sides = [doc.front, doc.back].filter(
      (s): s is IdentityStoredSide => Boolean(s?.storageKey),
    );
    for (const side of sides) {
      try {
        await this.privateStorage.deletePrivateFile(side.bucket, side.storageKey);
      } catch {
        // continue wiping DB & DEK even if storage object already missing
      }
    }

    const now = new Date();
    doc.front = null;
    doc.back = null;
    doc.encryption = {
      algorithm: doc.encryption?.algorithm || 'AES-256-GCM',
      keyId: doc.encryption?.keyId || this.cryptoService.getActiveKeyId(),
      encryptedDek: null, // Crypto-Shredding
    };
    doc.extracted = {
      ...doc.extracted,
      idNumberEncrypted: null,
    };
    doc.retention = {
      ...doc.retention,
      status: IdentityRetentionStatus.Purged,
      legalHoldReason: null,
      purgedAt: now,
      purgeReason,
    };
    doc.markModified('encryption');
    doc.markModified('extracted');
    doc.markModified('retention');
    await doc.save();

    if (
      doc.purpose === IdentityPurpose.BookingHandover &&
      Types.ObjectId.isValid(doc.contextId)
    ) {
      await this.bookingModel.updateOne(
        { _id: new Types.ObjectId(doc.contextId) },
        {
          $set: {
            'customerIdentityCard.hasIdentityCard': false,
            'customerIdentityCard.hasFrontImage': false,
            'customerIdentityCard.hasBackImage': false,
            'customerIdentityCard.frontImage': null,
            'customerIdentityCard.backImage': null,
            'customerIdentityCard.idNumber': null,
            'customerIdentityCard.purgedAt': now,
            'customerIdentityCard.purgeReason': purgeReason,
          },
        },
      );
    } else if (
      doc.purpose === IdentityPurpose.ProviderKyc &&
      Types.ObjectId.isValid(doc.contextId)
    ) {
      // Physically wipe ALL historical CCCD versions (v1, v2, ...) in MinIO, not only latest doc.front/doc.back
      const verificationDoc = await this.verificationModel
        .findById(new Types.ObjectId(doc.contextId))
        .select('documents')
        .lean()
        .exec();
      const deletedKeys = new Set(sides.map((s) => `${s.bucket}:${s.storageKey}`));
      for (const item of (verificationDoc as any)?.documents || []) {
        if (
          item?.documentType !== ProviderDocumentType.IdentityCardFront &&
          item?.documentType !== ProviderDocumentType.IdentityCardBack
        ) {
          continue;
        }
        for (const ver of item.versions || []) {
          const vBucket = ver?.bucket;
          const vKey = ver?.storageKey;
          if (!vBucket || !vKey) continue;
          const compound = `${vBucket}:${vKey}`;
          if (deletedKeys.has(compound)) continue;
          deletedKeys.add(compound);
          try {
            await this.privateStorage.deletePrivateFile(vBucket, vKey);
          } catch {
            // Continue wiping remaining objects & keys
          }
        }
      }

      await this.verificationModel.updateOne(
        { _id: new Types.ObjectId(doc.contextId) },
        {
          $set: {
            'documents.$[doc].versions.$[ver].uploadStatus':
              DocumentUploadStatus.Deleted,
            'documents.$[doc].versions.$[ver].deletedAt': now,
            'documents.$[doc].versions.$[ver].encryption.encryptedDek': null,
          },
        },
        {
          arrayFilters: [
            {
              'doc.documentType': {
                $in: [
                  ProviderDocumentType.IdentityCardFront,
                  ProviderDocumentType.IdentityCardBack,
                ],
              },
            },
            { 'ver.uploadStatus': { $ne: DocumentUploadStatus.Deleted } },
          ],
        },
      );
    }

    await this.auditService.record({
      documentId: doc._id,
      ownerUserId: doc.ownerUserId,
      actorUserId: actor.actorUserId ?? null,
      actorRole: actor.actorRole,
      actorLabel: actor.actorLabel ?? null,
      action: auditAction,
      purpose: doc.purpose,
      contextId: doc.contextId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
      metadata: { purgeReason, cryptoShredded: true },
    });
  }

  /**
   * Immediately synchronizes BOOKING_HANDOVER retention (24h countdown or LEGAL_HOLD)
   * when a booking transitions to COMPLETED, CANCELLED, REFUNDED, DISPUTED, or LOST_ITEM.
   */
  async syncBookingLifecycleStatus(
    bookingId: string,
    newStatus: string,
  ): Promise<void> {
    if (!bookingId) return;
    const doc = await this.identityModel
      .findOne({
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
        'retention.status': { $ne: IdentityRetentionStatus.Purged },
      })
      .exec();
    if (!doc) return;

    const status = String(newStatus || '').toUpperCase();
    const now = new Date();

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
      return;
    }

    const wasLegalHold =
      doc.retention?.status === IdentityRetentionStatus.LegalHold;
    const isTerminal =
      status === BookingStatus.Completed ||
      status === BookingStatus.Cancelled ||
      status === BookingStatus.Refunded ||
      status === BookingStatus.PartiallyRefunded;

    if (isTerminal) {
      const expiresAt = new Date(now.getTime() + this.getBookingRetentionMs());
      doc.retention = {
        ...doc.retention,
        status: IdentityRetentionStatus.Active,
        expiresAt,
        legalHoldReason: null,
        legalHoldAppliedAt: null,
      };
      doc.markModified('retention');
      await doc.save();
      if (wasLegalHold) {
        await this.auditService.record({
          documentId: doc._id,
          ownerUserId: doc.ownerUserId,
          actorRole: 'SYSTEM',
          action: IdentityAuditAction.LegalHoldReleased,
          purpose: doc.purpose,
          contextId: doc.contextId,
          reason: status,
        });
      }
    } else if (wasLegalHold) {
      doc.retention = {
        ...doc.retention,
        status: IdentityRetentionStatus.Active,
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
        reason: status,
      });
    }
  }

  async adminGetOverview() {
    const [
      totalDocuments,
      activeCount,
      legalHoldCount,
      purgedCount,
      bookingHandoverCount,
      providerKycCount,
      auditStats,
    ] = await Promise.all([
      this.identityModel.countDocuments({}),
      this.identityModel.countDocuments({
        'retention.status': IdentityRetentionStatus.Active,
      }),
      this.identityModel.countDocuments({
        'retention.status': IdentityRetentionStatus.LegalHold,
      }),
      this.identityModel.countDocuments({
        'retention.status': IdentityRetentionStatus.Purged,
      }),
      this.identityModel.countDocuments({
        purpose: IdentityPurpose.BookingHandover,
      }),
      this.identityModel.countDocuments({
        purpose: IdentityPurpose.ProviderKyc,
      }),
      this.auditService.getAdminStats(),
    ]);

    return {
      documents: {
        total: totalDocuments,
        active: activeCount,
        legalHold: legalHoldCount,
        purged: purgedCount,
        bookingHandover: bookingHandoverCount,
        providerKyc: providerKycCount,
      },
      audit: auditStats,
      policy: {
        bookingRetentionHours: this.getBookingRetentionHours(),
        kycRetentionHours: this.getKycRetentionHours(),
        hourlyViewLimit: this.getHourlyViewLimit(),
        activeKeyId: this.cryptoService.getActiveKeyId(),
        encryptionAlgorithm: 'AES-256-GCM',
      },
    };
  }

  async adminListDocuments(query: {
    purpose?: string;
    retentionStatus?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (query.purpose && query.purpose !== 'ALL') {
      filter.purpose = query.purpose;
    }
    if (query.retentionStatus && query.retentionStatus !== 'ALL') {
      filter['retention.status'] = query.retentionStatus;
    }
    if (query.search?.trim()) {
      const escaped = query.search
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [
        { contextCode: regex },
        { contextId: regex },
        { 'extracted.fullName': regex },
        { 'extracted.idNumberMasked': regex },
      ];
    }

    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit || 20)));
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      this.identityModel
        .find(filter)
        .sort({ updatedAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .select(
          '-encryption.encryptedDek -extracted.idNumberEncrypted',
        )
        .lean()
        .exec(),
      this.identityModel.countDocuments(filter),
    ]);

    const nowMs = Date.now();
    return {
      items: docs.map((doc: any) => {
        const isPurged =
          doc.retention?.status === IdentityRetentionStatus.Purged;
        const expiresAt = doc.retention?.expiresAt
          ? new Date(doc.retention.expiresAt)
          : null;
        const remainingSeconds =
          !isPurged && expiresAt
            ? Math.max(0, Math.floor((expiresAt.getTime() - nowMs) / 1000))
            : null;
        return {
          documentId: doc._id.toString(),
          purpose: doc.purpose,
          contextId: doc.contextId,
          contextCode: doc.contextCode ?? null,
          fullName: doc.extracted?.fullName ?? null,
          idNumberMasked: doc.extracted?.idNumberMasked ?? null,
          ocrStatus:
            doc.extracted?.ocrStatus ?? IdentityOcrSummaryStatus.NotStarted,
          encryptionAlgorithm: doc.encryption?.algorithm ?? 'AES-256-GCM',
          encryptionKeyId: isPurged ? null : (doc.encryption?.keyId ?? null),
          hasFrontImage: !isPurged && Boolean(doc.front?.storageKey),
          hasBackImage: !isPurged && Boolean(doc.back?.storageKey),
          consentAccepted: Boolean(doc.consent?.accepted),
          consentVersion: doc.consent?.version ?? null,
          consentedAt: doc.consent?.acceptedAt ?? null,
          retention: {
            status: doc.retention?.status ?? IdentityRetentionStatus.Active,
            expiresAt,
            remainingSeconds,
            legalHoldReason: doc.retention?.legalHoldReason ?? null,
            purgedAt: doc.retention?.purgedAt ?? null,
            purgeReason: doc.retention?.purgeReason ?? null,
          },
          createdAt: doc.createdAt ?? null,
          updatedAt: doc.updatedAt ?? null,
        };
      }),
      total,
      page,
      limit,
    };
  }
}
