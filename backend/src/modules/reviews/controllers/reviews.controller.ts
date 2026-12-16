import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  UnsupportedMediaTypeException,
  ForbiddenException,
} from '@nestjs/common';
import {
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { Permissions } from '../../../common/decorators/permissions.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import { ReviewsService } from '../services/reviews.service';
import { PublicMediaService } from '../../storage/services/public-media.service';

export class CreateReviewDto {
  @Transform(({ value }) => {
    if (!value) return value;
    if (typeof value === 'object' && value._id) return value._id.toString();
    if (typeof value === 'string') return value.trim();
    return value;
  })
  @IsString()
  @IsNotEmpty()
  bookingId: string;

  @Transform(({ value }) => {
    if (!value) return value;
    if (typeof value === 'object' && value._id) return value._id.toString();
    if (typeof value === 'string') return value.trim();
    return value;
  })
  @IsString()
  @IsNotEmpty()
  bookingItemId: string;

  @IsNumber()
  @Min(1)
  @Max(5)
  rating: number;

  @IsString()
  @IsOptional()
  comment?: string;

  @IsArray()
  @IsOptional()
  images?: string[];

  @Transform(({ value }) => {
    if (!value) return undefined;
    if (typeof value === 'object' && value._id) return value._id.toString();
    if (typeof value === 'string') return value.trim() || undefined;
    return value;
  })
  @IsString()
  @IsOptional()
  productId?: string;

  @Transform(({ value }) => {
    if (!value) return undefined;
    if (typeof value === 'object' && value._id) return value._id.toString();
    if (typeof value === 'string') return value.trim() || undefined;
    return value;
  })
  @IsString()
  @IsOptional()
  photographyPackageId?: string;

  @Transform(({ value }) => {
    if (!value) return undefined;
    if (typeof value === 'object' && value._id) return value._id.toString();
    if (typeof value === 'string') return value.trim() || undefined;
    return value;
  })
  @IsString()
  @IsOptional()
  comboPromotionId?: string;

  @IsBoolean()
  @IsOptional()
  isCombo?: boolean;
}

export class ReplyReviewDto {
  @IsString()
  @IsNotEmpty()
  reply: string;
}

export class ReportReviewDto {
  @IsString()
  @IsNotEmpty()
  reason: string;
}

export class ReportCustomerReviewDto {
  @IsString()
  @IsNotEmpty()
  reason: string;

  @IsString()
  @IsOptional()
  reasonType?: string;

  @IsString()
  @IsOptional()
  description?: string;
}

export class RateCustomerDto {
  @IsString()
  @IsNotEmpty()
  bookingId: string;

  @IsNumber()
  @Min(1)
  @Max(5)
  rating: number;

  @IsString()
  @IsOptional()
  comment?: string;
}

export class HandleReportDto {
  @IsString()
  @IsNotEmpty()
  action: 'DELETE' | 'DISMISS' | 'HIDE' | 'UNDER_REVIEW' | 'CONFIRM';

  @IsString()
  @IsOptional()
  reason?: string;
}

@Controller('reviews')
export class ReviewsController {
  constructor(
    private readonly reviewsService: ReviewsService,
    private readonly publicMedia: PublicMediaService,
  ) {}

  @Post()
  @UseGuards(JwtAuthGuard)
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateReviewDto) {
    return this.reviewsService.createReview(user.sub, dto);
  }

  @Post(':id/reply')
  @UseGuards(JwtAuthGuard)
  async reply(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReplyReviewDto,
  ) {
    return this.reviewsService.replyToReview(user.sub, id, dto.reply);
  }

  @Post(':id/report')
  @UseGuards(JwtAuthGuard)
  async report(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReportReviewDto,
  ) {
    return this.reviewsService.reportReview(id, dto.reason, user.sub);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getMyReviews(@CurrentUser() user: AuthUser) {
    return this.reviewsService.getMyReviews(user.sub);
  }

  @Get('stats')
  @UseGuards(JwtAuthGuard)
  async getStats(@CurrentUser() user: AuthUser) {
    return this.reviewsService.getReviewStats(user.sub);
  }

  @Get('provider/:providerId')
  async getByProvider(@Param('providerId') providerId: string) {
    return this.reviewsService.getReviewsForProvider(providerId);
  }

  @Get('my-status/:productId')
  @UseGuards(JwtAuthGuard)
  async getMyReviewStatus(
    @CurrentUser() user: AuthUser,
    @Param('productId') productId: string,
  ) {
    return this.reviewsService.getMyReviewStatus(user.sub, productId);
  }

  @Get('item/:itemId')
  async getByItem(@Param('itemId') itemId: string) {
    return this.reviewsService.getReviewsForItem(itemId);
  }

  @Get('combo/:comboId')
  async getByCombo(@Param('comboId') comboId: string) {
    return this.reviewsService.getReviewsForCombo(comboId);
  }

  @Post('customer')
  @UseGuards(JwtAuthGuard)
  async rateCust(@CurrentUser() user: AuthUser, @Body() dto: RateCustomerDto) {
    return this.reviewsService.rateCustomer(user.sub, dto);
  }

  @Get('customer/me')
  @UseGuards(JwtAuthGuard)
  async getMyReceivedCustomerReviews(@CurrentUser() user: AuthUser) {
    return this.reviewsService.getCustomerReceivedReviews(user.sub);
  }

  @Post('customer/:id/report')
  @UseGuards(JwtAuthGuard)
  async reportCustomerReview(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ReportCustomerReviewDto,
  ) {
    return this.reviewsService.reportCustomerReview(user.sub, id, dto);
  }

  @Get('customer/:customerId/trust')
  @UseGuards(JwtAuthGuard)
  async getTrustScore(@Param('customerId') customerId: string) {
    return this.reviewsService.getCustomerTrustScore(customerId);
  }

  private checkAdmin(user: AuthUser) {
    const roles = user.roles || [];
    if (!roles.includes('ADMIN') && !roles.includes('admin')) {
      throw new ForbiddenException(
        'Bạn không có quyền truy cập chức năng Admin',
      );
    }
  }

  @Post('upload')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024 },
      fileFilter: (_request, file, callback) => {
        const allowedMimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
        if (!allowedMimeTypes.includes(file.mimetype)) {
          callback(
            new UnsupportedMediaTypeException(
              'Only jpg, png, and webp images are allowed',
            ),
            false,
          );
          return;
        }
        callback(null, true);
      },
      storage: memoryStorage(),
    }),
  )
  async uploadImage(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ url: string }> {
    if (!file) throw new BadRequestException('File is required');
    const upload = await this.publicMedia.uploadImage('reviews', file);
    return { url: upload.url };
  }

  @Get('admin/reported')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('moderation:read')
  async getReportedReviews(@CurrentUser() user: AuthUser) {
    this.checkAdmin(user);
    return this.reviewsService.getReportedReviewsForAdmin();
  }

  @Post(':id/handle-report')
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Permissions('moderation:manage')
  async handleReport(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: HandleReportDto,
  ) {
    this.checkAdmin(user);
    return this.reviewsService.handleReportedReview(id, dto.action, dto.reason);
  }
}
