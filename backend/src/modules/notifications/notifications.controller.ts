import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { NotificationsService } from './notifications.service';
import { Notification } from './schemas/notification.schema';
import {
  RegisterPushTokenDto,
  UnregisterPushTokenDto,
} from './dto/push-token.dto';
import {
  AdminNotificationRecipientsQueryDto,
  AdminSendNotificationDto,
} from './dto/admin-send-notification.dto';
import {
  DerivedNotificationReadStateDto,
  MarkAllNotificationsReadDto,
} from './dto/notification-read-state.dto';

@Controller('notifications')
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  // Notification reads are polled by the header and dashboard; keep writes
  // protected while avoiding a global budget hit for harmless GET polling.
  @SkipThrottle()
  async getNotifications(
    @CurrentUser() user: AuthUser,
  ): Promise<Notification[]> {
    return this.notificationsService.findAll(user.sub);
  }

  @Get('admin/recipients')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async findAdminRecipients(
    @Query() query: AdminNotificationRecipientsQueryDto,
  ) {
    return this.notificationsService.findAdminRecipients(
      query.keyword,
      query.limit,
    );
  }

  @Post('admin/send')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async sendAdminNotification(
    @Body() dto: AdminSendNotificationDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.notificationsService.sendAdminNotification(user.sub, dto);
  }

  @Get('admin/campaigns')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async getAdminCampaigns() {
    return this.notificationsService.findAdminCampaigns();
  }

  @Patch('admin/campaigns/:id')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async updateAdminCampaign(
    @Param('id') id: string,
    @Body() dto: AdminSendNotificationDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.notificationsService.updateAdminCampaign(id, user.sub, dto);
  }

  @Delete('admin/campaigns/:id')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async deleteAdminCampaign(@Param('id') id: string) {
    return this.notificationsService.deleteAdminCampaign(id);
  }

  @Post('devices')
  async registerDevice(
    @Body() dto: RegisterPushTokenDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.notificationsService.registerPushToken(
      user.sub,
      dto.token,
      dto.platform,
    );
    return { registered: true };
  }

  @Delete('devices')
  async unregisterDevice(
    @Body() dto: UnregisterPushTokenDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.notificationsService.unregisterPushToken(user.sub, dto.token);
    return { registered: false };
  }

  @Patch(':id/read')
  async markAsRead(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
  ): Promise<Notification | null> {
    return this.notificationsService.markAsRead(id, user.sub);
  }

  @Get('read-state')
  async getDerivedReadState(@CurrentUser() user: AuthUser) {
    return this.notificationsService.getDerivedReadState(user.sub);
  }

  @Post('read-state')
  async markDerivedAsRead(
    @Body() dto: DerivedNotificationReadStateDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.notificationsService.markDerivedAsRead(user.sub, dto.ids);
  }

  @Post('read-all')
  async markAllAsRead(
    @CurrentUser() user: AuthUser,
    @Body() dto?: MarkAllNotificationsReadDto,
  ): Promise<{ modifiedCount: number }> {
    return this.notificationsService.markAllAsRead(
      user.sub,
      dto?.derivedIds ?? [],
    );
  }
}
