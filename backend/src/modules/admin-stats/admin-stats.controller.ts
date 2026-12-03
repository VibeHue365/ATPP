import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Post,
  Query,
  Param,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Permissions } from '../../common/decorators/permissions.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { AdminStatsService } from './admin-stats.service';
import { AdminAiAnalyticsService } from './admin-ai-analytics.service';

@Controller([
  'admin/stats',
  'admin-stats',
  'api/v1/admin-stats',
  'api/v1/admin',
])
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
export class AdminStatsController {
  constructor(
    private readonly adminStatsService: AdminStatsService,
    private readonly adminAiAnalyticsService: AdminAiAnalyticsService,
  ) {}

  @Get('rental-bookings')
  @Roles('ADMIN', 'PROVIDER', 'SHOP')
  @Permissions()
  async getRentalBookings(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('shopId') shopId?: string,
    @Query('providerId') providerId?: string,
  ) {
    return this.adminStatsService.getRentalBookings(
      { from: from || startDate, to: to || endDate, shopId, providerId },
      user,
    );
  }

  @Get('top-products')
  @Roles('ADMIN', 'PROVIDER', 'SHOP')
  @Permissions()
  async getTopProducts(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('providerId') providerId?: string,
    @Query('limit') limit?: number,
  ) {
    return this.adminStatsService.getTopProducts(
      { shopId, providerId, limit },
      user,
    );
  }

  @Get('inventory-breakdown')
  @Roles('ADMIN', 'PROVIDER', 'SHOP')
  @Permissions()
  async getInventoryBreakdown(
    @CurrentUser() user: AuthUser,
    @Query('shopId') shopId?: string,
    @Query('providerId') providerId?: string,
  ) {
    return this.adminStatsService.getInventoryBreakdown(
      { shopId, providerId },
      user,
    );
  }

  @Get('revenue-trends')
  @Roles('ADMIN', 'PROVIDER', 'SHOP')
  @Permissions()
  async getRevenueTrends(
    @CurrentUser() user: AuthUser,
    @Query('groupBy') groupBy?: string,
    @Query('shopId') shopId?: string,
    @Query('providerId') providerId?: string,
  ) {
    return this.adminStatsService.getRevenueTrends(
      { groupBy, shopId, providerId },
      user,
    );
  }

  @Get('popular-concepts')
  @Roles('ADMIN', 'PROVIDER', 'SHOP')
  @Permissions()
  async getPopularConcepts(
    @CurrentUser() user: AuthUser,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('period') period?: string,
    @Query('shopId') shopId?: string,
    @Query('providerId') providerId?: string,
  ) {
    return this.adminStatsService.getPopularConcepts(
      { from, to, period, shopId, providerId },
      user,
    );
  }

  @Get('booking-conversion')
  @Roles('ADMIN')
  @Permissions()
  async getConversionMetrics(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('period') period?: string,
    @Query('month') month?: string,
  ) {
    return this.adminStatsService.getConversionMetrics({
      from,
      to,
      period,
      month,
    });
  }

  @Get('shops-overview')
  @Roles('ADMIN')
  @Permissions()
  async getShopsOverview() {
    return this.adminStatsService.getShopsOverview();
  }

  @Get('photographers-overview')
  @Roles('ADMIN')
  @Permissions()
  async getPhotographersOverview(@Query('location') location?: string) {
    return this.adminStatsService.getPhotographersOverview(location);
  }

  @Get('photographers/low-rating')
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async getLowRatingPhotographers(@Query('threshold') threshold?: string) {
    const parsedThreshold = Number(threshold);
    return this.adminStatsService.getLowRatingPhotographers(
      Number.isFinite(parsedThreshold) ? parsedThreshold : 3.5,
    );
  }

  @Get('user-growth')
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async getUserGrowth(@Query('from') from?: string, @Query('to') to?: string) {
    return this.adminStatsService.getUserGrowth({ from, to });
  }

  @Get('user-growth/export')
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async exportUserGrowth(
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const file = await this.adminStatsService.exportUserGrowth({ from, to });
    response.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    response.setHeader(
      'Content-Disposition',
      'attachment; filename="user-growth.xlsx"',
    );
    return new StreamableFile(file);
  }

  @Get()
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async getStats(
    @CurrentUser() user: AuthUser,
    @Query('period') period = 'month',
    @Query('month') month?: string,
  ) {
    this.checkAdminRole(user);
    return month
      ? this.adminStatsService.getAdminStats(period, month)
      : this.adminStatsService.getAdminStats(period);
  }

  @Get('customers')
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async getCustomers(
    @CurrentUser() user: AuthUser,
    @Query('page') page = 1,
    @Query('limit') limit = 10,
    @Query('search') search?: string,
  ) {
    this.checkAdminRole(user);
    return this.adminStatsService.getAllCustomers(+page, +limit, search);
  }

  @Get('providers')
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async getProviders(
    @CurrentUser() user: AuthUser,
    @Query('page') page = 1,
    @Query('limit') limit = 10,
    @Query('search') search?: string,
    @Query('sortBy') sortBy?: string,
  ) {
    this.checkAdminRole(user);
    return this.adminStatsService.getAllProviders(+page, +limit, search, sortBy);
  }

  @Get('bookings')
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async getBookings(
    @CurrentUser() user: AuthUser,
    @Query('page') page = 1,
    @Query('limit') limit = 10,
    @Query('search') search?: string,
    @Query('status') status?: string,
    @Query('bookingType') bookingType?: string,
    @Query('city') city?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('returnSort') returnSort?: string,
  ) {
    this.checkAdminRole(user);
    return this.adminStatsService.getAllBookings(
      +page,
      +limit,
      search,
      status,
      bookingType,
      city,
      startDate,
      endDate,
      returnSort,
    );
  }

  @Get('transactions')
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async getTransactions(
    @CurrentUser() user: AuthUser,
    @Query('page') page = 1,
    @Query('limit') limit = 10,
  ) {
    this.checkAdminRole(user);
    return this.adminStatsService.getAllTransactions(+page, +limit);
  }

  @Get('customers/:id/detail')
  async getCustomerDetail(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    this.checkAdminRole(user);
    return this.adminStatsService.getCustomerDetail(id);
  }

  @Patch('customers/:id/ban')
  @Roles('ADMIN')
  @Permissions('user:manage')
  async banCustomer(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    this.checkAdminRole(user);
    return this.adminStatsService.banCustomer(id);
  }

  @Patch('customers/:id/unban')
  @Roles('ADMIN')
  @Permissions('user:manage')
  async unbanCustomer(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    this.checkAdminRole(user);
    return this.adminStatsService.unbanCustomer(id);
  }

  @Patch('customers/:id/unrestrict')
  @Roles('ADMIN')
  @Permissions('user:manage')
  async unrestrictCustomer(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
  ) {
    this.checkAdminRole(user);
    return this.adminStatsService.unrestrictCustomer(id);
  }

  @Patch('bookings/:id/status')
  @Roles('ADMIN')
  @Permissions('dashboard:read')
  async updateBookingStatus(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body('status') status: string,
    @Body('note') note?: string,
  ) {
    this.checkAdminRole(user);
    return this.adminStatsService.updateBookingStatus(id, status, note);
  }

  @Get('ai-analytics')
  async getAiAnalytics(
    @CurrentUser() user: AuthUser,
    @Query('question') question?: string,
  ) {
    this.checkAdminRole(user);
    return this.adminAiAnalyticsService.getAiAnalytics(question);
  }

  @Post('ai-analytics/ask')
  async askAiCopilot(
    @CurrentUser() user: AuthUser,
    @Body('question') question: string,
  ) {
    this.checkAdminRole(user);
    return this.adminAiAnalyticsService.getAiAnalytics(question);
  }

  private checkAdminRole(user: AuthUser) {
    if (!user.roles?.includes('ADMIN') && !user.roles?.includes('admin')) {
      throw new ForbiddenException(
        'Admin role is required to access admin statistics',
      );
    }
  }
}
