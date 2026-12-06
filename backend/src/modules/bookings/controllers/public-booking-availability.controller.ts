import { Controller, Get, Param, Query } from '@nestjs/common';
import { BookingsService } from '../services/bookings.service';
import { ParseObjectIdPipe } from '../../../common/pipes/parse-object-id.pipe';

/**
 * Read-only availability data used by public product and photographer pages.
 * These routes intentionally live outside the authenticated controller.
 */
@Controller(['bookings', 'api/bookings'])
export class PublicBookingAvailabilityController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Get('busy-dates/product/:productId')
  getProductBusyDates(
    @Param('productId', new ParseObjectIdPipe('ID sản phẩm không hợp lệ'))
    productId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return from || to
      ? this.bookingsService.getBusySchedulesForProduct(productId, from, to)
      : this.bookingsService.getBusySchedulesForProduct(productId);
  }

  @Get('busy-dates/provider/:providerId')
  getProviderBusyDates(
    @Param('providerId', new ParseObjectIdPipe('ID nhà cung cấp không hợp lệ'))
    providerId: string,
    @Query('staffId') staffId?: string,
  ) {
    return staffId
      ? this.bookingsService.getBusySchedulesForProvider(providerId, staffId)
      : this.bookingsService.getBusySchedulesForProvider(providerId);
  }
}
