import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Optional,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UnsupportedMediaTypeException,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor, FileFieldsInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { randomUUID } from 'crypto';
import type { Response } from 'express';
import type { Readable } from 'stream';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import { PrivateStorageService } from '../../storage/services/private-storage.service';
import { IdentityAuditAction } from '../../identity/schemas/identity-audit-log.schema';
import { IdentityPurpose } from '../../identity/schemas/identity-document.schema';
import { IdentityAuditService } from '../../identity/services/identity-audit.service';
import { IdentityCryptoService } from '../../identity/services/identity-crypto.service';
import { IdentityWatermarkService } from '../../identity/services/identity-watermark.service';
import { IdentityService } from '../../identity/services/identity.service';
import {
  CompleteRentalFulfillmentDto,
  ProposeRentalChargeDto,
  ReviewRentalChargeDto,
  SettleRentalDepositDto,
  MarkRentalReadyDto,
  MarkRentalReturnedDto,
  RentalEvidenceDto,
} from '../dto/rental-fulfillment.dto';
import { RentalFulfillmentWorkflowService } from '../services/rental-fulfillment-workflow.service';
import { RentalOverdueDominoService } from '../services/rental-overdue-domino.service';

interface RequestMeta {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

@Controller(['bookings', 'api/bookings'])
@UseGuards(JwtAuthGuard)
export class RentalFulfillmentController {
  constructor(
    private readonly workflow: RentalFulfillmentWorkflowService,
    private readonly privateStorage: PrivateStorageService,
    private readonly overdueDomino: RentalOverdueDominoService,
    @Optional() private readonly identityService?: IdentityService,
    @Optional() private readonly identityCrypto?: IdentityCryptoService,
    @Optional() private readonly identityWatermark?: IdentityWatermarkService,
    @Optional() private readonly identityAudit?: IdentityAuditService,
  ) {}

  private extractMeta(request?: RequestMeta) {
    const ua = request?.headers?.['user-agent'];
    return {
      ipAddress: request?.ip ?? null,
      userAgent: (Array.isArray(ua) ? ua[0] : ua) ?? null,
    };
  }

  private async streamToBuffer(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }

  @Post(':bookingId/items/:itemId/rental/evidence')
  @UseInterceptors(
    FilesInterceptor('images', 5, {
      limits: { fileSize: 5 * 1024 * 1024 },
      storage: memoryStorage(),
      fileFilter: (_request, file, callback) => {
        const accepted = ['image/jpeg', 'image/png', 'image/webp'];
        if (!accepted.includes(file.mimetype)) {
          callback(
            new UnsupportedMediaTypeException(
              'Chỉ nhận ảnh JPG, PNG hoặc WEBP.',
            ),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  async uploadEvidence(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @UploadedFiles() files: Express.Multer.File[],
  ) {
    if (!files?.length) throw new BadRequestException('Vui lòng chọn ít nhất một ảnh bằng chứng.');
    const access = await this.workflow.authorizeEvidenceUpload(bookingId, itemId, user);
    const extensionByMime: Record<string, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
    const uploads = await Promise.all(files.map(async (file) => {
      if (!this.hasValidImageSignature(file)) throw new UnsupportedMediaTypeException('Nội dung tệp không phải là ảnh hợp lệ.');
      const fileId = randomUUID();
      const bucket = 'rental-fulfillment-private';
      const storageKey = `rental-fulfillment/${bookingId}/${itemId}/${new Date().toISOString().slice(0, 10)}/${fileId}${extensionByMime[file.mimetype]}`;
      await this.privateStorage.uploadPrivateFile(bucket, storageKey, file.buffer, file.mimetype);
      try {
        return await this.workflow.registerEvidenceUpload(access, user, { fileId, bucket, storageKey, mimeType: file.mimetype });
      } catch (error) {
        await this.privateStorage.deletePrivateFile(bucket, storageKey).catch(() => undefined);
        throw error;
      }
    }));
    return { files: uploads };
  }

  @Post(':bookingId/items/:itemId/rental/ready')
  markReady(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto: MarkRentalReadyDto,
  ) {
    return this.workflow.markReady(bookingId, itemId, user, dto?.note);
  }

  @Post(':bookingId/items/:itemId/rental/picked-up')
  markPickedUp(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto: RentalEvidenceDto,
  ) {
    return this.workflow.markPickedUp(bookingId, itemId, user, dto);
  }

  @Post(':bookingId/items/:itemId/rental/customer-return')
  requestCustomerReturn(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto: RentalEvidenceDto,
  ) {
    return this.workflow.requestCustomerReturn(bookingId, itemId, user, dto);
  }

  @Post(':bookingId/items/:itemId/rental/returned')
  markReturned(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto: MarkRentalReturnedDto,
  ) {
    return this.workflow.markReturned(bookingId, itemId, user, dto);
  }

  @Post(':bookingId/items/:itemId/rental/confirm-no-incident')
  confirmNoIncident(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto?: { note?: string },
  ) {
    return this.workflow.confirmNoIncident(bookingId, itemId, user, dto?.note);
  }

  @Post(':bookingId/items/:itemId/rental/cleaning-completed')
  markCleaningCompleted(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto?: { note?: string },
  ) {
    return this.workflow.markCleaningCompleted(
      bookingId,
      itemId,
      user,
      dto?.note,
    );
  }

  @Post(':bookingId/items/:itemId/rental/charges')
  proposeCharge(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto: ProposeRentalChargeDto,
  ) {
    throw new BadRequestException(
      'Chức năng đề xuất phí cũ đã ngừng hoạt động. Vui lòng sử dụng tính năng Báo cáo sự cố (Incident) để thỏa thuận với khách hàng trước khi Admin xử lý.',
    );
  }

  @Post(':bookingId/items/:itemId/rental/charges/:chargeType/review')
  reviewCharge(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Param('chargeType')
    chargeType: 'lateFee' | 'damageFee' | 'compensationAmount',
    @Body() dto: ReviewRentalChargeDto,
  ) {
    throw new BadRequestException(
      'Chức năng duyệt phí cũ đã ngừng hoạt động. Vui lòng giải quyết qua luồng Báo cáo sự cố (Incident) hoặc Tranh chấp (Dispute).',
    );
  }

  @Post(':bookingId/items/:itemId/rental/deposit/settle')
  settleDeposit(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto: SettleRentalDepositDto,
  ) {
    throw new BadRequestException(
      'Chức năng tất toán cọc cũ đã ngừng hoạt động. Vui lòng sử dụng tính năng Báo cáo sự cố (Incident) hoặc xác nhận Không có sự cố.',
    );
  }

  @Post(':bookingId/items/:itemId/rental/complete')
  markCompleted(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Body() dto: CompleteRentalFulfillmentDto,
  ) {
    throw new BadRequestException(
      'Chức năng hoàn tất đơn trực tiếp cũ đã ngừng hoạt động. Vui lòng hoàn tất qua quy trình Xác nhận không có sự cố (Confirm No Incident) và Giặt ủi (Cleaning).',
    );
  }

  @Get(':bookingId/items/:itemId/rental/evidence')
  getEvidenceSummary(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
  ) {
    return this.workflow.getEvidenceSummary(bookingId, itemId, user);
  }

  @Get(':bookingId/items/:itemId/rental/evidence/:fileId')
  async viewEvidence(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('itemId') itemId: string,
    @Param('fileId') fileId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const evidence = await this.workflow.getEvidenceForViewing(
      bookingId,
      itemId,
      fileId,
      user,
    );
    const file = await this.privateStorage.readPrivateFile(
      evidence.bucket,
      evidence.storageKey,
    );
    const extension =
      evidence.mimeType === 'image/png'
        ? 'png'
        : evidence.mimeType === 'image/webp'
          ? 'webp'
          : 'jpg';
    response.setHeader('Content-Type', evidence.mimeType);
    response.setHeader(
      'Content-Disposition',
      `inline; filename="rental-evidence.${extension}"`,
    );
    response.setHeader('Cache-Control', 'private, no-store, max-age=0');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(file);
  }

  @Post(':bookingId/customer-identity')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'front', maxCount: 1 },
        { name: 'back', maxCount: 1 },
      ],
      {
        limits: { fileSize: 10 * 1024 * 1024 },
        storage: memoryStorage(),
      },
    ),
  )
  async uploadCustomerIdentity(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @UploadedFiles()
    files: {
      front?: Express.Multer.File[];
      back?: Express.Multer.File[];
    },
    @Body()
    body: {
      idNumber?: string;
      fullName?: string;
      notes?: string;
      consentAccepted?: boolean | string;
      consentVersion?: string;
      frontBase64?: string;
      backBase64?: string;
    },
    @Req() request?: RequestMeta,
  ) {
    const frontFile = files?.front?.[0];
    const backFile = files?.back?.[0];

    if (this.identityService) {
      const summary = await this.identityService.upsertBookingHandoverDocument(
        bookingId,
        user,
        {
          frontBuffer: frontFile?.buffer,
          frontMimeType: frontFile?.mimetype,
          backBuffer: backFile?.buffer,
          backMimeType: backFile?.mimetype,
        },
        {
          consentAccepted: body?.consentAccepted,
          consentVersion: body?.consentVersion,
          idNumber: body?.idNumber,
          fullName: body?.fullName,
          notes: body?.notes,
          frontBase64: body?.frontBase64,
          backBase64: body?.backBase64,
          allowImplicitLegacyConsent: false,
        },
        this.extractMeta(request),
      );
      await this.workflow.notifyCustomerIdentityUploaded(bookingId);
      return summary;
    }

    return this.workflow.saveCustomerIdentityCard(bookingId, user, {
      idNumber: body?.idNumber,
      fullName: body?.fullName,
      notes: body?.notes,
    });
  }

  @Post(':bookingId/customer-identity/verify-counter')
  async verifyCounterIdentity(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body()
    body: {
      verificationMethod?: 'PHYSICAL_CCCD' | 'VNEID';
      proxyIdLast4?: string;
      note?: string;
    },
    @Req() request?: RequestMeta,
  ) {
    return this.workflow.verifyCounterIdentity(
      bookingId,
      user,
      body || {},
      this.extractMeta(request),
    );
  }

  @Post(':bookingId/customer-identity/request-reupload')
  async requestIdentityReupload(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body()
    body: {
      reasonCode?: string;
      reason?: string;
    },
    @Req() request?: RequestMeta,
  ) {
    return this.workflow.requestIdentityReupload(
      bookingId,
      user,
      body || {},
      this.extractMeta(request),
    );
  }

  @Post(':bookingId/pickup-authorization/request')
  async requestPickupAuthorization(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body()
    body: {
      proxyFullName?: string;
      proxyPhone?: string;
      proxyRelationship?: string;
      providerNote?: string;
      requireCccdReupload?: boolean;
    },
    @Req() request?: RequestMeta,
  ) {
    return this.workflow.requestPickupAuthorization(
      bookingId,
      user,
      body || {},
      this.extractMeta(request),
    );
  }

  @Post(':bookingId/pickup-authorization')
  async respondPickupAuthorization(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body()
    body: {
      action?: 'DECLARE_PROXY' | 'APPROVE' | 'REJECT' | 'RESET_SELF';
      proxyFullName?: string;
      proxyPhone?: string;
      proxyRelationship?: string;
      responsibilityAccepted?: boolean;
      customerNote?: string;
      rejectionReason?: string;
    },
    @Req() request?: RequestMeta,
  ) {
    return this.workflow.respondPickupAuthorization(
      bookingId,
      user,
      body || {},
      this.extractMeta(request),
    );
  }

  @Get(':bookingId/customer-identity')
  async getCustomerIdentity(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
  ) {
    if (this.identityService) {
      const unified = await this.identityService.getContextSummary(
        IdentityPurpose.BookingHandover,
        bookingId,
        user,
      );
      if (unified) {
        return unified;
      }
    }
    return this.workflow.getCustomerIdentityCard(bookingId, user);
  }

  @Get(':bookingId/customer-identity/image/:side')
  async viewCustomerIdentityImage(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Param('side') side: string,
    @Query('reason') reason: string | undefined,
    @Req() request: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (side !== 'front' && side !== 'back') {
      throw new BadRequestException('Mặt ảnh CCCD phải là front hoặc back.');
    }
    const meta = this.extractMeta(request);

    if (this.identityService) {
      try {
        const result = await this.identityService.streamSecureImageByContext(
          IdentityPurpose.BookingHandover,
          bookingId,
          side,
          user,
          { reason, requireAdminReason: true },
          meta,
        );
        response.setHeader('Content-Type', result.mimeType);
        response.setHeader(
          'Content-Disposition',
          `inline; filename="${result.fileName}"`,
        );
        response.setHeader(
          'Cache-Control',
          'private, no-store, no-cache, must-revalidate',
        );
        response.setHeader('Pragma', 'no-cache');
        response.setHeader('X-Content-Type-Options', 'nosniff');
        return new StreamableFile(result.buffer);
      } catch (err: any) {
        // Only fall through to legacy pre-migration storage if no IdentityDocument exists
        if (err?.status !== 404) {
          throw err;
        }
      }
    }

    const evidence = await this.workflow.getCustomerIdentityImage(
      bookingId,
      side,
      user,
    );
    const isAdmin = Boolean(
      user.roles?.some((r) => String(r).toUpperCase() === 'ADMIN'),
    );
    const isProvider = Boolean(
      user.roles?.some((r) => String(r).toUpperCase() === 'PROVIDER'),
    );
    let validatedAdminReason: string | null = null;
    if (this.identityService) {
      await this.identityService.assertViewRateLimit(
        user,
        IdentityPurpose.BookingHandover,
        bookingId,
        side,
        meta,
      );
      if (isAdmin) {
        validatedAdminReason =
          await this.identityService.assertAdminBreakGlassReason({
            actor: user,
            purpose: IdentityPurpose.BookingHandover,
            contextId: bookingId,
            side,
            reason,
            meta,
          });
      }
    }

    const stream = await this.privateStorage.readPrivateFile(
      evidence.bucket,
      evidence.storageKey,
    );
    const rawBuffer = await this.streamToBuffer(stream);
    const plain = this.identityCrypto
      ? this.identityCrypto.decryptBuffer(rawBuffer)
      : rawBuffer;
    const viewerPrefix = isAdmin ? 'ADMIN' : isProvider ? 'SHOP' : 'OWNER';
    const output = this.identityWatermark
      ? await this.identityWatermark.applyWatermark(plain, {
          viewerLabel: `${viewerPrefix} ${user.email || user.sub.slice(-6)}`,
          contextLabel: `LEGACY-${bookingId.slice(-6)}`,
        })
      : plain;

    if (this.identityAudit) {
      await this.identityAudit.record({
        actorUserId: user.sub,
        actorRole: isAdmin ? 'ADMIN' : isProvider ? 'PROVIDER' : 'CUSTOMER',
        actorLabel: user.email || user.sub,
        action: IdentityAuditAction.ViewGranted,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId,
        side,
        reason:
          validatedAdminReason ??
          (isProvider ? 'HANDOVER_VERIFICATION' : 'OWNER_SELF_VIEW'),
        watermarkApplied: Boolean(this.identityWatermark),
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        metadata: { legacyFallback: true },
      });
    }

    response.setHeader('Content-Type', 'image/jpeg');
    response.setHeader(
      'Content-Disposition',
      `inline; filename="cccd-${side}.jpg"`,
    );
    response.setHeader(
      'Cache-Control',
      'private, no-store, no-cache, must-revalidate',
    );
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(output);
  }

  @Post(':bookingId/overdue/confirm-lost')
  async confirmLostItem(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body() body: { reason?: string; contactAttempts?: number },
  ) {
    return this.overdueDomino.confirmLostItem(bookingId, user, body || {});
  }

  @Post(':bookingId/overdue/reverse')
  async reverseOverdue(
    @CurrentUser() _user: AuthUser,
    @Param('bookingId') bookingId: string,
  ) {
    return this.overdueDomino.reverseOverdueOnReturn(bookingId);
  }

  @Post(':bookingId/overdue/simulate')
  async simulateOverdue(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body() body: { hoursOverdue?: number },
  ) {
    return this.overdueDomino.simulateOverdueForDemo(
      bookingId,
      user,
      body?.hoursOverdue,
    );
  }

  @Post(':bookingId/domino/choice')
  async resolveDominoChoice(
    @CurrentUser() user: AuthUser,
    @Param('bookingId') bookingId: string,
    @Body() body: { action: 'SELECT_ALTERNATIVE' | 'REFUND_100%'; alternativeProductId?: string },
  ) {
    return this.overdueDomino.resolveDominoCustomerChoice(bookingId, user, body);
  }

  @Post('overdue/scan')
  async scanOverdueManually() {
    const count = await this.overdueDomino.scanAndProcessOverdueBookings();
    const refunds = await this.overdueDomino.processDominoAutoRefunds();
    return { success: true, processedOverdueCount: count, autoRefundedDominoCount: refunds };
  }

  private hasValidImageSignature(file: Express.Multer.File): boolean {
    const header = file.buffer?.subarray(0, 12);
    if (!header?.length) return false;
    if (file.mimetype === 'image/jpeg')
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    if (file.mimetype === 'image/png')
      return (
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47
      );
    return (
      file.mimetype === 'image/webp' &&
      header.toString('ascii', 0, 4) === 'RIFF' &&
      header.toString('ascii', 8, 12) === 'WEBP'
    );
  }
}
