import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { IdentityPurpose } from '../schemas/identity-document.schema';
import { IdentityService } from '../services/identity.service';

interface RequestMeta {
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}

@Controller(['identity', 'api/identity'])
@UseGuards(JwtAuthGuard)
export class IdentityController {
  constructor(private readonly identityService: IdentityService) {}

  private meta(request: RequestMeta) {
    const ua = request.headers?.['user-agent'];
    return {
      ipAddress: request.ip ?? null,
      userAgent: (Array.isArray(ua) ? ua[0] : ua) ?? null,
    };
  }

  private parsePurpose(raw: string): IdentityPurpose {
    const upper = String(raw || '').toUpperCase();
    if (upper === IdentityPurpose.BookingHandover) {
      return IdentityPurpose.BookingHandover;
    }
    if (upper === IdentityPurpose.ProviderKyc) {
      return IdentityPurpose.ProviderKyc;
    }
    throw new BadRequestException(
      'Mục đích tài liệu CCCD phải là BOOKING_HANDOVER hoặc PROVIDER_KYC.',
    );
  }

  @Post('documents')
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
  async uploadDocument(
    @CurrentUser() user: AuthUser,
    @UploadedFiles()
    files: {
      front?: Express.Multer.File[];
      back?: Express.Multer.File[];
    },
    @Body()
    body: {
      purpose?: string;
      contextId?: string;
      consentAccepted?: boolean | string;
      consentVersion?: string;
      idNumber?: string;
      fullName?: string;
      notes?: string;
      frontBase64?: string;
      backBase64?: string;
    },
    @Req() request: RequestMeta,
  ) {
    const purpose = this.parsePurpose(body?.purpose || 'BOOKING_HANDOVER');
    if (purpose !== IdentityPurpose.BookingHandover) {
      throw new BadRequestException(
        'Vui lòng tải CCCD đối tác qua quy trình /provider-verifications/:id/documents.',
      );
    }
    if (!body?.contextId) {
      throw new BadRequestException('Thiếu contextId của đơn hàng.');
    }

    const frontFile = files?.front?.[0];
    const backFile = files?.back?.[0];

    return this.identityService.upsertBookingHandoverDocument(
      body.contextId,
      user,
      {
        frontBuffer: frontFile?.buffer,
        frontMimeType: frontFile?.mimetype,
        backBuffer: backFile?.buffer,
        backMimeType: backFile?.mimetype,
      },
      {
        consentAccepted: body.consentAccepted,
        consentVersion: body.consentVersion,
        idNumber: body.idNumber,
        fullName: body.fullName,
        notes: body.notes,
        frontBase64: body.frontBase64,
        backBase64: body.backBase64,
        allowImplicitLegacyConsent: false,
      },
      this.meta(request),
    );
  }

  @Get('documents/context/:purpose/:contextId')
  async getByContext(
    @CurrentUser() user: AuthUser,
    @Param('purpose') rawPurpose: string,
    @Param('contextId') contextId: string,
  ) {
    const purpose = this.parsePurpose(rawPurpose);
    return this.identityService.getContextSummary(purpose, contextId, user);
  }

  @Get('documents/:documentId/image/:side')
  async streamImage(
    @CurrentUser() user: AuthUser,
    @Param('documentId') documentId: string,
    @Param('side') side: string,
    @Query('reason') reason: string | undefined,
    @Req() request: RequestMeta,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (side !== 'front' && side !== 'back') {
      throw new BadRequestException('Mặt ảnh CCCD phải là front hoặc back.');
    }

    const result = await this.identityService.streamSecureImageByDocumentId(
      documentId,
      side,
      user,
      { reason, requireAdminReason: true },
      this.meta(request),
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
  }

  @Get('documents/:documentId/audit-logs')
  async getAuditLogs(
    @CurrentUser() user: AuthUser,
    @Param('documentId') documentId: string,
  ) {
    return this.identityService.getAccessAuditLogs(documentId, user);
  }

  @Delete('documents/:documentId')
  async purgeEarly(
    @CurrentUser() user: AuthUser,
    @Param('documentId') documentId: string,
    @Req() request: RequestMeta,
  ) {
    return this.identityService.purgeByOwner(
      documentId,
      user,
      this.meta(request),
    );
  }
}
