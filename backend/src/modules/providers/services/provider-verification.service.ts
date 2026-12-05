import { createSafeRegex } from '../../../common/utils/regex.util';
import { sanitizeRealAvatarUrl } from '../../../common/utils/media-url.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  InternalServerErrorException,
  Optional,
  ServiceUnavailableException,
  StreamableFile,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { promisify } from 'util';
import { Readable } from 'stream';
import { ClientSession, Model, Types } from 'mongoose';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import {
  AuditLog,
  AuditLogDocument,
} from '../../audit/schemas/audit-log.schema';
import {
  Notification,
  NotificationDocument,
  NotificationType,
} from '../../notifications/schemas/notification.schema';
import { PrivateStorageService } from '../../storage/services/private-storage.service';
import {
  User,
  UserDocument,
  ProviderStatus as UserProviderStatus,
} from '../../users/schemas/user.schema';
import { RefreshToken } from '../../auth/schemas/refresh-token.schema';
import {
  Provider,
  ProviderCapability,
  ProviderStatus,
} from '../schemas/provider.schema';
import {
  DocumentUploadStatus,
  OcrAssessment,
  OcrExecutionStatus,
  OcrStatus,
  ProviderChangeRequestAction,
  ProviderChangeRequestTarget,
  ProviderDocumentType,
  ProviderVerification,
  ProviderVerificationDocument,
  ProviderVerificationDocumentItem,
  ProviderVerificationDocumentVersion,
  VerificationReviewDecision,
  VerificationStatus,
  VerificationType,
} from '../schemas/provider-verification.schema';
import { ProviderOcrOutboxService } from './provider-ocr-outbox.service';
import { ProviderDocumentOcrService } from './provider-document-ocr.service';
import { IdentityAuditAction } from '../../identity/schemas/identity-audit-log.schema';
import { IdentityPurpose } from '../../identity/schemas/identity-document.schema';
import { IdentityAuditService } from '../../identity/services/identity-audit.service';
import { IdentityCryptoService } from '../../identity/services/identity-crypto.service';
import { IdentityWatermarkService } from '../../identity/services/identity-watermark.service';
import {
  IDENTITY_VAULT_BUCKET,
  IdentityService,
} from '../../identity/services/identity.service';
import {
  AcceptProviderVerificationConsentDto,
  AdminReviewDecisionDto,
  ProviderChangeRequestDto,
  CreateProviderVerificationDto,
  UpdateProviderVerificationDto,
} from '../dto/provider-verification.dto';

interface RequestMeta {
  ipAddress?: string | null;
  userAgent?: string | null;
}

interface FileValidationResult {
  mimeType: string;
  extension: string;
  imageWidth?: number;
  imageHeight?: number;
}

interface DocumentStreamResult {
  file: StreamableFile;
  mimeType: string;
  fileName: string;
}

interface TesseractOcrResult {
  text: string;
  confidence: number;
}

interface OcrHttpServiceResponse {
  text?: unknown;
  confidence?: unknown;
}

const execFileAsync = promisify(execFile);

const ACTIVE_VERIFICATION_STATUSES = [
  VerificationStatus.Draft,
  VerificationStatus.Submitted,
  VerificationStatus.UnderReview,
  VerificationStatus.NeedsChanges,
];

const EDITABLE_STATUSES = [
  VerificationStatus.Draft,
  VerificationStatus.NeedsChanges,
];

const REVIEWABLE_STATUSES = [
  VerificationStatus.Submitted,
  VerificationStatus.UnderReview,
];

const OCR_REQUIRED_TYPES = [
  ProviderDocumentType.IdentityCardFront,
  ProviderDocumentType.IdentityCardBack,
];

const OCR_OPTIONAL_TYPES = [
  ProviderDocumentType.BusinessLicense,
  ProviderDocumentType.TaxRegistration,
  ProviderDocumentType.ProfessionalCertificate,
];

@Injectable()
export class ProviderVerificationService {
  private readonly uploadLocks = new Map<string, Promise<unknown>>();

  constructor(
    @InjectModel(ProviderVerification.name)
    private readonly verificationModel: Model<ProviderVerification>,
    @InjectModel(Provider.name)
    private readonly providerModel: Model<Provider>,
    @InjectModel(User.name)
    private readonly userModel: Model<User>,
    @InjectModel(AuditLog.name)
    private readonly auditLogModel: Model<AuditLog>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<Notification>,
    @InjectModel(RefreshToken.name)
    private readonly refreshTokenModel: Model<RefreshToken>,
    private readonly storageService: PrivateStorageService,
    private readonly configService: ConfigService,
    private readonly ocrOutboxService: ProviderOcrOutboxService,
    @Optional()
    private readonly documentOcrService?: ProviderDocumentOcrService,
    @Optional()
    private readonly identityCrypto?: IdentityCryptoService,
    @Optional()
    private readonly identityService?: IdentityService,
    @Optional()
    private readonly identityWatermark?: IdentityWatermarkService,
    @Optional()
    private readonly identityAudit?: IdentityAuditService,
  ) {}

  private isIdentityCardType(documentType: ProviderDocumentType): boolean {
    return (
      documentType === ProviderDocumentType.IdentityCardFront ||
      documentType === ProviderDocumentType.IdentityCardBack
    );
  }

  async createVerification(
    actor: AuthUser,
    dto: CreateProviderVerificationDto,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    if (
      !actor.roles?.includes('CUSTOMER') &&
      !actor.roles?.includes('PROVIDER')
    ) {
      throw new ForbiddenException('CUSTOMER or PROVIDER role is required');
    }
    const user = await this.loadUser(actor.sub);
    if (!user.auth.emailVerified) {
      throw new BadRequestException('Email must be verified');
    }

    const requestedCapabilities = this.validateCapabilities(
      dto.requestedCapabilities,
    );

    const existingProvider = await this.providerModel.findOne({
      userId: user._id,
    });

    if (
      existingProvider &&
      existingProvider.status &&
      existingProvider.status !== ProviderStatus.Active
    ) {
      throw new ForbiddenException(
        'Tài khoản đối tác hiện không ở trạng thái hoạt động, không thể đăng ký mở rộng vai trò.',
      );
    }

    const verificationType = existingProvider
      ? VerificationType.AddCapability
      : VerificationType.NewProvider;

    if (existingProvider) {
      const existingCaps = existingProvider.capabilities || [];
      const hasDuplicateCap = requestedCapabilities.some((cap) =>
        existingCaps.includes(cap),
      );
      if (hasDuplicateCap) {
        throw new BadRequestException('Bạn đã sở hữu vai trò dịch vụ này rồi.');
      }
    }

    const duplicate = await this.verificationModel.findOne({
      userId: user._id,
      verificationType,
      status: { $in: ACTIVE_VERIFICATION_STATUSES },
    });
    if (duplicate) {
      throw new ConflictException(
        'Active provider verification already exists',
      );
    }

    const initialBusinessProfile = existingProvider
      ? {
          businessName:
            existingProvider.businessName ||
            user.profile?.fullName ||
            'Đối tác TàGo',
          ownerName:
            user.profile?.fullName ||
            existingProvider.businessName ||
            'Chủ cơ sở',
          phone: existingProvider.contact?.phone || user.auth?.phone || null,
          email: existingProvider.contact?.email || user.auth?.email || null,
          address: existingProvider.address?.addressLine || null,
          province:
            existingProvider.address?.city ||
            existingProvider.address?.district ||
            'Thừa Thiên Huế',
        }
      : undefined;

    const initialAodaiInfo =
      existingProvider &&
      requestedCapabilities.includes(ProviderCapability.AoDaiRental)
        ? {
            shopName: existingProvider.businessName || null,
            pickupAddress: existingProvider.address?.addressLine || null,
            rentalPolicy: existingProvider.policies?.rentalPolicy || null,
          }
        : undefined;

    const initialPhotographyInfo =
      existingProvider &&
      requestedCapabilities.includes(ProviderCapability.Photography)
        ? {
            studioName: existingProvider.businessName || null,
            workingArea:
              existingProvider.address?.city ||
              existingProvider.address?.addressLine ||
              null,
            photographyStyles: [],
            portfolioUrls: [],
          }
        : undefined;

    const verification = await this.verificationModel.create({
      userId: user._id,
      ...(existingProvider ? { providerId: existingProvider._id } : {}),
      verificationType,
      requestedCapabilities,
      status: VerificationStatus.Draft,
      ...(initialBusinessProfile
        ? { businessProfile: initialBusinessProfile }
        : {}),
      ...(initialAodaiInfo ? { aodaiInfo: initialAodaiInfo } : {}),
      ...(initialPhotographyInfo
        ? { photographyInfo: initialPhotographyInfo }
        : {}),
      documents: this.buildRequiredDocumentItems(
        requestedCapabilities,
        verificationType,
      ),
      statusTimeline: [
        {
          fromStatus: null,
          toStatus: VerificationStatus.Draft,
          changedBy: user._id,
          changedAt: new Date(),
          reason:
            verificationType === VerificationType.AddCapability
              ? 'Capability upgrade verification created'
              : 'Provider verification created',
        },
      ],
    });

    await this.writeAudit(
      actor,
      'CREATE_PROVIDER_VERIFICATION',
      verification._id,
      {},
      { requestedCapabilities, verificationType },
      meta,
    );

    return {
      verificationId: verification._id,
      status: verification.status,
      verificationType: verification.verificationType,
      requestedCapabilities: verification.requestedCapabilities,
      requiredDocuments: verification.documents
        .filter((document) => document.required)
        .map((document) => document.documentType),
    };
  }

  async getCurrentVerification(
    actor: AuthUser,
  ): Promise<Record<string, unknown> | null> {
    if (
      !actor.roles?.includes('CUSTOMER') &&
      !actor.roles?.includes('PROVIDER')
    ) {
      throw new ForbiddenException('CUSTOMER or PROVIDER role is required');
    }
    const verification = await this.verificationModel
      .findOne({
        userId: this.toObjectId(actor.sub),
        verificationType: {
          $in: [VerificationType.NewProvider, VerificationType.AddCapability],
        },
        status: { $in: ACTIVE_VERIFICATION_STATUSES },
      })
      .sort({ createdAt: -1 });

    return verification ? this.toDetailResponse(verification, false) : null;
  }

  async getCapabilityUpgradeStatus(
    actor: AuthUser,
  ): Promise<Record<string, unknown>> {
    if (
      !actor.roles?.includes('PROVIDER') &&
      !actor.roles?.includes('CUSTOMER')
    ) {
      throw new ForbiddenException('CUSTOMER or PROVIDER role is required');
    }

    const userObjectId = this.toObjectId(actor.sub);
    const existingProvider = await this.providerModel.findOne({
      userId: userObjectId,
    });
    const activeCapabilities = existingProvider?.capabilities ?? [];

    const [activeUpgrade, recentRejected] = await Promise.all([
      this.verificationModel
        .findOne({
          userId: userObjectId,
          verificationType: VerificationType.AddCapability,
          status: { $in: ACTIVE_VERIFICATION_STATUSES },
        })
        .sort({ createdAt: -1 }),
      this.verificationModel
        .findOne({
          userId: userObjectId,
          verificationType: VerificationType.AddCapability,
          status: VerificationStatus.Rejected,
        })
        .sort({ updatedAt: -1, createdAt: -1 }),
    ]);

    const shouldIncludeRejected = Boolean(
      recentRejected &&
        !activeUpgrade &&
        recentRejected.requestedCapabilities.some(
          (cap) => !activeCapabilities.includes(cap),
        ),
    );

    return {
      providerStatus: existingProvider?.status ?? null,
      activeCapabilities,
      currentUpgrade: activeUpgrade
        ? this.toDetailResponse(activeUpgrade, false)
        : null,
      latestRejectedUpgrade:
        shouldIncludeRejected && recentRejected
          ? this.toDetailResponse(recentRejected, false)
          : null,
    };
  }

  async getVerification(
    actor: AuthUser,
    id: string,
  ): Promise<Record<string, unknown>> {
    const verification = await this.loadVerification(id);
    this.assertOwnerOrAdmin(actor, verification);
    return this.toDetailResponse(verification, this.isAdmin(actor));
  }

  async updateVerification(
    actor: AuthUser,
    id: string,
    dto: UpdateProviderVerificationDto,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const verification = await this.loadOwnedEditableVerification(actor, id);
    const oldCapabilities = [...verification.requestedCapabilities];

    if (dto.requestedCapabilities) {
      const nextCapabilities = this.validateCapabilities(
        dto.requestedCapabilities,
      );
      if (verification.verificationType === VerificationType.AddCapability) {
        const existingProvider = await this.providerModel.findOne({
          userId: verification.userId,
        });
        const existingCaps = existingProvider?.capabilities || [];
        if (nextCapabilities.some((cap) => existingCaps.includes(cap))) {
          throw new BadRequestException(
            'Bạn đã sở hữu vai trò dịch vụ này rồi.',
          );
        }
      }
      const hasUploadedDocument = verification.documents.some((document) =>
        document.versions.some(
          (version) => version.uploadStatus === DocumentUploadStatus.Uploaded,
        ),
      );
      if (hasUploadedDocument) {
        throw new ConflictException(
          'requestedCapabilities cannot change after document upload',
        );
      }

      verification.requestedCapabilities = nextCapabilities;
      verification.documents = this.buildRequiredDocumentItems(
        nextCapabilities,
        verification.verificationType,
      );
    }

    if (dto.businessProfile) {
      verification.businessProfile = {
        ...verification.businessProfile,
        ...dto.businessProfile,
      };
    }
    if (dto.aodaiInfo) {
      verification.aodaiInfo = {
        ...verification.aodaiInfo,
        ...dto.aodaiInfo,
      };
    }
    if (dto.photographyInfo) {
      verification.photographyInfo = {
        ...verification.photographyInfo,
        ...dto.photographyInfo,
      };
    }

    verification.verificationRevision += 1;
    await verification.save();

    if (dto.requestedCapabilities) {
      await this.writeAudit(
        actor,
        'CHANGE_PROVIDER_VERIFICATION_CAPABILITIES',
        verification._id,
        { requestedCapabilities: oldCapabilities },
        { requestedCapabilities: verification.requestedCapabilities },
        meta,
      );
    }

    await this.writeAudit(
      actor,
      'UPDATE_PROVIDER_VERIFICATION',
      verification._id,
      {},
      { fields: Object.keys(dto) },
      meta,
    );

    return this.toDetailResponse(verification, false);
  }

  async acceptConsent(
    actor: AuthUser,
    id: string,
    dto: AcceptProviderVerificationConsentDto,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const verification = await this.loadOwnedEditableVerification(actor, id);
    verification.consent = {
      accepted: true,
      version: dto.version,
      acceptedAt: new Date(),
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    };
    await verification.save();

    await this.writeAudit(
      actor,
      'ACCEPT_PROVIDER_VERIFICATION_CONSENT',
      verification._id,
      {},
      { version: dto.version },
      meta,
    );

    return {
      accepted: true,
      version: verification.consent.version,
      acceptedAt: verification.consent.acceptedAt,
    };
  }

  async uploadDocument(
    actor: AuthUser,
    id: string,
    documentType: ProviderDocumentType,
    file: Express.Multer.File | undefined,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    if (!file) {
      throw new BadRequestException('Document file is required');
    }
    if (documentType === ProviderDocumentType.Passport) {
      throw new BadRequestException(
        'Hệ thống hiện chỉ tiếp nhận ảnh Căn cước công dân (mặt trước và mặt sau), không hỗ trợ tải lên Hộ chiếu.',
      );
    }

    return this.withUploadLock(id, async () => {
      const verification = await this.loadOwnedEditableVerification(actor, id);
      if (!verification.consent?.accepted) {
        throw new BadRequestException('Consent not accepted');
      }

      const validation = this.validateFile(file);
      if (
        this.isIdentityCardType(documentType) &&
        validation.mimeType === 'application/pdf'
      ) {
        throw new BadRequestException(
          'Ảnh CCCD chỉ chấp nhận định dạng ảnh JPG, PNG hoặc WEBP (không nhận file PDF).',
        );
      }
      let bufferForChecksum = file.buffer;
      let cleanMimeType = validation.mimeType;
      let cleanExtension = validation.extension;
      let cleanWidth = validation.imageWidth;
      let cleanHeight = validation.imageHeight;

      const useEncryptedIdentityVault =
        this.isIdentityCardType(documentType) &&
        Boolean(this.identityCrypto) &&
        Boolean(this.identityService);

      if (useEncryptedIdentityVault && validation.mimeType !== 'application/pdf') {
        const cleaned = await this.identityCrypto!.stripExifAndNormalize(
          file.buffer,
          validation.mimeType,
        );
        bufferForChecksum = cleaned.buffer;
        cleanMimeType = cleaned.mimeType;
        cleanExtension = cleaned.extension;
        cleanWidth = cleaned.width ?? validation.imageWidth;
        cleanHeight = cleaned.height ?? validation.imageHeight;
      }

      const checksum = createHash('sha256').update(bufferForChecksum).digest('hex');
      const document = this.getOrCreateDocumentItem(verification, documentType);
      const now = new Date();
      const previousCurrentVersion = document.currentVersion ?? 0;
      const nextVersionNo = previousCurrentVersion + 1;
      const bucket = useEncryptedIdentityVault
        ? IDENTITY_VAULT_BUCKET
        : this.providerDocumentBucket();
      const storageKey = this.buildStorageKey(
        verification._id.toString(),
        documentType,
        nextVersionNo,
        cleanExtension,
      );

      for (const version of document.versions) {
        if (version.isCurrent) {
          version.isCurrent = false;
          version.replacedAt = now;
        }
      }

      let encryptionMeta: {
        algorithm: string;
        keyId: string;
        encryptedDek: string | null;
      } | null = null;
      let identityDocumentId: string | null = null;

      if (useEncryptedIdentityVault) {
        encryptionMeta =
          await this.identityService!.getOrInitEncryptionForKycVerification(
            verification._id.toString(),
          );
        const dek = this.identityCrypto!.unwrapDek(
          encryptionMeta.encryptedDek,
          encryptionMeta.keyId,
        );
        const encryptedPayload = this.identityCrypto!.encryptBufferWithDek(
          bufferForChecksum,
          dek,
        );
        await this.storageService.uploadPrivateFile(
          bucket,
          storageKey,
          encryptedPayload,
          'application/octet-stream',
        );
        const synced = await this.identityService!.syncProviderKycDocument({
          verificationId: verification._id.toString(),
          ownerUserId: verification.userId,
          side:
            documentType === ProviderDocumentType.IdentityCardBack
              ? 'back'
              : 'front',
          storedSide: {
            bucket,
            storageKey,
            mimeType: cleanMimeType,
            size: bufferForChecksum.length,
            sha256: checksum,
            uploadedAt: now,
          },
          encryption: encryptionMeta,
          ownerName: verification.businessProfile?.ownerName ?? null,
          consent: verification.consent,
          actor,
          meta,
        });
        identityDocumentId = synced._id.toString();
      } else {
        // 1. Upload file to private storage first
        await this.storageService.uploadPrivateFile(
          bucket,
          storageKey,
          bufferForChecksum,
          cleanMimeType,
        );
      }

      // 2. Create version with Uploaded status and save to DB
      const newVersion: ProviderVerificationDocumentVersion = {
        versionNo: nextVersionNo,
        isCurrent: true,
        uploadStatus: DocumentUploadStatus.Uploaded,
        storageProvider: 'MINIO',
        bucket,
        storageKey,
        originalFileName: file.originalname,
        mimeType: cleanMimeType,
        size: bufferForChecksum.length,
        checksum,
        identityDocumentId,
        encryption: encryptionMeta,
        fileValidation: {
          mimeType: cleanMimeType,
          imageWidth: cleanWidth,
          imageHeight: cleanHeight,
        },
        ocrStatus: OcrStatus.NotStarted,
        ocrConfidence: null,
        extractedFields: {},
        mismatchFlags: [],
        ocr: {
          executionStatus: OcrExecutionStatus.NotStarted,
          assessment: null,
          activeAttemptId: null,
          operationId: null,
          retryCount: 0,
          warningCodes: [],
          qualityIssues: [],
        },
        uploadedAt: new Date(),
        processedAt: null,
        replacedAt: null,
        deletedAt: null,
      };

      document.versions.push(newVersion);
      document.currentVersion = nextVersionNo;
      const currentVersion = document.versions.find(
        (version) => version.versionNo === nextVersionNo && version.isCurrent,
      );
      if (!currentVersion)
        throw new InternalServerErrorException(
          'Unable to create document version',
        );
      let ocrRequest: { attemptId: string; operationId: string } | null = null;
      const isOcrDoc = this.isOcrApplicable(documentType);
      const useOutboxOcr = this.ocrOutboxService.isEnabled() && isOcrDoc;
      const useDirectAutoOcr =
        !useOutboxOcr &&
        isOcrDoc &&
        Boolean(this.documentOcrService) &&
        Boolean(this.configService.get<string>('OCR_SERVICE_URL'));

      const persist = async (session?: ClientSession) => {
        if (useOutboxOcr) {
          ocrRequest = await this.ocrOutboxService.createRequest(
            verification._id,
            documentType,
            nextVersionNo,
            session,
          );
          currentVersion.ocr = {
            executionStatus: OcrExecutionStatus.NotStarted,
            assessment: null,
            activeAttemptId: ocrRequest.attemptId,
            operationId: ocrRequest.operationId,
            retryCount: 0,
            warningCodes: [],
            qualityIssues: [],
          };
        } else if (useDirectAutoOcr) {
          currentVersion.ocrStatus = OcrStatus.Processing;
          currentVersion.ocr = {
            executionStatus: OcrExecutionStatus.Processing,
            assessment: null,
            activeAttemptId: null,
            operationId: randomUUID(),
            startedAt: now,
            heartbeatAt: now,
            retryCount: 0,
            warningCodes: [],
            qualityIssues: [],
          };
        }
        verification.markModified('documents');
        await verification.save({ session });
      };
      if (useOutboxOcr) {
        const session = await this.verificationModel.db.startSession();
        try {
          await session.withTransaction(() => persist(session));
        } finally {
          await session.endSession();
        }
        // Dispatch immediately instead of waiting for the 10-second cron interval
        this.ocrOutboxService.triggerDispatch();
      } else {
        await persist();
        if (useDirectAutoOcr && this.documentOcrService) {
          const verificationIdStr = verification._id.toString();
          setImmediate(() => {
            void this.documentOcrService
              ?.processDirect(verificationIdStr, documentType, nextVersionNo)
              .catch(() => undefined);
          });
        }
      }
      await this.writeAudit(
        actor,
        'UPLOAD_PROVIDER_VERIFICATION_DOCUMENT',
        verification._id,
        {},
        { documentType, versionNo: nextVersionNo },
        meta,
      );
      await this.writeAudit(
        actor,
        'DOCUMENT_VERSION_CREATED',
        verification._id,
        {},
        { documentType, versionNo: nextVersionNo },
        meta,
      );

      return {
        documentType,
        versionNo: nextVersionNo,
        uploadStatus: DocumentUploadStatus.Uploaded,
        ocrStatus: OcrStatus.NotStarted,
        executionStatus: currentVersion.ocr?.executionStatus ?? null,
        operationId: currentVersion.ocr?.operationId ?? null,
      };
    });
  }

  async listDocuments(
    actor: AuthUser,
    id: string,
  ): Promise<Record<string, unknown>> {
    const verification = await this.loadVerification(id);
    this.assertOwnerOrAdmin(actor, verification);
    return {
      documents: verification.documents.map((document) =>
        this.toDocumentSummary(document, this.isAdmin(actor), false),
      ),
    };
  }

  async listDocumentVersions(
    actor: AuthUser,
    id: string,
    documentType: ProviderDocumentType,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const verification = await this.loadVerification(id);
    this.assertOwnerOrAdmin(actor, verification);
    const document = this.findDocumentItem(verification, documentType);
    if (!document) {
      throw new NotFoundException('Document not found');
    }

    if (this.isAdmin(actor)) {
      await this.writeAudit(
        actor,
        'VIEW_PROVIDER_VERIFICATION_VERSION_HISTORY',
        verification._id,
        {},
        { documentType },
        meta,
      );
    }

    return {
      documentType,
      versions: document.versions.map((version) =>
        this.toVersionSummary(version, this.isAdmin(actor)),
      ),
    };
  }

  async viewDocument(
    actor: AuthUser,
    id: string,
    documentType: ProviderDocumentType,
    meta: RequestMeta,
    versionNo?: number,
    reason?: string,
  ): Promise<DocumentStreamResult> {
    const verification = await this.loadVerification(id);
    if (!this.canAccessVerification(actor, verification)) {
      await this.writeAudit(
        actor,
        'FAILED_PROVIDER_VERIFICATION_DOCUMENT_ACCESS',
        verification._id,
        {},
        { documentType, versionNo },
        meta,
      );
      if (this.isIdentityCardType(documentType) && this.identityAudit) {
        await this.identityAudit.record({
          ownerUserId: verification.userId,
          actorUserId: actor.sub,
          actorRole: this.isAdmin(actor) ? 'ADMIN' : 'UNAUTHORIZED',
          actorLabel: actor.email,
          action: IdentityAuditAction.ViewDenied,
          purpose: IdentityPurpose.ProviderKyc,
          contextId: verification._id.toString(),
          side:
            documentType === ProviderDocumentType.IdentityCardBack
              ? 'back'
              : 'front',
          denialReason: 'NOT_OWNER_OR_ADMIN',
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        });
      }
      throw new ForbiddenException('Not owner or admin');
    }

    const document = this.findDocumentItem(verification, documentType);
    if (!document) {
      throw new NotFoundException('Document not found');
    }
    const version =
      versionNo === undefined
        ? document.versions.find((item) => item.isCurrent)
        : document.versions.find((item) => item.versionNo === versionNo);
    if (!version) {
      throw new NotFoundException('Document version not found');
    }
    if (version.uploadStatus === DocumentUploadStatus.Deleted) {
      throw new GoneException(
        'Ảnh CCCD gốc đã được tự động xóa theo chính sách lưu trữ ngắn hạn 72 giờ.',
      );
    }
    if (version.uploadStatus !== DocumentUploadStatus.Uploaded) {
      throw new ConflictException('Document upload is not completed');
    }

    const isCccdDoc = this.isIdentityCardType(documentType);
    const cccdSide: 'front' | 'back' =
      documentType === ProviderDocumentType.IdentityCardBack ? 'back' : 'front';
    let validatedAdminReason: string | null = null;
    if (isCccdDoc && this.identityService) {
      await this.identityService.assertViewRateLimit(
        actor,
        IdentityPurpose.ProviderKyc,
        verification._id.toString(),
        cccdSide,
        meta,
      );
      if (this.isAdmin(actor)) {
        validatedAdminReason =
          await this.identityService.assertAdminBreakGlassReason({
            actor,
            documentId: version.identityDocumentId ?? null,
            ownerUserId: verification.userId,
            purpose: IdentityPurpose.ProviderKyc,
            contextId: verification._id.toString(),
            side: cccdSide,
            reason,
            meta,
          });
      }
    }

    const rawStream = await this.storageService.readPrivateFile(
      version.bucket,
      version.storageKey,
    );
    let outputBuffer = await this.streamToBuffer(rawStream);
    let outputMimeType = version.mimeType;

    if (this.identityCrypto) {
      outputBuffer = this.identityCrypto.decryptBuffer(
        outputBuffer,
        version.encryption,
      );
    }

    let watermarkApplied = false;
    if (
      this.isIdentityCardType(documentType) &&
      this.identityWatermark &&
      outputMimeType !== 'application/pdf'
    ) {
      outputBuffer = await this.identityWatermark.applyWatermark(outputBuffer, {
        viewerLabel: this.isAdmin(actor)
          ? `ADMIN ${actor.email || actor.sub.slice(-6)}`
          : `OWNER ${actor.email || actor.sub.slice(-6)}`,
        contextLabel: `KYC-${verification._id.toString().slice(-6).toUpperCase()}`,
      });
      outputMimeType = 'image/jpeg';
      watermarkApplied = true;
    }

    await this.writeAudit(
      actor,
      'VIEW_PROVIDER_VERIFICATION_DOCUMENT',
      verification._id,
      {},
      { documentType, versionNo: version.versionNo, watermarkApplied },
      meta,
    );

    if (this.isIdentityCardType(documentType) && this.identityAudit) {
      await this.identityAudit.record({
        documentId: version.identityDocumentId ?? null,
        ownerUserId: verification.userId,
        actorUserId: actor.sub,
        actorRole: this.isAdmin(actor) ? 'ADMIN' : 'CUSTOMER',
        actorLabel: actor.email,
        action: IdentityAuditAction.ViewGranted,
        purpose: IdentityPurpose.ProviderKyc,
        contextId: verification._id.toString(),
        side:
          documentType === ProviderDocumentType.IdentityCardBack
            ? 'back'
            : 'front',
        reason:
          validatedAdminReason ??
          reason?.trim() ??
          (this.isAdmin(actor) ? 'KYC_REVIEW' : 'OWNER_SELF_VIEW'),
        watermarkApplied,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
    }

    return {
      file: new StreamableFile(outputBuffer),
      mimeType: outputMimeType,
      fileName: version.originalFileName,
    };
  }

  async runOcr(
    actor: AuthUser,
    id: string,
    documentType: ProviderDocumentType,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const verification = await this.loadVerification(id);
    this.assertOwnerOrAdmin(actor, verification);
    if (
      !OCR_REQUIRED_TYPES.includes(documentType) &&
      !OCR_OPTIONAL_TYPES.includes(documentType)
    ) {
      throw new ConflictException('OCR not applicable for this document type');
    }

    const version = this.getDocumentVersion(verification, documentType);
    if (version.uploadStatus !== DocumentUploadStatus.Uploaded) {
      throw new ConflictException('Upload not completed');
    }

    await this.assertOcrRateLimit(actor, verification._id, documentType);
    if (this.ocrOutboxService.isEnabled()) {
      if (version.ocr?.executionStatus === OcrExecutionStatus.Processing) {
        throw new ConflictException(
          'OCR is already processing for this document',
        );
      }
      let request: { attemptId: string; operationId: string };
      const session = await this.verificationModel.db.startSession();
      try {
        request = await session.withTransaction(async () => {
          const queuedRequest = await this.ocrOutboxService.createRequest(
            verification._id,
            documentType,
            version.versionNo,
            session,
          );
          version.ocr = {
            executionStatus: OcrExecutionStatus.NotStarted,
            assessment: null,
            activeAttemptId: queuedRequest.attemptId,
            operationId: queuedRequest.operationId,
            retryCount: (version.ocr?.retryCount ?? 0) + 1,
            warningCodes: [],
            qualityIssues: [],
          };
          version.ocrStatus = OcrStatus.NotStarted;
          verification.markModified('documents');
          await verification.save({ session });
          return queuedRequest;
        });
      } finally {
        await session.endSession();
      }
      if (!request)
        throw new ServiceUnavailableException(
          'Không thể xếp hàng xử lý OCR. Vui lòng thử lại sau.',
        );
      // Dispatch immediately instead of waiting for the 10-second outbox cron
      this.ocrOutboxService.triggerDispatch();
      await this.writeAudit(
        actor,
        'RUN_PROVIDER_VERIFICATION_OCR',
        verification._id,
        {},
        {
          documentType,
          versionNo: version.versionNo,
          stage: 'QUEUED',
          operationId: request.operationId,
        },
        meta,
      );
      return {
        accepted: true,
        operationId: request.operationId,
        executionStatus: OcrExecutionStatus.NotStarted,
      };
    }
    await this.writeAudit(
      actor,
      'RUN_PROVIDER_VERIFICATION_OCR',
      verification._id,
      {},
      { documentType, versionNo: version.versionNo, stage: 'STARTED' },
      meta,
    );

    // Prefer unified high-accuracy OCR engine (sharp preprocessing + structured Vietnamese extraction) when available
    if (
      this.documentOcrService &&
      this.configService.get<string>('OCR_SERVICE_URL')
    ) {
      try {
        const directResult = await this.documentOcrService.processDirect(
          verification._id.toString(),
          documentType,
          version.versionNo,
        );
        if (directResult) {
          await this.writeAudit(
            actor,
            'PROVIDER_VERIFICATION_OCR_RESULT',
            verification._id,
            {},
            {
              documentType,
              versionNo: version.versionNo,
              ocrStatus: directResult.ocrStatus,
              mismatchFlags: directResult.mismatchFlags,
            },
            meta,
          );
          return directResult;
        }
      } catch (error) {
        await this.writeAudit(
          actor,
          'PROVIDER_VERIFICATION_OCR_RESULT',
          verification._id,
          {},
          {
            documentType,
            versionNo: version.versionNo,
            ocrStatus: OcrStatus.Failed,
            errorCode: this.ocrErrorCode(error),
          },
          meta,
        );
        throw new ServiceUnavailableException(
          'Dịch vụ OCR tạm thời không khả dụng. Vui lòng thử lại sau.',
        );
      }
    }

    version.ocrStatus = OcrStatus.Processing;
    verification.markModified('documents');
    await verification.save();

    try {
      const ocrResult = await this.extractSafeOcrResult(
        version,
        verification,
        documentType,
      );

      version.ocrStatus = ocrResult.ocrStatus;
      version.ocrConfidence = ocrResult.ocrConfidence;
      version.extractedFields = ocrResult.extractedFields;
      version.mismatchFlags = ocrResult.mismatchFlags;
      version.processedAt = new Date();
      version.ocr = {
        ...(version.ocr ?? {
          retryCount: 0,
          warningCodes: [],
          qualityIssues: [],
        }),
        executionStatus:
          ocrResult.ocrStatus === OcrStatus.Failed
            ? OcrExecutionStatus.Failed
            : OcrExecutionStatus.Succeeded,
        assessment:
          ocrResult.ocrStatus === OcrStatus.Passed
            ? OcrAssessment.Passed
            : ocrResult.ocrStatus === OcrStatus.Failed
              ? OcrAssessment.ReuploadRequired
              : OcrAssessment.ManualReview,
        completedAt: version.processedAt,
        warningCodes: ocrResult.mismatchFlags,
      };
      verification.markModified('documents');
      await verification.save();

      await this.writeAudit(
        actor,
        'PROVIDER_VERIFICATION_OCR_RESULT',
        verification._id,
        {},
        {
          documentType,
          versionNo: version.versionNo,
          ocrStatus: version.ocrStatus,
          mismatchFlags: version.mismatchFlags,
        },
        meta,
      );

      return {
        ocrStatus: version.ocrStatus,
        ocrConfidence: version.ocrConfidence,
        extractedFields: version.extractedFields,
        mismatchFlags: version.mismatchFlags,
      };
    } catch (error) {
      version.ocrStatus = OcrStatus.NotStarted;
      version.ocrConfidence = null;
      version.extractedFields = {};
      version.mismatchFlags = [];
      verification.markModified('documents');
      await verification.save();
      await this.writeAudit(
        actor,
        'PROVIDER_VERIFICATION_OCR_RESULT',
        verification._id,
        {},
        {
          documentType,
          versionNo: version.versionNo,
          ocrStatus: OcrStatus.NotStarted,
          errorCode: this.ocrErrorCode(error),
        },
        meta,
      );
      throw error;
    }
  }

  async submitVerification(
    actor: AuthUser,
    id: string,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    const verification = await this.loadOwnedEditableVerification(actor, id);
    this.validateReadyForSubmitOrApproval(verification, 'submit');

    const previousStatus = verification.status;
    verification.status = VerificationStatus.Submitted;
    verification.submittedAt = new Date();
    this.addTimeline(
      verification,
      previousStatus,
      VerificationStatus.Submitted,
      actor.sub,
      'Submitted by customer',
    );
    await verification.save();

    await this.writeAudit(
      actor,
      'SUBMIT_PROVIDER_VERIFICATION',
      verification._id,
      { status: previousStatus },
      { status: verification.status },
      meta,
    );
    const isUpgrade =
      verification.verificationType === VerificationType.AddCapability;
    const capLabels = this.formatCapabilityLabels(
      verification.requestedCapabilities,
    );
    await this.notifyUser(
      verification.userId,
      isUpgrade
        ? 'Yêu cầu mở rộng vai trò đã được gửi'
        : 'Hồ sơ đăng ký đối tác đã được gửi',
      isUpgrade
        ? `Yêu cầu mở rộng vai trò (${capLabels}) của bạn đã được gửi và đang chờ xét duyệt.`
        : 'Hồ sơ đăng ký đối tác của bạn đã được gửi và đang chờ xét duyệt.',
      {
        verificationId: verification._id.toString(),
        verificationType: verification.verificationType,
      },
    );

    return {
      status: verification.status,
      submittedAt: verification.submittedAt,
    };
  }

  async adminList(
    actor: AuthUser,
    query?: {
      status?: string;
      search?: string;
      capability?: string;
      province?: string;
      verificationType?: string;
      page?: number;
      limit?: number;
    },
  ): Promise<Record<string, unknown>> {
    this.requireAdmin(actor);

    const [total, submitted, underReview, needsChanges, approved, rejected] =
      await Promise.all([
        this.verificationModel.countDocuments({}),
        this.verificationModel.countDocuments({
          status: VerificationStatus.Submitted,
        }),
        this.verificationModel.countDocuments({
          status: VerificationStatus.UnderReview,
        }),
        this.verificationModel.countDocuments({
          status: VerificationStatus.NeedsChanges,
        }),
        this.verificationModel.countDocuments({
          status: VerificationStatus.Approved,
        }),
        this.verificationModel.countDocuments({
          status: VerificationStatus.Rejected,
        }),
      ]);

    const filter: Record<string, any> = {};

    if (query?.status && query.status !== 'ALL') {
      filter.status = query.status;
    }

    if (query?.capability && query.capability !== 'ALL') {
      filter.requestedCapabilities = query.capability;
    }

    if (query?.verificationType && query.verificationType !== 'ALL') {
      filter.verificationType = query.verificationType;
    }

    if (query?.province && query.province !== 'ALL') {
      const provinceRegex = createSafeRegex(query.province);
      if (provinceRegex) {
        filter['businessProfile.province'] = provinceRegex;
      }
    }

    if (query?.search && query.search.trim()) {
      const regex = createSafeRegex(query.search);
      if (regex) {
        filter.$or = [
          { 'businessProfile.businessName': regex },
          { partnerCode: regex },
          { 'businessProfile.ownerName': regex },
          { 'businessProfile.phone': regex },
          { 'businessProfile.taxCode': regex },
          { 'businessProfile.email': regex },
        ];
      }
    }

    const page = Math.max(1, query?.page || 1);
    const limit = Math.max(1, query?.limit || 8);
    const skip = (page - 1) * limit;

    const filteredTotal = await this.verificationModel.countDocuments(filter);
    const verifications = await this.verificationModel
      .find(filter)
      .sort({ submittedAt: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit);

    const upgradeUserIds = verifications
      .filter((v) => v.verificationType === VerificationType.AddCapability)
      .map((v) => v.userId);
    const existingCapsByUserId = new Map<string, ProviderCapability[]>();
    if (upgradeUserIds.length > 0 && typeof this.providerModel.find === 'function') {
      const existingProviders = await this.providerModel
        .find({ userId: { $in: upgradeUserIds } })
        .select('userId capabilities');
      for (const p of existingProviders) {
        existingCapsByUserId.set(p.userId.toString(), p.capabilities ?? []);
      }
    }

    return {
      items: verifications.map((verification) =>
        this.toListItemResponse(
          verification,
          existingCapsByUserId.get(verification.userId.toString()),
        ),
      ),
      total: filteredTotal,
      page,
      limit,
      totalPages: Math.ceil(filteredTotal / limit) || 1,
      metrics: {
        total,
        submitted,
        underReview,
        needsChanges,
        approved,
        rejected,
      },
    };
  }

  async addInternalNote(
    actor: AuthUser,
    id: string,
    content: string,
  ): Promise<Record<string, unknown>> {
    this.requireAdmin(actor);
    const verification = await this.loadVerification(id);
    if (!content || !content.trim()) {
      throw new BadRequestException('Nội dung ghi chú không được để trống.');
    }

    const newNote = {
      adminName: actor.email?.split('@')[0] || 'System Admin',
      avatar: null,
      createdAt: new Date(),
      content: content.trim(),
    };

    if (!(verification as any).internalNotes) {
      (verification as any).internalNotes = [];
    }
    (verification as any).internalNotes.unshift(newNote);
    verification.markModified('internalNotes');
    await verification.save();

    return {
      success: true,
      internalNotes: this.sanitizeInternalNotes((verification as any).internalNotes),
    };
  }

  async adminDetail(
    actor: AuthUser,
    id: string,
  ): Promise<Record<string, unknown>> {
    this.requireAdmin(actor);
    const verification = await this.loadVerification(id);
    let existingCapabilities: ProviderCapability[] | undefined;
    if (verification.verificationType === VerificationType.AddCapability) {
      const existingProvider = await this.providerModel.findOne({
        userId: verification.userId,
      });
      existingCapabilities = existingProvider?.capabilities ?? [];
    }
    return this.toDetailResponse(verification, true, existingCapabilities);
  }

  async adminStartReview(
    actor: AuthUser,
    id: string,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    this.requireAdmin(actor);
    const verification = await this.loadVerification(id);
    if (verification.status !== VerificationStatus.Submitted) {
      throw new ConflictException('Invalid verification status');
    }

    this.transitionStatus(
      verification,
      VerificationStatus.UnderReview,
      actor.sub,
      'Admin started review',
    );
    await verification.save();

    await this.writeAudit(
      actor,
      'START_PROVIDER_VERIFICATION_REVIEW',
      verification._id,
      { status: VerificationStatus.Submitted },
      { status: VerificationStatus.UnderReview },
      meta,
    );

    return { status: verification.status };
  }

  async adminApprove(
    actor: AuthUser,
    id: string,
    dto: AdminReviewDecisionDto,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    this.requireAdmin(actor);
    const verification = await this.loadVerification(id);
    this.assertReviewable(verification);
    this.validateReadyForSubmitOrApproval(verification, 'approve');

    const existingProvider = await this.providerModel.findOne({
      userId: verification.userId,
      status: ProviderStatus.Active,
    });

    let provider;
    const isUpgrade =
      verification.verificationType === VerificationType.AddCapability;

    if (isUpgrade) {
      if (!existingProvider) {
        throw new NotFoundException(
          'Không tìm thấy tài khoản Provider hoạt động để nâng cấp vai trò.',
        );
      }
      const nextCapabilities = Array.from(
        new Set([
          ...(existingProvider.capabilities || []),
          ...verification.requestedCapabilities,
        ]),
      );
      existingProvider.capabilities = nextCapabilities;

      if (
        verification.requestedCapabilities.includes(
          ProviderCapability.AoDaiRental,
        )
      ) {
        if (verification.aodaiInfo?.rentalPolicy) {
          existingProvider.policies = {
            ...existingProvider.policies,
            rentalPolicy: verification.aodaiInfo.rentalPolicy,
          };
        }
        if (verification.aodaiInfo?.pickupAddress?.trim()) {
          const pickupAddr = verification.aodaiInfo.pickupAddress.trim();
          const baseAddr = (existingProvider.address?.addressLine ?? '').trim();
          const sameAsBase = !pickupAddr || pickupAddr === baseAddr;
          existingProvider.rentalSettings = {
            ...(existingProvider.rentalSettings ?? {}),
            useBusinessAddressForPickup: sameAsBase,
            pickupLocation: sameAsBase
              ? null
              : {
                  addressLine: pickupAddr,
                  city: existingProvider.address?.city ?? null,
                },
            turnaroundSlots:
              existingProvider.rentalSettings?.turnaroundSlots ?? 1,
          };
        }
      }
      provider = await existingProvider.save();
    } else {
      if (existingProvider) {
        throw new ConflictException('User already has an active provider');
      }

      provider = await this.providerModel.create({
        userId: verification.userId,
        businessName:
          verification.businessProfile.businessName ??
          verification.aodaiInfo.shopName ??
          verification.photographyInfo.studioName ??
          'Đối tác TàGo',
        capabilities: verification.requestedCapabilities,
        contact: {
          email: verification.businessProfile.email ?? '',
          phone: verification.businessProfile.phone ?? '',
        },
        address: {
          addressLine:
            verification.businessProfile.address ??
            verification.aodaiInfo.pickupAddress ??
            verification.photographyInfo.workingArea ??
            '',
          city: verification.businessProfile.province ?? null,
        },
        media: { images: [] },
        policies: {
          rentalPolicy: verification.aodaiInfo.rentalPolicy ?? null,
        },
        status: ProviderStatus.Active,
        approvedAt: new Date(),
        approvedBy: this.toObjectId(actor.sub),
        rating: { averageRating: 0, totalReviews: 0 },
      });
    }

    const previousStatus = verification.status;
    verification.status = VerificationStatus.Approved;
    verification.providerId = provider._id;
    verification.review = {
      reviewedBy: this.toObjectId(actor.sub),
      reviewedAt: new Date(),
      decision: VerificationReviewDecision.Approved,
      reason: dto.reason ?? null,
      note: dto.note ?? null,
    };
    this.addTimeline(
      verification,
      previousStatus,
      VerificationStatus.Approved,
      actor.sub,
      dto.reason ?? 'Approved by admin',
    );
    await verification.save();

    await this.userModel.findByIdAndUpdate(verification.userId, {
      $addToSet: { roles: 'PROVIDER' },
      $set: {
        defaultRole: 'PROVIDER',
        'provider.providerId': provider._id,
        'provider.providerStatus': UserProviderStatus.Active,
      },
    });

    await this.writeAudit(
      actor,
      'APPROVE_PROVIDER_VERIFICATION',
      verification._id,
      { status: previousStatus },
      { status: VerificationStatus.Approved },
      meta,
    );
    if (this.identityService) {
      await this.identityService
        .scheduleKycRetention(verification._id.toString(), 'APPROVED')
        .catch(() => undefined);
    }
    await this.writeAudit(
      actor,
      isUpgrade
        ? 'UPGRADE_PROVIDER_CAPABILITIES'
        : 'CREATE_PROVIDER_FROM_VERIFICATION',
      provider._id,
      {},
      { verificationId: verification._id, capabilities: provider.capabilities },
      meta,
      'providers',
    );
    const capLabels = this.formatCapabilityLabels(
      verification.requestedCapabilities,
    );
    await this.notifyUser(
      verification.userId,
      isUpgrade
        ? 'Yêu cầu mở rộng vai trò đã được phê duyệt'
        : 'Hồ sơ đăng ký đối tác đã được phê duyệt',
      isUpgrade
        ? `Yêu cầu mở rộng vai trò (${capLabels}) đã được phê duyệt. Bạn có thể bắt đầu sử dụng các tính năng mới trong Kênh Đối tác.`
        : 'Hồ sơ đăng ký đối tác của bạn đã được phê duyệt. Bạn có thể bắt đầu quản lý dịch vụ.',
      {
        verificationId: verification._id.toString(),
        providerId: provider._id.toString(),
        verificationType: verification.verificationType,
      },
    );

    return {
      verification: { status: verification.status },
      provider: { id: provider._id, status: provider.status },
      user: { rolesAdded: ['PROVIDER'] },
    };
  }

  async adminReject(
    actor: AuthUser,
    id: string,
    dto: AdminReviewDecisionDto,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    if (!dto.reason) {
      throw new BadRequestException('Reject reason is required');
    }
    return this.adminReviewTerminal(
      actor,
      id,
      VerificationStatus.Rejected,
      VerificationReviewDecision.Rejected,
      'REJECT_PROVIDER_VERIFICATION',
      dto,
      meta,
      'Hồ sơ đăng ký đối tác của bạn đã bị từ chối. Vui lòng xem lý do và gửi lại hồ sơ khi đã hoàn thiện.',
    );
  }

  async adminRequestChanges(
    actor: AuthUser,
    id: string,
    dto: AdminReviewDecisionDto,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    if (!dto.reason && !dto.changeRequests?.length) {
      throw new BadRequestException('At least one change request is required');
    }
    if (!dto.reason && dto.changeRequests?.length) {
      dto.reason = this.changeRequestSummary(dto.changeRequests);
    }
    return this.adminReviewTerminal(
      actor,
      id,
      VerificationStatus.NeedsChanges,
      VerificationReviewDecision.NeedsChanges,
      'REQUEST_PROVIDER_VERIFICATION_CHANGES',
      dto,
      meta,
      'Hồ sơ đăng ký đối tác của bạn cần được bổ sung hoặc điều chỉnh. Vui lòng xem yêu cầu từ quản trị viên.',
    );
  }

  async adminSuspendProvider(
    actor: AuthUser,
    id: string,
    dto: AdminReviewDecisionDto,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    return this.adminChangeProviderStatus(
      actor,
      id,
      ProviderStatus.Suspended,
      'SUSPEND_PROVIDER',
      dto,
      meta,
      'Tài khoản đối tác đã bị tạm ngưng',
      'Tài khoản đối tác của bạn đã bị tạm ngưng. Vui lòng liên hệ quản trị viên để được hỗ trợ.',
    );
  }

  async adminUnsuspendProvider(
    actor: AuthUser,
    id: string,
    dto: AdminReviewDecisionDto,
    meta: RequestMeta,
  ): Promise<Record<string, unknown>> {
    return this.adminChangeProviderStatus(
      actor,
      id,
      ProviderStatus.Active,
      'UNSUSPEND_PROVIDER',
      dto,
      meta,
      'Tài khoản đối tác đã được kích hoạt lại',
      'Tài khoản đối tác của bạn đã được kích hoạt lại. Bạn có thể tiếp tục sử dụng các chức năng dành cho đối tác.',
    );
  }

  private async adminReviewTerminal(
    actor: AuthUser,
    id: string,
    nextStatus: VerificationStatus,
    decision: VerificationReviewDecision,
    auditAction: string,
    dto: AdminReviewDecisionDto,
    meta: RequestMeta,
    notificationContent: string,
  ): Promise<Record<string, unknown>> {
    this.requireAdmin(actor);
    const verification = await this.loadVerification(id);
    this.assertReviewable(verification);

    const previousStatus = verification.status;
    const changeRequests =
      decision === VerificationReviewDecision.NeedsChanges
        ? this.normalizeChangeRequests(dto.changeRequests ?? [], verification)
        : [];
    verification.status = nextStatus;
    verification.review = {
      reviewedBy: this.toObjectId(actor.sub),
      reviewedAt: new Date(),
      decision,
      reason: dto.reason ?? null,
      note: dto.note ?? null,
      changeRequests,
    };
    this.addTimeline(
      verification,
      previousStatus,
      nextStatus,
      actor.sub,
      dto.reason ?? null,
    );
    await verification.save();

    if (
      this.identityService &&
      (nextStatus === VerificationStatus.Rejected ||
        nextStatus === VerificationStatus.Cancelled)
    ) {
      await this.identityService
        .scheduleKycRetention(
          verification._id.toString(),
          nextStatus === VerificationStatus.Cancelled ? 'CANCELLED' : 'REJECTED',
        )
        .catch(() => undefined);
    }

    await this.writeAudit(
      actor,
      auditAction,
      verification._id,
      { status: previousStatus },
      { status: nextStatus, reason: dto.reason, changeRequests },
      meta,
    );
    const isUpgrade =
      verification.verificationType === VerificationType.AddCapability;
    const capLabels = this.formatCapabilityLabels(
      verification.requestedCapabilities,
    );
    const title =
      nextStatus === VerificationStatus.Rejected
        ? isUpgrade
          ? 'Yêu cầu mở rộng vai trò bị từ chối'
          : 'Hồ sơ đăng ký đối tác bị từ chối'
        : isUpgrade
          ? 'Yêu cầu mở rộng vai trò cần bổ sung'
          : 'Hồ sơ đăng ký đối tác cần bổ sung';
    const content = isUpgrade
      ? nextStatus === VerificationStatus.Rejected
        ? `Yêu cầu mở rộng vai trò (${capLabels}) đã bị từ chối. Vui lòng xem lý do và gửi lại yêu cầu trong Kênh Đối tác.`
        : `Yêu cầu mở rộng vai trò (${capLabels}) cần được bổ sung thêm thông tin/tài liệu. Vui lòng kiểm tra trong mục Quản lý vai trò.`
      : notificationContent;

    await this.notifyUser(verification.userId, title, content, {
      verificationId: verification._id.toString(),
      verificationType: verification.verificationType,
    });

    return { status: verification.status, review: verification.review };
  }

  private mapChangeTargetToDocumentType(
    target: ProviderChangeRequestTarget,
  ): ProviderDocumentType | null {
    switch (target) {
      case ProviderChangeRequestTarget.IdentityCardFront:
        return ProviderDocumentType.IdentityCardFront;
      case ProviderChangeRequestTarget.IdentityCardBack:
        return ProviderDocumentType.IdentityCardBack;
      case ProviderChangeRequestTarget.ShopPhotoProof:
        return ProviderDocumentType.ShopPhotoProof;
      case ProviderChangeRequestTarget.StudioPortfolioProof:
        return ProviderDocumentType.StudioPortfolioProof;
      default:
        return null;
    }
  }

  private hasUnresolvedRequiredReupload(
    verification: ProviderVerificationDocument,
  ): boolean {
    return (verification.review?.changeRequests ?? []).some((request) => {
      if (
        request.action !== ProviderChangeRequestAction.Reupload &&
        request.requestedRevision != null &&
        verification.verificationRevision <= request.requestedRevision
      ) {
        return true;
      }
      if (request.action !== ProviderChangeRequestAction.Reupload) return false;
      const documentType = this.mapChangeTargetToDocumentType(request.target);
      if (!documentType || request.documentVersionNo == null) return false;
      const current = verification.documents
        .find((document) => document.documentType === documentType)
        ?.versions.find((version) => version.isCurrent);
      return !current || current.versionNo <= request.documentVersionNo;
    });
  }
  private normalizeChangeRequests(
    requests: ProviderChangeRequestDto[],
    verification: ProviderVerificationDocument,
  ) {
    const seen = new Set<string>();
    return requests.flatMap((request) => {
      const key = `${request.target}:${request.action}:${request.reasonCode}`;
      if (seen.has(key)) return [];
      seen.add(key);

      const documentType = this.mapChangeTargetToDocumentType(request.target);
      const document = documentType
        ? verification.documents.find(
            (item) => item.documentType === documentType,
          )
        : null;
      const currentVersion = document?.versions.find((item) => item.isCurrent);

      return [
        {
          target: request.target,
          action: request.action,
          reasonCode: request.reasonCode,
          note: request.note?.trim() || null,
          documentVersionNo: currentVersion?.versionNo ?? null,
          requestedRevision: verification.verificationRevision,
        },
      ];
    });
  }

  private changeRequestSummary(requests: ProviderChangeRequestDto[]): string {
    return requests
      .map((request) => request.note?.trim() || request.reasonCode)
      .filter(Boolean)
      .join('; ');
  }
  private async adminChangeProviderStatus(
    actor: AuthUser,
    id: string,
    nextStatus: ProviderStatus,
    auditAction: string,
    dto: AdminReviewDecisionDto,
    meta: RequestMeta,
    notificationTitle: string,
    notificationContent: string,
  ): Promise<Record<string, unknown>> {
    this.requireAdmin(actor);
    const provider = await this.providerModel.findById(this.toObjectId(id));
    if (!provider) {
      throw new NotFoundException('Provider not found');
    }
    if (provider.status === nextStatus) {
      throw new ConflictException('Provider already has requested status');
    }

    const previousStatus = provider.status;
    provider.status = nextStatus;
    await provider.save({ validateModifiedOnly: true });

    await this.userModel.findByIdAndUpdate(provider.userId, {
      $set: { 'provider.providerStatus': nextStatus },
    });

    // Status updated successfully. Do not revoke sessions so provider users can still access Customer functions.

    await this.writeAudit(
      actor,
      auditAction,
      provider._id,
      { status: previousStatus },
      { status: nextStatus, reason: dto.reason ?? null },
      meta,
      'providers',
    );
    await this.notifyUser(
      provider.userId,
      notificationTitle,
      notificationContent,
      {
        providerId: provider._id.toString(),
        reason: dto.reason ?? null,
      },
    );

    return {
      providerId: provider._id,
      status: provider.status,
    };
  }

  private validateReadyForSubmitOrApproval(
    verification: ProviderVerificationDocument,
    action: 'submit' | 'approve',
  ): void {
    if (
      action === 'submit' &&
      !EDITABLE_STATUSES.includes(verification.status)
    ) {
      throw new ConflictException('Invalid verification status');
    }
    if (
      action === 'submit' &&
      this.hasUnresolvedRequiredReupload(verification)
    ) {
      throw new ConflictException(
        'Upload a new version of each requested identity document before resubmitting',
      );
    }
    if (
      action === 'approve' &&
      !REVIEWABLE_STATUSES.includes(verification.status)
    ) {
      throw new ConflictException('Invalid verification status');
    }
    this.validateBusinessProfile(verification);
    if (!verification.consent?.accepted) {
      throw new BadRequestException('Consent not accepted');
    }

    const requiredDocs = this.requiredDocumentTypes(
      verification.requestedCapabilities,
      verification.verificationType,
    );
    for (const documentType of requiredDocs) {
      const version = this.getDocumentVersion(verification, documentType);
      if (version.uploadStatus !== DocumentUploadStatus.Uploaded) {
        throw new BadRequestException(
          `Required document ${documentType} is not uploaded`,
        );
      }
    }
  }

  private validateBusinessProfile(
    verification: ProviderVerificationDocument,
  ): void {
    const requiredProfileFields: Array<
      keyof ProviderVerification['businessProfile']
    > = ['businessName', 'ownerName', 'phone', 'email', 'address', 'province'];
    for (const field of requiredProfileFields) {
      if (!verification.businessProfile?.[field]) {
        throw new BadRequestException(
          `Missing required field businessProfile.${field}`,
        );
      }
    }
    if (
      verification.requestedCapabilities.includes(
        ProviderCapability.AoDaiRental,
      )
    ) {
      for (const field of [
        'shopName',
        'rentalPolicy',
        'depositPolicy',
        'pickupAddress',
        'sizeSupport',
      ] as const) {
        if (!verification.aodaiInfo?.[field]) {
          throw new BadRequestException(
            `Missing required field aodaiInfo.${field}`,
          );
        }
      }
    }
    if (
      verification.requestedCapabilities.includes(
        ProviderCapability.Photography,
      )
    ) {
      for (const field of ['studioName', 'workingArea'] as const) {
        if (!verification.photographyInfo?.[field]) {
          throw new BadRequestException(
            `Missing required field photographyInfo.${field}`,
          );
        }
      }
    }
  }

  private validateCapabilities(
    capabilities: ProviderCapability[],
  ): ProviderCapability[] {
    const unique = [...new Set(capabilities)];
    if (unique.length !== capabilities.length) {
      throw new BadRequestException(
        'requestedCapabilities must not contain duplicates',
      );
    }
    if (unique.length === 0) {
      throw new BadRequestException('requestedCapabilities must not be empty');
    }
    for (const capability of unique) {
      if (!Object.values(ProviderCapability).includes(capability)) {
        throw new BadRequestException('Invalid requestedCapabilities');
      }
    }
    return unique;
  }

  private buildRequiredDocumentItems(
    capabilities: ProviderCapability[],
    verificationType: VerificationType = VerificationType.NewProvider,
  ): ProviderVerificationDocumentItem[] {
    return this.requiredDocumentTypes(capabilities, verificationType).map(
      (documentType) => ({
        documentType,
        required: true,
        currentVersion: null,
        versions: [],
      }),
    );
  }

  private requiredDocumentTypes(
    capabilities: ProviderCapability[],
    verificationType: VerificationType = VerificationType.NewProvider,
  ): ProviderDocumentType[] {
    const required = new Set<ProviderDocumentType>();
    // Existing verified providers upgrading capabilities inherit prior KYC (CCCD)
    if (verificationType !== VerificationType.AddCapability) {
      required.add(ProviderDocumentType.IdentityCardFront);
      required.add(ProviderDocumentType.IdentityCardBack);
    }
    if (capabilities.includes(ProviderCapability.AoDaiRental)) {
      required.add(ProviderDocumentType.ShopPhotoProof);
    }
    if (capabilities.includes(ProviderCapability.Photography)) {
      required.add(ProviderDocumentType.StudioPortfolioProof);
    }
    return [...required];
  }

  private formatCapabilityLabels(capabilities: ProviderCapability[]): string {
    return capabilities
      .map((cap) =>
        cap === ProviderCapability.AoDaiRental
          ? 'Cho thuê Áo dài'
          : 'Nhiếp ảnh',
      )
      .join(', ');
  }

  private getOrCreateDocumentItem(
    verification: ProviderVerificationDocument,
    documentType: ProviderDocumentType,
  ): ProviderVerificationDocumentItem {
    const supportedTypes = Object.values(ProviderDocumentType);
    if (!supportedTypes.includes(documentType)) {
      throw new BadRequestException('Unsupported document type');
    }
    let document = this.findDocumentItem(verification, documentType);
    if (!document) {
      document = {
        documentType,
        required: false,
        currentVersion: null,
        versions: [],
      };
      verification.documents.push(document);
    }
    return document;
  }

  private findDocumentItem(
    verification: ProviderVerificationDocument,
    documentType: ProviderDocumentType,
  ): ProviderVerificationDocumentItem | undefined {
    return verification.documents.find(
      (document) => document.documentType === documentType,
    );
  }

  private getDocumentVersion(
    verification: ProviderVerificationDocument,
    documentType: ProviderDocumentType,
    versionNo?: number,
  ): ProviderVerificationDocumentVersion {
    const document = this.findDocumentItem(verification, documentType);
    if (!document) {
      throw new NotFoundException('Document not found');
    }
    const version =
      versionNo === undefined
        ? document.versions.find((item) => item.isCurrent)
        : document.versions.find((item) => item.versionNo === versionNo);
    if (!version || version.uploadStatus === DocumentUploadStatus.Deleted) {
      throw new NotFoundException('Document version not found');
    }
    return version;
  }

  private validateFile(file: Express.Multer.File): FileValidationResult {
    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException('File size must be 5MB or less');
    }
    const magic = file.buffer.subarray(0, 8);
    const isJpeg = magic[0] === 0xff && magic[1] === 0xd8;
    const isPng =
      magic[0] === 0x89 &&
      magic[1] === 0x50 &&
      magic[2] === 0x4e &&
      magic[3] === 0x47;
    const isPdf =
      magic[0] === 0x25 &&
      magic[1] === 0x50 &&
      magic[2] === 0x44 &&
      magic[3] === 0x46;

    if (!isJpeg && !isPng && !isPdf) {
      throw new UnsupportedMediaTypeException(
        'Only jpg, png, and pdf files are allowed',
      );
    }

    if (isPdf) {
      return { mimeType: 'application/pdf', extension: '.pdf' };
    }

    const dimensions = isPng
      ? this.readPngDimensions(file.buffer)
      : this.readJpegDimensions(file.buffer);
    if (!dimensions) {
      throw new BadRequestException('Unable to read image dimensions');
    }
    return {
      mimeType: isPng ? 'image/png' : 'image/jpeg',
      extension: isPng ? '.png' : '.jpg',
      imageWidth: dimensions.width,
      imageHeight: dimensions.height,
    };
  }

  private readPngDimensions(
    buffer: Buffer,
  ): { width: number; height: number } | null {
    if (buffer.length < 24) {
      return null;
    }
    return {
      width: buffer.readUInt32BE(16),
      height: buffer.readUInt32BE(20),
    };
  }

  private readJpegDimensions(
    buffer: Buffer,
  ): { width: number; height: number } | null {
    let offset = 2;
    while (offset + 3 < buffer.length) {
      if (buffer[offset] !== 0xff) {
        return null;
      }
      while (offset + 1 < buffer.length && buffer[offset + 1] === 0xff) {
        offset += 1;
      }
      if (offset + 1 >= buffer.length) {
        return null;
      }
      const marker = buffer[offset + 1];
      if (
        marker === 0x00 ||
        marker === 0x01 ||
        marker === 0xd8 ||
        marker === 0xd9 ||
        (marker >= 0xd0 && marker <= 0xd7)
      ) {
        offset += 2;
        continue;
      }
      if (offset + 4 > buffer.length) {
        return null;
      }
      const length = buffer.readUInt16BE(offset + 2);
      if (length < 2) {
        return null;
      }
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof) {
        if (offset + 9 > buffer.length) {
          return null;
        }
        return {
          height: buffer.readUInt16BE(offset + 5),
          width: buffer.readUInt16BE(offset + 7),
        };
      }
      offset += 2 + length;
    }
    return null;
  }

  private async extractSafeOcrResult(
    version: ProviderVerificationDocumentVersion,
    verification: ProviderVerificationDocument,
    documentType: ProviderDocumentType,
  ): Promise<{
    ocrStatus: OcrStatus;
    ocrConfidence: number;
    extractedFields: Record<string, unknown>;
    mismatchFlags: string[];
  }> {
    if (version.mimeType === 'application/pdf') {
      return {
        ocrStatus: OcrStatus.NeedsManualReview,
        ocrConfidence: 0,
        extractedFields: {
          fullName: verification.businessProfile.ownerName ?? null,
          idNumberMasked: null,
          idNumberHash: null,
        },
        mismatchFlags: ['PDF_OCR_REQUIRES_MANUAL_REVIEW'],
      };
    }

    const ocrResult = await this.runTesseractForVersion(version);
    const text = ocrResult.text.replace(/\s+/g, ' ').trim();
    const idNumber = text.match(/\b\d{9,12}\b/)?.[0] ?? null;
    const mismatchFlags: string[] = [];
    const requiresIdNumber =
      documentType === ProviderDocumentType.IdentityCardFront ||
      documentType === ProviderDocumentType.Passport;
    const ownerName = requiresIdNumber
      ? verification.businessProfile.ownerName
      : null;
    const ownerNameFound = Boolean(
      ownerName &&
      text &&
      this.normalizeForOcrComparison(text).includes(
        this.normalizeForOcrComparison(ownerName),
      ),
    );

    if (ownerName && text && !ownerNameFound) {
      mismatchFlags.push('OWNER_NAME_NOT_FOUND_IN_OCR_TEXT');
    }
    const confidence = ocrResult.confidence;
    let ocrStatus = OcrStatus.Passed;
    if (!text || (!idNumber && requiresIdNumber)) {
      ocrStatus = OcrStatus.Failed;
    } else if (confidence < 0.8) {
      ocrStatus = OcrStatus.LowConfidence;
    } else if (mismatchFlags.length > 0) {
      ocrStatus = OcrStatus.MismatchDetected;
    }

    return {
      ocrStatus,
      ocrConfidence: confidence,
      extractedFields: {
        fullName: ownerNameFound ? ownerName : null,
        idNumberMasked: idNumber ? this.maskIdNumber(idNumber) : null,
        idNumberHash: idNumber ? this.hashSensitiveValue(idNumber) : null,
      },
      mismatchFlags,
    };
  }

  private async runTesseractForVersion(
    version: ProviderVerificationDocumentVersion,
  ): Promise<TesseractOcrResult> {
    const tempDir = this.configService.get<string>(
      'OCR_TEMP_DIR',
      join(process.cwd(), 'private-storage', 'ocr-temp-files'),
    );
    await mkdir(tempDir, { recursive: true });

    const extension = this.extensionFromMimeType(version.mimeType);
    const inputPath = join(tempDir, `${randomUUID()}${extension}`);
    const outputBase = join(tempDir, randomUUID());
    const outputPath = `${outputBase}.tsv`;

    try {
      const stream = await this.storageService.readPrivateFile(
        version.bucket,
        version.storageKey,
      );
      const rawBuffer = await this.streamToBuffer(stream);
      const buffer = this.identityCrypto
        ? this.identityCrypto.decryptBuffer(rawBuffer, version.encryption)
        : rawBuffer;

      const httpOcrResult = await this.runRemoteOcrIfConfigured(
        buffer,
        version.mimeType,
        version.originalFileName,
      );
      if (httpOcrResult) {
        return httpOcrResult;
      }

      await writeFile(inputPath, buffer);

      await execFileAsync(
        this.configService.get<string>('TESSERACT_CMD', 'tesseract'),
        [
          inputPath,
          outputBase,
          '-l',
          this.configService.get<string>('TESSERACT_LANG', 'vie+eng'),
          '--psm',
          this.configService.get<string>('TESSERACT_PSM', '6'),
          'tsv',
        ],
        {
          timeout: this.readNumber('OCR_TIMEOUT_MS', 30000),
          windowsHide: true,
          maxBuffer: 1024 * 1024,
        },
      );

      const tsv = await readFile(outputPath, 'utf8');
      return this.parseTesseractTsv(tsv);
    } catch (error) {
      if (this.isMissingTesseractError(error)) {
        throw new ServiceUnavailableException(
          'Dịch vụ OCR chưa được cấu hình. Vui lòng thử lại sau.',
        );
      }
      throw new ServiceUnavailableException(
        'Dịch vụ OCR xử lý thất bại. Vui lòng kiểm tra ảnh và thử lại.',
      );
    } finally {
      await rm(inputPath, { force: true }).catch(() => undefined);
      await rm(outputPath, { force: true }).catch(() => undefined);
    }
  }

  private async runRemoteOcrIfConfigured(
    buffer: Buffer,
    mimeType: string,
    originalFileName: string,
  ): Promise<TesseractOcrResult | null> {
    const serviceUrl = this.configService.get<string>('OCR_SERVICE_URL');
    if (!serviceUrl) {
      return null;
    }

    try {
      const formData = new FormData();
      const arrayBuffer = buffer.buffer.slice(
        buffer.byteOffset,
        buffer.byteOffset + buffer.byteLength,
      ) as ArrayBuffer;
      formData.append(
        'file',
        new Blob([arrayBuffer], { type: mimeType }),
        originalFileName || 'document',
      );

      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        this.readNumber('OCR_TIMEOUT_MS', 30000),
      );
      let response: Response;
      try {
        response = await fetch(`${serviceUrl.replace(/\/$/, '')}/ocr`, {
          method: 'POST',
          body: formData,
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      if (!response.ok) {
        throw new Error(`OCR service returned ${response.status}`);
      }

      const data = (await response.json()) as OcrHttpServiceResponse;
      return {
        text: typeof data.text === 'string' ? data.text : '',
        confidence:
          typeof data.confidence === 'number' &&
          Number.isFinite(data.confidence)
            ? data.confidence
            : 0,
      };
    } catch {
      throw new ServiceUnavailableException(
        'Dịch vụ OCR tạm thời không khả dụng. Vui lòng thử lại sau.',
      );
    }
  }

  private parseTesseractTsv(tsv: string): TesseractOcrResult {
    const lines = tsv.split(/\r?\n/).filter(Boolean);
    const words: string[] = [];
    const confidences: number[] = [];

    for (const line of lines.slice(1)) {
      const columns = line.split('\t');
      const confidence = Number(columns[10]);
      const text = columns[11]?.trim();
      if (text) {
        words.push(text);
      }
      if (Number.isFinite(confidence) && confidence >= 0) {
        confidences.push(confidence / 100);
      }
    }

    const averageConfidence =
      confidences.length > 0
        ? confidences.reduce((total, value) => total + value, 0) /
          confidences.length
        : 0;

    return {
      text: words.join(' '),
      confidence: Number(averageConfidence.toFixed(2)),
    };
  }

  private extensionFromMimeType(mimeType: string): string {
    if (mimeType === 'image/png') {
      return '.png';
    }
    if (mimeType === 'image/jpeg') {
      return '.jpg';
    }
    return '.bin';
  }

  private isMissingTesseractError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }
    const maybeError = error as { code?: string };
    return maybeError.code === 'ENOENT';
  }

  private async assertOcrRateLimit(
    actor: AuthUser,
    verificationId: Types.ObjectId,
    documentType: ProviderDocumentType,
  ): Promise<void> {
    // Admins reviewing many applications per hour should not hit the per-user customer quota
    if (this.isAdmin(actor)) {
      return;
    }
    const now = Date.now();
    const [userRuns, documentRuns] = await Promise.all([
      this.auditLogModel.countDocuments({
        actorId: this.toObjectId(actor.sub),
        action: 'RUN_PROVIDER_VERIFICATION_OCR',
        createdAt: { $gte: new Date(now - 60 * 60 * 1000) },
      }),
      this.auditLogModel.countDocuments({
        resource: 'provider_verifications',
        resourceId: verificationId,
        action: 'RUN_PROVIDER_VERIFICATION_OCR',
        'newValues.documentType': documentType,
        createdAt: { $gte: new Date(now - 24 * 60 * 60 * 1000) },
      }),
    ]);
    if (userRuns >= 5) {
      throw new HttpException(
        'OCR rate limit exceeded for this user',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (documentRuns >= 3) {
      throw new HttpException(
        'OCR rate limit exceeded for this document',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private normalizeForOcrComparison(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  private ocrErrorCode(error: unknown): string {
    if (
      error instanceof InternalServerErrorException ||
      error instanceof ServiceUnavailableException
    ) {
      return 'OCR_SERVICE_UNAVAILABLE';
    }
    return 'OCR_PROCESSING_FAILED';
  }
  private sanitizeBusinessProfile<
    T extends Record<string, any> | null | undefined,
  >(profile: T): T {
    if (!profile) {
      return profile;
    }
    const plain =
      typeof (profile as any).toObject === 'function'
        ? (profile as any).toObject()
        : { ...profile };
    return {
      ...plain,
      avatar: sanitizeRealAvatarUrl(plain.avatar) || null,
    } as T;
  }

  private sanitizeInternalNotes(
    notes: unknown,
  ): Array<Record<string, unknown>> {
    if (!Array.isArray(notes)) {
      return [];
    }
    return notes.map((note) => {
      const plain =
        note && typeof (note as any).toObject === 'function'
          ? (note as any).toObject()
          : { ...(note as Record<string, unknown>) };
      return {
        ...plain,
        avatar:
          sanitizeRealAvatarUrl(plain.avatar as string | null | undefined) ||
          null,
      };
    });
  }

  private toDetailResponse(
    verification: ProviderVerificationDocument,
    includeAdminData: boolean,
    existingCapabilities?: ProviderCapability[],
  ): Record<string, unknown> {
    const requiredDocuments = verification.documents
      .filter((document) => document.required)
      .map((document) => document.documentType);
    const missingDocuments = verification.documents
      .filter((document) => document.required)
      .filter((document) => {
        const current = document.versions.find((version) => version.isCurrent);
        return (
          !current || current.uploadStatus !== DocumentUploadStatus.Uploaded
        );
      })
      .map((document) => document.documentType);

    return {
      verificationId: verification._id,
      userId: verification.userId,
      partnerCode: (verification as any).partnerCode || null,
      status: verification.status,
      verificationType: verification.verificationType,
      verificationRevision: verification.verificationRevision,
      requestedCapabilities: verification.requestedCapabilities,
      ...(existingCapabilities !== undefined ? { existingCapabilities } : {}),
      businessProfile: this.sanitizeBusinessProfile(
        verification.businessProfile as Record<string, any> | undefined,
      ),
      aodaiInfo: verification.aodaiInfo,
      photographyInfo: verification.photographyInfo,
      consent: {
        accepted: verification.consent?.accepted ?? false,
        version: verification.consent?.version ?? null,
        acceptedAt: verification.consent?.acceptedAt ?? null,
      },
      requiredDocuments,
      missingDocuments,
      documents: verification.documents.map((document) =>
        this.toDocumentSummary(document, includeAdminData, true),
      ),
      ocrWarnings: this.ocrWarnings(verification),
      review: verification.review,
      statusTimeline: verification.statusTimeline,
      internalNotes: this.sanitizeInternalNotes(
        (verification as any).internalNotes,
      ),
      submittedAt: verification.submittedAt ?? null,
      createdAt: verification.get('createdAt'),
      updatedAt: verification.get('updatedAt'),
    };
  }

  private toListItemResponse(
    verification: ProviderVerificationDocument,
    existingCapabilities?: ProviderCapability[],
  ): Record<string, unknown> {
    const validCount = verification.documents
      ? verification.documents.filter((d) => {
          const cur = d.versions?.find((v) => v.isCurrent);
          const st = String(cur?.ocrStatus || '');
          return (
            cur &&
            (st === 'MATCH' ||
              st === (OcrStatus.Passed as string) ||
              cur.uploadStatus === DocumentUploadStatus.Uploaded)
          );
        }).length
      : 0;
    const attentionCount = verification.documents
      ? verification.documents.filter((d) => {
          const cur = d.versions?.find((v) => v.isCurrent);
          const st = String(cur?.ocrStatus || '');
          return (
            cur &&
            (st === 'MISMATCH' ||
              st === 'SUSPICIOUS' ||
              st === (OcrStatus.MismatchDetected as string) ||
              st === (OcrStatus.NeedsManualReview as string) ||
              st === (OcrStatus.LowConfidence as string) ||
              (cur.ocr?.warningCodes && cur.ocr.warningCodes.length > 0))
          );
        }).length
      : 0;
    const requiredDocumentsCount =
      verification.documents?.filter((d) => d.required).length ||
      this.requiredDocumentTypes(
        verification.requestedCapabilities,
        verification.verificationType,
      ).length;

    return {
      verificationId: verification._id,
      userId: verification.userId,
      partnerCode: (verification as any).partnerCode || null,
      status: verification.status,
      verificationType: verification.verificationType,
      verificationRevision: verification.verificationRevision,
      requestedCapabilities: verification.requestedCapabilities,
      ...(existingCapabilities !== undefined ? { existingCapabilities } : {}),
      businessName: verification.businessProfile?.businessName ?? null,
      businessProfile: this.sanitizeBusinessProfile(
        verification.businessProfile as Record<string, any> | undefined,
      ),
      aodaiInfo: verification.aodaiInfo,
      photographyInfo: verification.photographyInfo,
      documentsCount: verification.documents?.length || 0,
      requiredDocumentsCount,
      documentsValid: validCount,
      documentsAttention: attentionCount,
      internalNotes: this.sanitizeInternalNotes(
        (verification as any).internalNotes,
      ),
      review: verification.review,
      statusTimeline: verification.statusTimeline,
      submittedAt: verification.submittedAt ?? null,
      createdAt: verification.get('createdAt'),
      updatedAt: verification.get('updatedAt'),
    };
  }

  private toDocumentSummary(
    document: ProviderVerificationDocumentItem,
    includeVersions: boolean,
    includeCurrentOnly: boolean,
  ): Record<string, unknown> {
    const current = document.versions.find((version) => version.isCurrent);
    return {
      documentType: document.documentType,
      required: document.required,
      currentVersion: document.currentVersion ?? null,
      current: current ? this.toVersionSummary(current, false) : null,
      versions:
        includeVersions || !includeCurrentOnly
          ? document.versions.map((version) =>
              this.toVersionSummary(version, includeVersions),
            )
          : undefined,
    };
  }

  private toVersionSummary(
    version: ProviderVerificationDocumentVersion,
    includeHistoryFields: boolean,
  ): Record<string, unknown> {
    return {
      versionNo: version.versionNo,
      isCurrent: version.isCurrent,
      uploadStatus: version.uploadStatus,
      originalFileName: version.originalFileName,
      mimeType: version.mimeType,
      size: version.size,
      identityDocumentId: version.identityDocumentId ?? null,
      checksum: includeHistoryFields ? version.checksum : undefined,
      fileValidation: version.fileValidation,
      ocrStatus: version.ocrStatus,
      ocrConfidence: version.ocrConfidence ?? null,
      ocr: version.ocr
        ? {
            executionStatus: version.ocr.executionStatus,
            assessment: version.ocr.assessment ?? null,
            legacyStatus: version.ocrStatus,
            operationId: version.ocr.operationId ?? null,
            startedAt: version.ocr.startedAt ?? null,
            heartbeatAt: version.ocr.heartbeatAt ?? null,
            completedAt: version.ocr.completedAt ?? null,
            retryCount: version.ocr.retryCount,
            warningCodes: version.ocr.warningCodes,
            qualityIssues: version.ocr.qualityIssues,
            engine: version.ocr.engine ?? null,
            engineVersion: version.ocr.engineVersion ?? null,
            language: version.ocr.language ?? null,
            psmMode: version.ocr.psmMode ?? null,
            nextAction: this.ocrNextAction(version),
          }
        : null,
      extractedFields: version.extractedFields,
      mismatchFlags: version.mismatchFlags,
      uploadedAt: version.uploadedAt ?? null,
      processedAt: version.processedAt ?? null,
      replacedAt: includeHistoryFields
        ? (version.replacedAt ?? null)
        : undefined,
      deletedAt: includeHistoryFields ? (version.deletedAt ?? null) : undefined,
    };
  }

  private isOcrApplicable(documentType: ProviderDocumentType): boolean {
    return (
      OCR_REQUIRED_TYPES.includes(documentType) ||
      OCR_OPTIONAL_TYPES.includes(documentType)
    );
  }
  private ocrNextAction(
    version: ProviderVerificationDocumentVersion,
  ): string | null {
    const ocr = version.ocr;
    if (!ocr) return null;
    if (ocr.executionStatus === 'PROCESSING') {
      return 'WAIT_FOR_OCR';
    }
    if (ocr.executionStatus === 'NOT_STARTED') {
      // Only tell the frontend to wait/poll when an OCR job is actually queued
      return ocr.operationId ? 'WAIT_FOR_OCR' : null;
    }
    if (ocr.executionStatus === 'TIMEOUT') return 'RETRY_OCR';
    if (
      ocr.assessment === 'REUPLOAD_REQUIRED' ||
      ocr.executionStatus === 'FAILED'
    )
      return 'UPLOAD_AGAIN';
    return ocr.assessment === 'PASSED'
      ? 'READY_TO_SUBMIT'
      : 'SUBMIT_WITH_MANUAL_REVIEW';
  }
  private ocrWarnings(
    verification: ProviderVerificationDocument,
  ): Array<Record<string, unknown>> {
    const warningStatuses = [
      OcrStatus.LowConfidence,
      OcrStatus.MismatchDetected,
      OcrStatus.NeedsManualReview,
      OcrStatus.Failed,
    ];
    return verification.documents.flatMap((document) =>
      document.versions
        .filter((version) => version.isCurrent)
        .filter((version) => warningStatuses.includes(version.ocrStatus))
        .map((version) => ({
          documentType: document.documentType,
          ocrStatus: version.ocrStatus,
          mismatchFlags: version.mismatchFlags,
        })),
    );
  }

  private async loadOwnedEditableVerification(
    actor: AuthUser,
    id: string,
  ): Promise<ProviderVerificationDocument> {
    const verification = await this.loadVerification(id);
    this.assertOwner(actor, verification);
    if (!EDITABLE_STATUSES.includes(verification.status)) {
      throw new ConflictException('Invalid verification status');
    }
    return verification;
  }

  private async loadVerification(
    id: string,
  ): Promise<ProviderVerificationDocument> {
    const verification = await this.verificationModel.findById(
      this.toObjectId(id),
    );
    if (!verification) {
      throw new NotFoundException('Provider verification not found');
    }
    await this.reconcilePendingUploads(verification);
    return verification;
  }

  private async reconcilePendingUploads(
    verification: ProviderVerificationDocument,
  ): Promise<void> {
    let changed = false;

    for (const document of verification.documents) {
      for (const version of document.versions) {
        if (version.uploadStatus !== DocumentUploadStatus.PendingUpload) {
          continue;
        }

        try {
          const exists = await this.storageService.exists(
            version.bucket,
            version.storageKey,
          );
          if (exists) {
            version.uploadStatus = DocumentUploadStatus.Uploaded;
            version.uploadedAt = version.uploadedAt ?? new Date();
            changed = true;
          }
        } catch {
          // Keep detail pages usable even when storage is temporarily unavailable.
        }
      }
    }

    if (changed) {
      verification.markModified('documents');
      await verification.save();
    }
  }

  private async loadUser(id: string): Promise<UserDocument> {
    const user = await this.userModel.findById(this.toObjectId(id));
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  private assertReviewable(verification: ProviderVerificationDocument): void {
    if (!REVIEWABLE_STATUSES.includes(verification.status)) {
      throw new ConflictException('Invalid verification status');
    }
  }

  private assertOwner(
    actor: AuthUser,
    verification: ProviderVerificationDocument,
  ): void {
    if (verification.userId.toString() !== actor.sub) {
      throw new ForbiddenException('Not owner');
    }
  }

  private assertOwnerOrAdmin(
    actor: AuthUser,
    verification: ProviderVerificationDocument,
  ): void {
    if (!this.canAccessVerification(actor, verification)) {
      throw new ForbiddenException('Not owner or admin');
    }
  }

  private canAccessVerification(
    actor: AuthUser,
    verification: ProviderVerificationDocument,
  ): boolean {
    return this.isAdmin(actor) || verification.userId.toString() === actor.sub;
  }

  private isAdmin(actor: AuthUser): boolean {
    return actor.roles?.includes('ADMIN') ?? false;
  }

  private requireAdmin(actor: AuthUser): void {
    this.requireRole(actor, 'ADMIN');
  }

  private requireRole(actor: AuthUser, role: string): void {
    if (!actor.roles?.includes(role)) {
      throw new ForbiddenException(`${role} role is required`);
    }
  }

  private transitionStatus(
    verification: ProviderVerificationDocument,
    nextStatus: VerificationStatus,
    actorId: string,
    reason: string,
  ): void {
    const previousStatus = verification.status;
    verification.status = nextStatus;
    this.addTimeline(verification, previousStatus, nextStatus, actorId, reason);
  }

  private addTimeline(
    verification: ProviderVerificationDocument,
    fromStatus: VerificationStatus,
    toStatus: VerificationStatus,
    actorId: string,
    reason: string | null,
  ): void {
    verification.statusTimeline.push({
      fromStatus,
      toStatus,
      changedBy: this.toObjectId(actorId),
      changedAt: new Date(),
      reason,
    });
  }

  private providerDocumentBucket(): string {
    return this.configService.get<string>(
      'MINIO_PROVIDER_DOCUMENT_BUCKET',
      'provider-documents',
    );
  }

  private readNumber(key: string, defaultValue: number): number {
    const value = this.configService.get<string>(key);
    if (!value) {
      return defaultValue;
    }
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : defaultValue;
  }

  private buildStorageKey(
    verificationId: string,
    documentType: ProviderDocumentType,
    versionNo: number,
    extension: string,
  ): string {
    const safeExtension = extension || '.bin';
    return `provider-verifications/${verificationId}/documents/${documentType}/v${versionNo}-${new Types.ObjectId().toString()}${safeExtension}`;
  }

  private async writeAudit(
    actor: AuthUser,
    action: string,
    resourceId: Types.ObjectId,
    oldValues: Record<string, unknown>,
    newValues: Record<string, unknown>,
    meta: RequestMeta,
    resource = 'provider_verifications',
  ): Promise<AuditLogDocument> {
    return this.auditLogModel.create({
      actorId: this.toObjectId(actor.sub),
      action,
      resource,
      resourceId,
      oldValues,
      newValues,
      ipAddress: meta.ipAddress ?? null,
      userAgent: meta.userAgent ?? null,
    });
  }

  private async notifyUser(
    userId: Types.ObjectId,
    title: string,
    content: string,
    metadata: Record<string, unknown>,
  ): Promise<NotificationDocument> {
    return this.notificationModel.create({
      userId,
      title,
      content,
      type: NotificationType.System,
      metadata,
    });
  }

  private async withUploadLock<T>(
    key: string,
    task: () => Promise<T>,
  ): Promise<T> {
    const previous = this.uploadLocks.get(key) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => next);
    this.uploadLocks.set(key, chained);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.uploadLocks.get(key) === chained) {
        this.uploadLocks.delete(key);
      }
    }
  }

  private async streamToBuffer(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  private maskIdNumber(value: string): string {
    if (value.length <= 4) {
      return '*'.repeat(value.length);
    }
    return `${'*'.repeat(value.length - 4)}${value.slice(-4)}`;
  }

  private hashSensitiveValue(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private toObjectId(id: string | Types.ObjectId): Types.ObjectId {
    if (id instanceof Types.ObjectId) {
      return id;
    }
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid ID');
    }
    return new Types.ObjectId(id);
  }
}
