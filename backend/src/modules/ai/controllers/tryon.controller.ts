import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Post,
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
import { RateLimitService } from '../../auth/services/rate-limit.service';
import { TryonService } from '../services/tryon.service';

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_CATEGORIES = new Set(['one-pieces', 'tops', 'bottoms']);
const ALLOWED_PHOTO_TYPES = new Set(['flat-lay', 'model']);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const DAY_WINDOW_SECONDS = 86_400;

@Controller('ai')
@UseGuards(JwtAuthGuard)
export class TryonController {
  constructor(
    private readonly tryonService: TryonService,
    private readonly rateLimitService: RateLimitService,
  ) {}

  private async enforceQuota(
    key: string,
    limit: number,
    windowSeconds: number,
    exceededMessage: string,
  ): Promise<void> {
    if (limit <= 0) {
      return;
    }
    try {
      await this.rateLimitService.assertRateLimit(key, limit, windowSeconds);
    } catch (error) {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.TOO_MANY_REQUESTS
      ) {
        throw new HttpException(exceededMessage, HttpStatus.TOO_MANY_REQUESTS);
      }
      throw error;
    }
  }

  @Get('tryon-2d/health')
  async checkHealth() {
    return this.tryonService.checkHealth();
  }

  @Post('tryon-2d')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'person_image', maxCount: 1 },
        { name: 'cloth_image', maxCount: 1 },
      ],
      {
        limits: { fileSize: MAX_UPLOAD_BYTES },
        storage: memoryStorage(),
      },
    ),
  )
  async generate2D(
    @CurrentUser() user: AuthUser,
    @UploadedFiles()
    files: {
      person_image?: Express.Multer.File[];
      cloth_image?: Express.Multer.File[];
    },
    @Body() body: { category?: string; num_timesteps?: string; garment_photo_type?: string },
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    this.tryonService.assertEnabled();

    const personFile = files?.person_image?.[0];
    const clothFile = files?.cloth_image?.[0];

    if (!personFile || !clothFile) {
      throw new BadRequestException('Vui lòng tải lên đủ ảnh người mẫu và ảnh trang phục.');
    }
    if (!ALLOWED_IMAGE_MIMES.has(personFile.mimetype) || !ALLOWED_IMAGE_MIMES.has(clothFile.mimetype)) {
      throw new BadRequestException('Chỉ hỗ trợ ảnh định dạng JPG, PNG hoặc WEBP.');
    }

    const { perMinuteUserLimit, dailyUserLimit, dailyGlobalLimit } =
      this.tryonService.getQuotaLimits();
    const dateKey = this.tryonService.getVietnamDateKey();

    await this.enforceQuota(
      `ai_tryon_${user.sub}`,
      perMinuteUserLimit,
      60,
      `Bạn thao tác quá nhanh (tối đa ${perMinuteUserLimit} lượt/phút). Vui lòng thử lại sau 1 phút.`,
    );
    await this.enforceQuota(
      `ai_tryon_day_${dateKey}_${user.sub}`,
      dailyUserLimit,
      DAY_WINDOW_SECONDS,
      `Bạn đã sử dụng hết hạn mức thử đồ AI hôm nay (tối đa ${dailyUserLimit} lượt/ngày). Vui lòng quay lại vào ngày mai.`,
    );
    await this.enforceQuota(
      `ai_tryon_global_${dateKey}`,
      dailyGlobalLimit,
      DAY_WINDOW_SECONDS,
      'Hệ thống thử đồ AI đã đạt giới hạn lượt xử lý trong ngày để bảo vệ tài nguyên GPU. Vui lòng quay lại vào ngày mai.',
    );

    const category = ALLOWED_CATEGORIES.has(body?.category ?? '')
      ? (body.category as string)
      : 'one-pieces';
    const garmentPhotoType = ALLOWED_PHOTO_TYPES.has(body?.garment_photo_type ?? '')
      ? (body.garment_photo_type as string)
      : 'flat-lay';
    const parsedSteps = Number.parseInt(body?.num_timesteps ?? '10', 10);
    const numTimesteps = Number.isFinite(parsedSteps) ? Math.max(8, Math.min(parsedSteps, 24)) : 10;

    const imageBuffer = await this.tryonService.generate2D({
      personBuffer: personFile.buffer,
      personFilename: personFile.originalname,
      personMimeType: personFile.mimetype,
      clothBuffer: clothFile.buffer,
      clothFilename: clothFile.originalname,
      clothMimeType: clothFile.mimetype,
      category,
      numTimesteps,
      garmentPhotoType,
    });

    response.setHeader('Content-Type', 'image/png');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(imageBuffer);
  }
}
