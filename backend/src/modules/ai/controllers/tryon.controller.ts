import {
  BadRequestException,
  Body,
  Controller,
  Get,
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
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

@Controller('ai')
@UseGuards(JwtAuthGuard)
export class TryonController {
  constructor(
    private readonly tryonService: TryonService,
    private readonly rateLimitService: RateLimitService,
  ) {}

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
    @Body() body: { category?: string; num_timesteps?: string },
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    await this.rateLimitService.assertRateLimit(`ai_tryon_${user.sub}`, 10, 60);

    const personFile = files?.person_image?.[0];
    const clothFile = files?.cloth_image?.[0];

    if (!personFile || !clothFile) {
      throw new BadRequestException('Vui lòng tải lên đủ ảnh người mẫu và ảnh trang phục.');
    }
    if (!ALLOWED_IMAGE_MIMES.has(personFile.mimetype) || !ALLOWED_IMAGE_MIMES.has(clothFile.mimetype)) {
      throw new BadRequestException('Chỉ hỗ trợ ảnh định dạng JPG, PNG hoặc WEBP.');
    }

    const category = ALLOWED_CATEGORIES.has(body?.category ?? '')
      ? (body.category as string)
      : 'one-pieces';
    const parsedSteps = Number.parseInt(body?.num_timesteps ?? '10', 10);
    const numTimesteps = Number.isFinite(parsedSteps) ? Math.max(8, Math.min(parsedSteps, 30)) : 10;

    const imageBuffer = await this.tryonService.generate2D({
      personBuffer: personFile.buffer,
      personFilename: personFile.originalname,
      personMimeType: personFile.mimetype,
      clothBuffer: clothFile.buffer,
      clothFilename: clothFile.originalname,
      clothMimeType: clothFile.mimetype,
      category,
      numTimesteps,
    });

    response.setHeader('Content-Type', 'image/png');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(imageBuffer);
  }
}
