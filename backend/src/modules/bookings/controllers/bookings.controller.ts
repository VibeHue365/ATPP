import {
  Body,
  Controller,
  Headers,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import { BookingsService } from '../services/bookings.service';
import { BookingDocument, BookingType } from '../schemas/booking.schema';
import {
  CreateBookingDto,
  CreateProductBookingDto,
  CreatePhotographyBookingDto,
} from '../services/bookings.service';
import { IsString, IsNotEmpty, IsOptional, IsIn } from 'class-validator';
import { PublicMediaService } from '../../storage/services/public-media.service';
import { SkipThrottle } from '@nestjs/throttler';

export class CancelBookingDto {
  @IsString()
  @IsNotEmpty()
  reason: string;

  @IsOptional()
  @IsIn(['CUSTOMER_NO_SHOW', 'WEATHER_FORCE_MAJEURE'])
  reasonCode?: 'CUSTOMER_NO_SHOW' | 'WEATHER_FORCE_MAJEURE';
}

@Controller(['bookings', 'api/bookings'])
@UseGuards(JwtAuthGuard)
export class BookingsController {
  constructor(
    private readonly bookingsService: BookingsService,
    private readonly publicMedia: PublicMediaService,
  ) {}

  @Post('upload-reference')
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
  async uploadReferenceFile(
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) throw new BadRequestException('No file uploaded');
    const upload = await this.publicMedia.uploadImage('bookings', file);
    return { url: upload.url };
  }

  private collectValidationMessages(errors: ValidationError[]): string[] {
    const messages: string[] = [];
    for (const err of errors) {
      if (err.constraints) {
        messages.push(...Object.values(err.constraints));
      }
      if (err.children && err.children.length > 0) {
        messages.push(...this.collectValidationMessages(err.children));
      }
    }
    return messages;
  }

  /** POST /bookings hoặc POST /api/bookings — Tạo booking tổng hợp hoặc booking đơn lẻ */
  @Post()
  async create(
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<BookingDocument> {
    if (body && 'items' in body && Array.isArray(body.items)) {
      const dto = plainToInstance(CreateBookingDto, body);
      const errors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      if (errors.length > 0) {
        throw new BadRequestException(this.collectValidationMessages(errors));
      }
      if (dto.bookingType !== BookingType.AoDaiRental) {
        throw new BadRequestException(
          'Photography và combo phải được tạo qua API giữ lịch chuyên dụng.',
        );
      }
      const key = idempotencyKey?.trim();
      if (!key) {
        throw new BadRequestException('Cần gửi header Idempotency-Key khi tạo đơn thuê áo dài.');
      }
      if (key.length > 160) {
        throw new BadRequestException('Idempotency-Key tối đa 160 ký tự.');
      }
      return this.bookingsService.createBooking(user.sub, dto, key);
    } else {
      const dto = plainToInstance(CreateProductBookingDto, body || {});
      const errors = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      if (errors.length > 0) {
        throw new BadRequestException(this.collectValidationMessages(errors));
      }
      const key = idempotencyKey?.trim() || undefined;
      if (key && key.length > 160) {
        throw new BadRequestException('Idempotency-Key tối đa 160 ký tự.');
      }
      return key
        ? this.bookingsService.createProductBooking(user.sub, dto, key)
        : this.bookingsService.createProductBooking(user.sub, dto);
    }
  }

  /** POST /bookings/product hoặc POST /api/bookings/product */
  @Post('product')
  async createProduct(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateProductBookingDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const key = idempotencyKey?.trim() || undefined;
    if (key && key.length > 160) {
      throw new BadRequestException('Idempotency-Key tối đa 160 ký tự.');
    }
    return key
      ? this.bookingsService.createProductBooking(user.sub, dto, key)
      : this.bookingsService.createProductBooking(user.sub, dto);
  }

  /** POST /bookings/photography hoặc POST /api/bookings/photography */
  @Post('photography')
  async createPhotography(
    @CurrentUser() _user: AuthUser,
    @Body() _dto: CreatePhotographyBookingDto,
  ) {
    throw new BadRequestException(
      'Vui lòng dùng /bookings/photography/hold với địa chỉ và tọa độ bản đồ để giữ lịch trước khi thanh toán.',
    );
  }

  /** GET /bookings/my hoặc GET /api/bookings/my */
  @Get('my')
  async getMy(@CurrentUser() user: AuthUser): Promise<Record<string, any>[]> {
    return this.bookingsService.getMyBookings(user.sub);
  }

  /** GET /bookings/provider hoặc GET /api/bookings/provider */
  @Get('provider')
  @UseGuards(RolesGuard)
  @Roles('PROVIDER', 'ADMIN')
  @SkipThrottle()
  async getProvider(
    @CurrentUser() user: AuthUser,
  ): Promise<Record<string, any>[]> {
    return this.bookingsService.getProviderBookings(user.sub);
  }

  /** GET /bookings/:id hoặc GET /api/bookings/:id */
  @Post(':id/photoshoot-schedules/:scheduleId/location-change-requests')
  async requestPhotographyLocationChange(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('scheduleId') scheduleId: string,
    @Body()
    body: {
      address: string;
      latitude: number;
      longitude: number;
      note?: string;
    },
  ) {
    return this.bookingsService.requestPhotographyLocationChange(
      id,
      scheduleId,
      user.sub,
      body,
    );
  }

  @Patch(
    ':id/photoshoot-schedules/:scheduleId/location-change-requests/resolve',
  )
  async resolvePhotographyLocationChange(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('scheduleId') scheduleId: string,
    @Body() body: { approved: boolean; note?: string },
  ) {
    if (typeof body?.approved !== 'boolean')
      throw new BadRequestException('approved must be a boolean.');
    return this.bookingsService.resolvePhotographyLocationChange(
      id,
      scheduleId,
      user.sub,
      body.approved,
      body.note,
    );
  }
  @Get(':id')
  async getById(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ): Promise<Record<string, any>> {
    return this.bookingsService.getBookingById(id, user.sub, user.roles);
  }

  /** POST /bookings/:id/complete */
  @Post(':id/complete')
  async complete(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.bookingsService.completeBooking(id, user.sub, user.roles);
  }

  /**
   * POST /bookings/:id/confirm-complete
   * Customer xác nhận hài lòng sau buổi chụp ảnh.
   * Chỉ hoạt động khi booking ở trạng thái AWAITING_REVIEW và caller là customer của booking.
   */
  @Post(':id/confirm-complete')
  async confirmComplete(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    return this.bookingsService.confirmCompleteByCustomer(id, user.sub);
  }

  /** PATCH /bookings/:id/status — Provider cập nhật trạng thái đơn hàng */
  @Patch(':id/status')
  async updateStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      status: string;
      note?: string;
      handoverPhotos?: string[];
      deliveredPhotos?: string[];
      deliveryDriveUrl?: string;
      evidencePhotos?: string[];
      assignedStaffId?: string;
      executionMode?: 'OWNER_SELF' | 'ASSIGNED_STAFF';
      checkInPhotoUrl?: string;
      latitude?: number;
      longitude?: number;
      overrideStaffGate?: boolean;
      overrideReason?: string;
    },
  ) {
    if (!body?.status) throw new BadRequestException('Thiếu trường status');
    const hasPhotoshootOptions =
      body.executionMode !== undefined ||
      body.checkInPhotoUrl !== undefined ||
      body.latitude !== undefined ||
      body.longitude !== undefined ||
      body.overrideStaffGate !== undefined ||
      body.overrideReason !== undefined;
    const photoshootOptions = hasPhotoshootOptions
      ? {
          executionMode: body.executionMode,
          checkInPhotoUrl: body.checkInPhotoUrl,
          latitude: body.latitude,
          longitude: body.longitude,
          overrideStaffGate: body.overrideStaffGate,
          overrideReason: body.overrideReason,
        }
      : undefined;

    if (photoshootOptions !== undefined) {
      return this.bookingsService.updateBookingStatus(
        id,
        body.status,
        body.note,
        user.sub,
        user.roles,
        body.handoverPhotos,
        body.deliveredPhotos,
        body.deliveryDriveUrl,
        body.evidencePhotos,
        false,
        body.assignedStaffId,
        photoshootOptions,
      );
    }
    if (body.assignedStaffId !== undefined) {
      return this.bookingsService.updateBookingStatus(
        id,
        body.status,
        body.note,
        user.sub,
        user.roles,
        body.handoverPhotos,
        body.deliveredPhotos,
        body.deliveryDriveUrl,
        body.evidencePhotos,
        false,
        body.assignedStaffId,
      );
    }
    return this.bookingsService.updateBookingStatus(
      id,
      body.status,
      body.note,
      user.sub,
      user.roles,
      body.handoverPhotos,
      body.deliveredPhotos,
      body.deliveryDriveUrl,
      body.evidencePhotos,
    );
  }

  /** GET /bookings/:id/available-staff */
  @Get(':id/available-staff')
  @UseGuards(RolesGuard)
  @Roles('PROVIDER', 'ADMIN')
  async getAvailableStaffForBooking(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    return this.bookingsService.getAvailableStaffForBooking(
      id,
      user.sub,
      user.roles,
    );
  }

  /** GET /bookings/:id/schedules/:scheduleId/available-staff */
  @Get(':id/schedules/:scheduleId/available-staff')
  @UseGuards(RolesGuard)
  @Roles('PROVIDER', 'ADMIN')
  async getAvailableStaffForSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('scheduleId') scheduleId: string,
  ) {
    return this.bookingsService.getAvailableStaffForSchedule(
      id,
      scheduleId,
      user.sub,
      user.roles,
    );
  }

  /** PATCH /bookings/:id/schedules/:scheduleId/assign-staff */
  @Patch(':id/schedules/:scheduleId/assign-staff')
  @UseGuards(RolesGuard)
  @Roles('PROVIDER', 'ADMIN')
  async assignStaffToSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('scheduleId') scheduleId: string,
    @Body() body: { staffId: string; reason?: string },
  ) {
    if (!body?.staffId) {
      throw new BadRequestException('Thiếu mã thợ chụp (staffId)');
    }
    return this.bookingsService.assignStaffToSchedule(
      id,
      scheduleId,
      body.staffId,
      user.sub,
      user.roles,
      body.reason,
    );
  }

  /** PATCH /bookings/:id/schedules/:scheduleId/assign-owner-self */
  @Patch(':id/schedules/:scheduleId/assign-owner-self')
  @UseGuards(RolesGuard)
  @Roles('PROVIDER', 'ADMIN')
  async assignOwnerSelfToSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('scheduleId') scheduleId: string,
    @Body() body?: { reason?: string },
  ) {
    return this.bookingsService.assignOwnerSelfToSchedule(
      id,
      scheduleId,
      user.sub,
      user.roles,
      body?.reason,
    );
  }

  /** POST /bookings/:id/schedules/:scheduleId/reject-check-in */
  @Post(':id/schedules/:scheduleId/reject-check-in')
  @UseGuards(RolesGuard)
  @Roles('PROVIDER', 'ADMIN')
  async rejectScheduleCheckIn(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('scheduleId') scheduleId: string,
    @Body() body: { reason?: string },
  ) {
    if (!body?.reason?.trim()) {
      throw new BadRequestException(
        'Vui lòng nhập lý do yêu cầu thợ check-in lại.',
      );
    }
    return this.bookingsService.rejectScheduleCheckIn(
      id,
      scheduleId,
      body.reason,
      user.sub,
      user.roles,
    );
  }

  /** POST /bookings/:id/schedules/:scheduleId/finish-shoot */
  @Post(':id/schedules/:scheduleId/finish-shoot')
  @UseGuards(RolesGuard)
  @Roles('PROVIDER', 'ADMIN')
  async finishScheduleShootAsProvider(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('scheduleId') scheduleId: string,
    @Body() body?: { note?: string; overrideReason?: string },
  ) {
    return this.bookingsService.finishScheduleShootAsProvider(
      id,
      scheduleId,
      user.sub,
      user.roles,
      body,
    );
  }

  /** POST /bookings/:id/cancel hoặc POST /api/bookings/:id/cancel */
  @Post(':id/cancel')
  async cancel(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookingsService.cancelBooking(
      id,
      user.sub,
      user.roles || [],
      dto?.reason,
      dto?.reasonCode
        ? {
            customerNoShow: dto.reasonCode === 'CUSTOMER_NO_SHOW',
            weatherForceMajeure: dto.reasonCode === 'WEATHER_FORCE_MAJEURE',
          }
        : undefined,
    );
  }

  /** POST /bookings/:id/customer-refund-unprepared */
  @Post(':id/customer-refund-unprepared')
  async customerRefundUnprepared(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body?: { reason?: string },
  ) {
    return this.bookingsService.customerRefundUnpreparedRental(
      id,
      user.sub,
      body?.reason,
    );
  }

  /** PATCH /bookings/:id/reschedule — Khách hàng gửi yêu cầu đổi lịch; provider phải duyệt. */
  @Patch(':id/reschedule')
  async reschedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      itemId: string;
      newRentalFrom?: string;
      newRentalTo?: string;
      newShootDate?: string;
      newShootTimeSlot?: string;
      reason?: string;
    },
  ) {
    if (!body?.itemId) throw new BadRequestException('Thiếu trường itemId');
    return this.bookingsService.rescheduleBooking(id, user.sub, body);
  }

  @Patch(':id/items/:itemId/reschedule-requests/resolve')
  async resolveRescheduleRequest(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() body: { approved: boolean; note?: string },
  ) {
    if (typeof body?.approved !== 'boolean') {
      throw new BadRequestException('approved must be a boolean.');
    }
    return this.bookingsService.resolveRescheduleRequest(
      id,
      itemId,
      user.sub,
      body.approved,
      body.note,
    );
  }

  /** GET /bookings hoặc GET /api/bookings */
  @Get()
  async getMyBookings(@CurrentUser() user: AuthUser): Promise<any[]> {
    return this.bookingsService.getCustomerBookings(user.sub);
  }

  /** GET /bookings/busy-dates/product/:productId hoặc GET /api/bookings/busy-dates/product/:productId */

  /** GET /bookings/busy-dates/provider/:providerId hoặc GET /api/bookings/busy-dates/provider/:providerId */

  /** GET /bookings/stock/product/:productId/summary */
  @Get('stock/product/:productId/summary')
  async getProductStockSummary(@Param('productId') productId: string) {
    return this.bookingsService.getProductStockSummary(productId);
  }

  @Post('stock/batch')
  async getProductStockBatch(
    @Body()
    body: {
      items?: Array<{
        key?: string;
        productId?: string;
        size?: string;
        color?: string;
      }>;
    },
  ) {
    return this.bookingsService.getProductStockCounts(body?.items ?? []);
  }

  /** GET /bookings/stock/product/:productId */
  @Get('stock/product/:productId')
  async getProductStock(
    @Param('productId') productId: string,
    @Query('size') size: string,
    @Query('color') color: string,
  ) {
    if (!size || !color) {
      throw new BadRequestException('size and color queries are required');
    }
    return this.bookingsService.getProductStockCount(productId, size, color);
  }

  @Post(':id/customer-confirm-pickup')
  async customerConfirmPickup(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() body?: { evidencePhotos?: string[] },
  ) {
    return this.bookingsService.customerConfirmPickup(
      id,
      user.sub,
      body?.evidencePhotos,
    );
  }

  @Post(':id/customer-report-damage')
  async customerReportDamage(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() body: { description: string; evidencePhotos: string[] },
  ) {
    return this.bookingsService.customerReportDamage(
      id,
      user.sub,
      body.description,
      body.evidencePhotos,
    );
  }

  @Post(':id/customer-reject-handover')
  async customerRejectHandover(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body() body: { reason: string; evidencePhotos: string[] },
  ) {
    return this.bookingsService.customerRejectHandover(
      id,
      user.sub,
      body.reason,
      body.evidencePhotos,
    );
  }

  @Post(':id/customer-return')
  async customerReturn(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Body()
    body?: {
      note?: string;
      evidencePhotos?: string[];
      bookingItemId?: string;
      itemId?: string;
    },
  ) {
    return this.bookingsService.customerReturn(
      id,
      user.sub,
      user.roles,
      body?.note,
      body?.evidencePhotos,
      body?.bookingItemId || body?.itemId,
    );
  }
}
