import { Body, Controller, Get, Ip, Post, UseGuards } from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import { RateLimitService } from '../../auth/services/rate-limit.service';
import { AiService } from '../services/ai.service';
import type { ChatResponse } from '../services/ai.service';
import {
  ComboSuggestionRequestDto,
  ComboSuggestionResponseDto,
} from '../dto/combo-suggestion.dto';

export class ChatRequestDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(1, { message: 'Message cannot be empty' })
  @MaxLength(500, { message: 'Message cannot exceed 500 characters' })
  message: string;

  @IsString()
  @IsOptional()
  @MaxLength(64)
  session_id?: string;

  @IsString()
  @IsOptional()
  @MaxLength(64)
  product_id?: string;
}

export class ChatFeedbackDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  turn_id: string;

  @IsString()
  @IsIn(['up', 'down'])
  rating: 'up' | 'down';

  @IsString()
  @IsOptional()
  @IsIn(['wrong_info', 'tone', 'other'])
  reason?: 'wrong_info' | 'tone' | 'other';

  @IsString()
  @IsOptional()
  source?: string;

  @IsString()
  @IsOptional()
  category?: string;

  @IsBoolean()
  @IsOptional()
  consent_send_content?: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(500)
  question?: string;

  @IsString()
  @IsOptional()
  @MaxLength(1500)
  answer?: string;
}

export class ChatWithImageRequestDto {
  @IsString()
  @IsOptional()
  message?: string;

  @IsString()
  @IsNotEmpty()
  image_base64: string;

  @IsString()
  @IsNotEmpty()
  mime_type: string;
}

@Controller('ai')
@UseGuards(JwtAuthGuard)
export class AiController {
  constructor(
    private readonly aiService: AiService,
    private readonly rateLimitService: RateLimitService,
  ) {}

  private async assertTrackedRateLimit(
    scope: 'user' | 'ip' | 'session',
    identifier: string,
    key: string,
    maxAttempts: number,
    windowSeconds: number,
  ): Promise<void> {
    try {
      await this.rateLimitService.assertRateLimit(key, maxAttempts, windowSeconds);
    } catch (err) {
      this.aiService.recordRateLimitHit(scope, identifier);
      throw err;
    }
  }

  @Post('chat')
  async chat(
    @CurrentUser() user: AuthUser,
    @Ip() ipAddress: string,
    @Body() dto: ChatRequestDto,
  ): Promise<ChatResponse> {
    const ipId = this.rateLimitService.ipKey(ipAddress);
    await this.assertTrackedRateLimit('user', user.sub, `ai_chat_${user.sub}`, 20, 60);
    await this.assertTrackedRateLimit('ip', ipId, `ai_chat_ip_${ipId}`, 30, 60);
    if (dto.session_id) {
      await this.assertTrackedRateLimit(
        'session',
        dto.session_id,
        `ai_chat_sess_${dto.session_id}`,
        20,
        60,
      );
    }
    return this.aiService.chat(dto.message, {
      sessionId: dto.session_id,
      productId: dto.product_id,
    });
  }

  @Get('metrics')
  @UseGuards(RolesGuard)
  @Roles('ADMIN')
  async getMetrics(): Promise<Record<string, any>> {
    return this.aiService.getChatbotMetrics();
  }

  @Post('chat/feedback')
  async chatFeedback(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChatFeedbackDto,
  ): Promise<{ ok: boolean; stored_content?: boolean }> {
    await this.rateLimitService.assertRateLimit(
      `ai_chat_fb_${user.sub}`,
      30,
      60,
    );
    return this.aiService.submitChatFeedback(dto);
  }

  @Post('chat/with-image')
  async chatWithImage(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChatWithImageRequestDto,
  ): Promise<ChatResponse> {
    await this.rateLimitService.assertRateLimit(
      `ai_chat_img_${user.sub}`,
      10,
      60,
    );
    return this.aiService.chatWithImage(
      dto.message || '',
      dto.image_base64,
      dto.mime_type,
    );
  }

  @Post('inspection/analyze-damage')
  async analyzeDamage(
    @CurrentUser() user: AuthUser,
    @Body() body: any,
  ): Promise<any> {
    await this.rateLimitService.assertRateLimit(
      `ai_inspect_${user.sub}`,
      10,
      60,
    );
    return this.aiService.analyzeDamage(body);
  }

  @Post('visual-search/context-recommend')
  async contextRecommend(
    @CurrentUser() user: AuthUser,
    @Body() body: any,
  ): Promise<any> {
    await this.rateLimitService.assertRateLimit(
      `ai_visual_${user.sub}`,
      20,
      60,
    );
    return this.aiService.contextRecommend(body);
  }

  // POST visual-search/match lives in VisualSearchController: it is open to guests,
  // which this controller's class-level JwtAuthGuard cannot allow.

  @Post('culling/analyze-photos')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'PROVIDER')
  async cullingAnalyze(
    @CurrentUser() user: AuthUser,
    @Body() body: any,
  ): Promise<any> {
    await this.rateLimitService.assertRateLimit(
      `ai_culling_${user.sub}`,
      10,
      60,
    );
    return this.aiService.cullingAnalyze(body);
  }

  @Post('anti-fraud/inspect-portfolio')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'PROVIDER')
  async antiFraudInspect(
    @CurrentUser() user: AuthUser,
    @Body() body: { provider_id: string; photos: any[] },
  ): Promise<any> {
    await this.rateLimitService.assertRateLimit(
      `ai_antifraud_${user.sub}`,
      10,
      60,
    );
    return this.aiService.antiFraudInspect(body.provider_id, body.photos || []);
  }

  @Post('combos/suggest')
  @UseGuards(RolesGuard)
  @Roles('ADMIN', 'PROVIDER')
  async suggestCombo(
    @CurrentUser() user: AuthUser,
    @Body() dto: ComboSuggestionRequestDto,
  ): Promise<ComboSuggestionResponseDto> {
    await this.rateLimitService.assertRateLimit(`ai_combo_${user.sub}`, 20, 60);
    return this.aiService.suggestCombo(dto);
  }
}
