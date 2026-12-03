import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { SettlementsService } from './settlements.service';

@Injectable()
export class SettlementsSchedulerService {
  private readonly logger = new Logger(SettlementsSchedulerService.name);

  constructor(private readonly settlementsService: SettlementsService) {}

  /**
   * Tự động giải ngân (Auto-Payout) hàng tuần vào 09:00 sáng Thứ 2 (giờ Việt Nam)
   * cho tất cả các phiếu đang ở trạng thái READY_TO_SETTLE của các Provider đã liên kết STK.
   */
  @Cron('0 0 9 * * 1', { timeZone: 'Asia/Ho_Chi_Minh' })
  async handleWeeklyAutoPayout(): Promise<void> {
    this.logger.log('Bắt đầu chạy tác vụ Weekly Auto-Payout định kỳ (Thứ 2 09:00)...');
    try {
      const result = await this.settlementsService.runWeeklyAutoPayout(null);
      this.logger.log(
        `Hoàn tất Weekly Auto-Payout: ${result.succeededCount}/${result.totalEligible} phiếu thành công, ${result.skippedOrFailedCount} phiếu bỏ qua/lỗi.`,
      );
    } catch (error) {
      this.logger.error('Lỗi khi chạy Weekly Auto-Payout:', error);
    }
  }
}
