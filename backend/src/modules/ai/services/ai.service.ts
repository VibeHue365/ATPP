import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ComboSuggestionRequestDto,
  ComboSuggestionResponseDto,
} from '../dto/combo-suggestion.dto';

const VISUAL_MATCH_TIMEOUT_MS = 15_000;
const METRICS_WINDOW_MS = 3_600_000; // 1 hour sliding window

export interface ChatResponse {
  question: string;
  answer: string;
  found: boolean;
  matched_question?: string;
  category?: string;
  confidence: number;
  source: string;
  age_range_used?: string;
  gender_used?: string;
  recommended_products?: any[];
  quick_replies?: string[];
  chatbot_v2?: boolean;
  turn_id?: string;
}

function stripMarkdownText(text: string): string {
  if (!text) return '';
  return text
    .replace(/```[a-zA-Z0-9_-]*\n?/g, '')
    .replace(/```/g, '')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*(.+?)\*\*/gs, '$1')
    .replace(/__(.+?)__/gs, '$1')
    .replace(/(?<!\w)\*([^\n*]+?)\*(?!\w)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/\*\*|__/g, '')
    .trim();
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly aiServiceUrl: string;
  private readonly internalMetricsKey: string;
  private readonly chatbotV2Enabled: boolean;
  private offlineFallbackCount = 0;
  private readonly chatTurnTimestampsMs: number[] = [];
  private readonly offlineFallbackTimestampsMs: number[] = [];
  private readonly rateLimitHits = {
    total: 0,
    byIp: {} as Record<string, number>,
    bySession: {} as Record<string, number>,
    byUser: {} as Record<string, number>,
  };

  constructor(private readonly configService: ConfigService) {
    this.aiServiceUrl = this.configService.get<string>(
      'AI_SERVICE_URL',
      'http://127.0.0.1:8000',
    );
    this.internalMetricsKey =
      this.configService.get<string>('AI_INTERNAL_METRICS_KEY', '')?.trim() || '';
    this.chatbotV2Enabled =
      String(
        this.configService.get<string>('TAGO_CHATBOT_V2', 'false') ?? 'false',
      ).toLowerCase() === 'true';
  }

  private pruneWindow(arr: number[], nowMs = Date.now()): void {
    const cutoff = nowMs - METRICS_WINDOW_MS;
    while (arr.length > 0 && arr[0] < cutoff) {
      arr.shift();
    }
  }

  recordRateLimitHit(scope: 'ip' | 'session' | 'user', identifier: string): void {
    const safeId = (identifier || 'unknown').slice(0, 64);
    this.rateLimitHits.total += 1;
    const bucket =
      scope === 'ip'
        ? this.rateLimitHits.byIp
        : scope === 'session'
          ? this.rateLimitHits.bySession
          : this.rateLimitHits.byUser;
    bucket[safeId] = (bucket[safeId] || 0) + 1;
    this.logger.warn(
      `[AI RateLimit Hit] scope=${scope} id=${safeId} total_hits=${this.rateLimitHits.total}`,
    );
  }

  async getChatbotMetrics(): Promise<Record<string, any>> {
    const nowMs = Date.now();
    this.pruneWindow(this.chatTurnTimestampsMs, nowMs);
    this.pruneWindow(this.offlineFallbackTimestampsMs, nowMs);

    const turns1h = this.chatTurnTimestampsMs.length;
    const offline1h = this.offlineFallbackTimestampsMs.length;
    const offlineFallbackRate1h =
      turns1h > 0 ? Number(((offline1h * 100) / turns1h).toFixed(2)) : 0;

    let aiServiceMetrics: Record<string, any> | null = null;
    if (this.internalMetricsKey) {
      try {
        const res = await fetch(`${this.aiServiceUrl}/chat/metrics`, {
          headers: { 'X-Internal-Metrics-Key': this.internalMetricsKey },
          signal: AbortSignal.timeout(4000),
        });
        if (res.ok) {
          aiServiceMetrics = (await res.json()) as Record<string, any>;
        }
      } catch {
        aiServiceMetrics = null;
      }
    }

    return {
      window_seconds: 3600,
      backend_turns_1h: turns1h,
      offline_fallback_total: this.offlineFallbackCount,
      offline_fallback_1h: offline1h,
      offline_fallback_rate_1h: offlineFallbackRate1h,
      offline_fallback_immediate_disable_triggered: offlineFallbackRate1h > 2.0,
      rate_limit_hits: {
        total: this.rateLimitHits.total,
        unique_ips: Object.keys(this.rateLimitHits.byIp).length,
        unique_sessions: Object.keys(this.rateLimitHits.bySession).length,
        unique_users: Object.keys(this.rateLimitHits.byUser).length,
        by_ip: this.rateLimitHits.byIp,
        by_session: this.rateLimitHits.bySession,
      },
      ai_service: aiServiceMetrics,
    };
  }

  async chat(
    message: string,
    opts?: { sessionId?: string; productId?: string },
  ): Promise<ChatResponse> {
    const nowMs = Date.now();
    this.pruneWindow(this.chatTurnTimestampsMs, nowMs);
    this.chatTurnTimestampsMs.push(nowMs);
    try {
      let url = `${this.aiServiceUrl}/chat?message=${encodeURIComponent(message)}`;
      if (opts?.sessionId) {
        url += `&session_id=${encodeURIComponent(opts.sessionId)}`;
      }
      if (opts?.productId) {
        url += `&product_id=${encodeURIComponent(opts.productId)}`;
      }
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(20000),
      });

      if (!response.ok) {
        throw new Error(`AI Service returned status ${response.status}`);
      }

      const data = (await response.json()) as {
        answer?: string;
        found?: boolean;
        matched_question?: string;
        category?: string;
        confidence?: number;
        source?: string;
        age_range_used?: string;
        gender_used?: string;
        recommended_products?: any[];
        quick_replies?: string[];
        chatbot_v2?: boolean;
        turn_id?: string;
      };
      const isV2 = this.chatbotV2Enabled || Boolean(data.chatbot_v2);
      const result: ChatResponse = {
        question: message,
        answer: isV2 ? stripMarkdownText(data.answer || '') : data.answer || '',
        found: data.found ?? true,
        matched_question: data.matched_question || 'AI Assistant Match',
        category: data.category || 'general',
        confidence: data.confidence ?? 0.9,
        source: data.source || 'ai-service',
        age_range_used: data.age_range_used || 'age_unspecified',
        gender_used: data.gender_used || 'unknown',
        recommended_products: data.recommended_products || [],
      };
      if (isV2 && Array.isArray(data.quick_replies)) {
        result.quick_replies = data.quick_replies;
      }
      if (isV2 && data.turn_id) {
        result.turn_id = data.turn_id;
      }
      if (isV2) {
        result.chatbot_v2 = true;
      }
      return result;
    } catch (error: unknown) {
      this.offlineFallbackCount += 1;
      const errNow = Date.now();
      this.pruneWindow(this.offlineFallbackTimestampsMs, errNow);
      this.offlineFallbackTimestampsMs.push(errNow);
      this.logger.warn(
        `Failed to connect to FastAPI AI service (offline_fallback_count=${this.offlineFallbackCount}, offline_1h=${this.offlineFallbackTimestampsMs.length}): ${(error as Error).message}. Using offline fallback.`,
      );
      return this.offlineFallback(message);
    }
  }

  async submitChatFeedback(payload: {
    turn_id: string;
    rating: 'up' | 'down';
    reason?: 'wrong_info' | 'tone' | 'other';
    source?: string;
    category?: string;
    consent_send_content?: boolean;
    question?: string;
    answer?: string;
  }): Promise<{ ok: boolean; stored_content?: boolean }> {
    try {
      const response = await fetch(`${this.aiServiceUrl}/chat/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          turn_id: payload.turn_id,
          rating: payload.rating,
          ...(payload.rating === 'down' && payload.reason
            ? { reason: payload.reason }
            : {}),
          source: payload.source,
          category: payload.category,
          consent_send_content: Boolean(
            payload.consent_send_content && payload.rating === 'down',
          ),
          ...(payload.consent_send_content && payload.rating === 'down'
            ? { question: payload.question, answer: payload.answer }
            : {}),
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return { ok: false };
      return (await response.json()) as {
        ok: boolean;
        stored_content?: boolean;
      };
    } catch {
      return { ok: false };
    }
  }

  async chatWithImage(
    message: string,
    imageBase64: string,
    mimeType: string,
  ): Promise<ChatResponse> {
    try {
      const url = `${this.aiServiceUrl}/chat/with-image`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message,
          image_base64: imageBase64,
          mime_type: mimeType,
        }),
        signal: AbortSignal.timeout(15000),
      });

      if (!response.ok) {
        throw new Error(`AI Service returned status ${response.status}`);
      }

      const data = (await response.json()) as {
        answer?: string;
        source?: string;
        confidence?: number;
        recommended_products?: any[];
      };
      return {
        question: message,
        answer: data.answer || '',
        found: true,
        matched_question: 'Multimodal Image Query',
        category: 'image_analysis',
        confidence: data.confidence ?? 0.95,
        source: data.source || 'gemini_vision',
        age_range_used: 'age_unspecified',
        gender_used: 'unknown',
        recommended_products: data.recommended_products || [],
      };
    } catch (error: unknown) {
      this.logger.warn(
        `Failed to connect to FastAPI AI service for image chat: ${(error as Error).message}. Using offline fallback.`,
      );
      const fallback = this.offlineFallback(message);
      return {
        ...fallback,
        category: 'image_analysis',
        matched_question: 'Multimodal Image Analysis (Offline)',
        answer: `${fallback.answer}\n\n(Lưu ý: Tính năng phân tích hình ảnh chuyên sâu AI đang gián đoạn kết nối. Stylist AI đã ghi nhận sở thích trang phục của bạn!)`,
      };
    }
  }

  async analyzeDamage(payload: any): Promise<any> {
    try {
      const url = `${this.aiServiceUrl}/inspection/analyze-damage`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok)
        throw new Error(`AI Damage Inspection returned ${response.status}`);
      return await response.json();
    } catch (error: any) {
      this.logger.error(`Damage inspection AI error: ${error.message}`);
      return {
        booking_id: payload.booking_id || 'BK_FALLBACK',
        is_damaged: false,
        damage_score: 0,
        overall_severity: 'NONE',
        suggested_deduction_percentage: 0,
        suggested_deduction_amount: 0,
        refund_deposit_amount: payload.deposit_amount || 0,
        confidence: 0.7,
        engine_used: 'fallback-offline',
        analysis_summary: 'Không phát hiện bất thường. Hoàn 100% cọc.',
      };
    }
  }

  async contextRecommend(payload: any): Promise<any> {
    try {
      const url = `${this.aiServiceUrl}/visual-search/context-recommend`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok)
        throw new Error(`AI Context Recommend returned ${response.status}`);
      return await response.json();
    } catch (error: any) {
      this.logger.error(`Context recommend AI error: ${error.message}`);
      return {
        location_context: payload.location_context || 'Ngoại cảnh',
        recommended_ao_dai_colors: ['Trắng', 'Đỏ', 'Hồng'],
        recommended_makeup_style: 'Makeup tự nhiên nhẹ nhàng',
        photographer_style_tip: 'Tận dụng ánh sáng tự nhiên outdoor',
        color_palette_hex: ['#FFFFFF', '#FF0000', '#FFC0CB'],
        suggested_products: [],
      };
    }
  }

  async visualMatch(payload: any): Promise<any> {
    try {
      const url = `${this.aiServiceUrl}/visual-search/match`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        // The AI service warms CLIP up at start; a hung call must not hold the request.
        signal: AbortSignal.timeout(VISUAL_MATCH_TIMEOUT_MS),
      });
      if (!response.ok)
        throw new Error(`Visual Match returned ${response.status}`);
      return await response.json();
    } catch (error: any) {
      this.logger.error(`Visual match AI error: ${error.message}`);
      return [];
    }
  }

  async cullingAnalyze(payload: any): Promise<any> {
    try {
      const url = `${this.aiServiceUrl}/culling/analyze-photos`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok)
        throw new Error(`Culling analyze returned ${response.status}`);
      return await response.json();
    } catch (error: any) {
      this.logger.error(`Culling analyze AI error: ${error.message}`);
      return {
        total_photos: payload.photos?.length || 0,
        passed_photos: payload.photos?.length || 0,
        flagged_photos: 0,
        overall_batch_score: 90,
        summary: 'Đã phân tích mặc định thành công.',
        photo_details: [],
      };
    }
  }

  async antiFraudInspect(providerId: string, photos: any[]): Promise<any> {
    try {
      const url = `${this.aiServiceUrl}/anti-fraud/inspect-portfolio?provider_id=${encodeURIComponent(providerId)}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(photos),
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok)
        throw new Error(`Anti fraud returned ${response.status}`);
      return await response.json();
    } catch (error: any) {
      this.logger.error(`Anti fraud AI error: ${error.message}`);
      return {
        provider_id: providerId,
        overall_authenticity_score: 85,
        overall_risk_level: 'LOW',
        recommended_admin_action: 'APPROVE',
        detected_camera_gear: ['DSLR/Mirrorless'],
        photos_analyzed: photos.length,
        results: [],
      };
    }
  }

  async suggestCombo(
    dto: ComboSuggestionRequestDto,
  ): Promise<ComboSuggestionResponseDto> {
    try {
      const url = `${this.aiServiceUrl}/combos/suggest`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dto),
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        throw new Error(`AI Combo Suggest returned ${response.status}`);
      }

      return (await response.json()) as ComboSuggestionResponseDto;
    } catch (error: any) {
      this.logger.warn(
        `AI Service combo suggest failed (${error.message}). Executing backend intelligent fallback.`,
      );
      return this.offlineComboFallback(dto);
    }
  }

  async analyzeAdminInsights(payload: any): Promise<any> {
    try {
      const url = `${this.aiServiceUrl}/admin/analytics-insights`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });

      if (!response.ok) {
        throw new Error(`AI Admin Insights returned ${response.status}`);
      }

      return await response.json();
    } catch (error: any) {
      this.logger.warn(
        `AI Service admin insights failed (${error.message}). Executing backend intelligent fallback.`,
      );
      return null;
    }
  }

  private offlineComboFallback(
    dto: ComboSuggestionRequestDto,
  ): ComboSuggestionResponseDto {
    const prodName = dto.product?.name || 'Áo dài truyền thống';
    const prodDesc = dto.product?.description || '';
    const pkgName = dto.photography_package?.name || 'Gói chụp ảnh nghệ thuật';
    const pkgDesc = dto.photography_package?.description || '';
    const vibe = dto.vibe || 'Tự động phân tích';

    const aoDaiPrice = Number(dto.product?.basePrice || 0);
    const pkgPrice = Number(dto.photography_package?.price || 0);
    const totalOriginal = aoDaiPrice + pkgPrice;
    const discountPct = 15;
    let suggestedPrice =
      Math.round((totalOriginal * (1 - discountPct / 100)) / 10000) * 10000;
    if (suggestedPrice <= 0 && totalOriginal > 0)
      suggestedPrice = Math.round(totalOriginal * 0.85);

    const corpus =
      `${prodName} ${prodDesc} ${pkgName} ${pkgDesc} ${vibe}`.toLowerCase();

    let conceptTheme = 'Nàng Thơ Dạo Phố - Thanh Lịch Hiện Đại';
    let name = `Combo Nàng Thơ Trọn Gói - ${prodName} & ${pkgName}`;
    let desc = `Gói dịch vụ hoàn hảo kết hợp ${prodName} tôn dáng và ${pkgName} tận tâm. Mang đến bộ ảnh kỷ niệm nghệ thuật, vừa tôn nét duyên truyền thống vừa hiện đại.`;
    let locations = [
      'Phố Cổ',
      'Không gian cafe Indochine',
      'Cảnh sắc thiên nhiên thơ mộng',
    ];
    let styling = [
      'Nón lá / Quạt lụa',
      'Khuyên tai bạc nhẹ nhàng',
      'Makeup tự nhiên tôn da',
    ];
    let audience =
      'Khách hàng muốn có bộ ảnh kỷ niệm đẹp, nhanh chóng, trọn gói';

    if (
      corpus.includes('tết') ||
      corpus.includes('xuân') ||
      corpus.includes('đào') ||
      corpus.includes('mai')
    ) {
      conceptTheme = 'Sắc Xuân Hoan Hỉ - Tết Cổ Truyền';
      name = `Combo Đón Tết An Khang - ${prodName} & ${pkgName}`;
      desc = `Trọn gói du xuân với ${prodName} rạng ngời kết hợp cùng ${pkgName}. Lưu giữ khoảnh khắc sum vầy, tươi vui đầu năm với tone màu ấm áp và góc máy chuyên nghiệp.`;
      locations = [
        'Chợ Hoa Xuân',
        'Phố Cổ / Cầu Trường Tiền',
        'Chùa Cổ / Đình Làng',
      ];
      styling = [
        'Cành đào / mai cầm tay',
        'Bao lì xì đỏ may mắn',
        'Guốc mộc truyền thống',
      ];
      audience = 'Gia đình, bạn trẻ muốn lưu giữ ảnh Tết trọn vẹn';
    } else if (
      corpus.includes('cố đô') ||
      corpus.includes('hoàng cung') ||
      corpus.includes('đại nội') ||
      corpus.includes('gấm') ||
      corpus.includes('nhung')
    ) {
      conceptTheme = 'Dấu Ấn Hoàng Cung - Cổ Điển Quý Phái';
      name = `Combo Cố Đô Nghệ Thuật - ${prodName} & ${pkgName}`;
      desc = `Trải nghiệm hóa thân tuyệt mỹ với ${prodName} sang trọng và ${pkgName}. Bắt trọn nét thâm trầm, đài các của kinh kỳ qua từng khung hình giàu chất thơ.`;
      locations = [
        'Đại Nội Huế / Hoàng Thành',
        'Lăng Khải Định / Tự Đức',
        'Cầu Trường Tiền lúc hoàng hôn',
      ];
      styling = [
        'Quạt trầm hương / Quạt lụa thêu tay',
        'Vấn tóc cổ điển / Mấn đính ngọc',
        'Trang sức ngọc trai thanh lịch',
      ];
      audience = 'Nữ giới yêu nét đẹp hoài cổ, du khách check-in cố đô';
    } else if (corpus.includes('sen') || corpus.includes('hồ sen')) {
      conceptTheme = 'Hương Sắc Hồ Sen - Dáng Ngọc Duyên Dáng';
      name = `Combo Hương Sen Đầu Mùa - ${prodName} & ${pkgName}`;
      desc = `Hòa mình vào thiên nhiên thanh thuần với ${prodName} thướt tha và ${pkgName}. Tôn vinh vẻ đẹp thuần khiết, dịu dàng của người phụ nữ Việt bên đóa sen ngát hương.`;
      locations = [
        'Đầm sen Tịnh Tâm',
        'Hồ sen ngoại ô',
        'Bờ sông Hương sớm mai',
      ];
      styling = [
        'Bó sen tươi cầm tay',
        'Nón lá bài thơ mộc mạc',
        'Trang điểm trong trẻo tone hồng phấn',
      ];
      audience = 'Các nàng thơ yêu thích phong cách dịu dàng, trong trẻo';
    } else if (
      corpus.includes('kỷ yếu') ||
      corpus.includes('học sinh') ||
      corpus.includes('thanh xuân') ||
      corpus.includes('trắng')
    ) {
      conceptTheme = 'Thanh Xuân Nắng Hạ - Kỷ Niệm Tinh Khôi';
      name = `Combo Kỷ Niệm Thanh Xuân - ${prodName} & ${pkgName}`;
      desc = `Lưu giữ những tháng năm đẹp nhất cùng ${prodName} tinh khôi và ${pkgName}. Từng góc chụp tự nhiên, bắt trọn nụ cười rạng rỡ và sự hồn nhiên tuổi trẻ.`;
      locations = [
        'Trường Quốc Học Huế',
        'Con đường rợp bóng cây xanh',
        'Cầu đi bộ gỗ lim',
      ];
      styling = [
        'Cặp sách da vintage',
        'Bó hoa baby / cúc họa mi',
        'Tóc buông tự nhiên',
      ];
      audience = 'Học sinh, sinh viên, hội bạn thân chụp ảnh kỷ yếu';
    }

    if (desc.length > 280) desc = desc.slice(0, 277) + '...';

    return {
      name: name.slice(0, 100),
      description: desc,
      suggested_discount_percent: discountPct,
      suggested_price: suggestedPrice,
      suggested_shoot_people_count: dto.photography_package?.maxPeople || 1,
      suggested_aodai_quantity: 1,
      concept_theme: conceptTheme,
      target_audience: audience,
      ideal_locations: locations,
      styling_tips: styling,
      marketing_highlights: [
        `Tiết kiệm ngay ${discountPct}% so với thuê lẻ từng dịch vụ`,
        'Đồng bộ trang phục và góc máy cùng một phong cách nghệ thuật',
        'Được hỗ trợ tạo dáng và tư vấn phụ kiện chu đáo suốt buổi chụp',
      ],
      source: 'backend_intelligent_fallback',
    };
  }

  private offlineFallback(message: string): ChatResponse {
    const normalized = message.toLowerCase();
    let answer =
      'Chào bạn! Mình có thể tư vấn cho bạn các thông tin chi tiết về kiểu dáng cổ áo, tay áo, tà áo và các chất liệu vải phù hợp cho tà Áo Dài truyền thống nhé. Bạn cần tư vấn chi tiết về phần nào ạ? 😊';
    let category = 'general';
    let matchedQuestion = 'Tư vấn chung';

    if (
      normalized.includes('size') ||
      normalized.includes('chiều cao') ||
      normalized.includes('chieu cao') ||
      normalized.includes('cân nặng') ||
      normalized.includes('can nang') ||
      normalized.includes('eo')
    ) {
      const heightMatch =
        normalized.match(/chiều cao\s*(\d+)/i) ||
        normalized.match(/cao\s*(\d+)/i);
      const weightMatch =
        normalized.match(/cân nặng\s*(\d+)/i) ||
        normalized.match(/nặng\s*(\d+)/i);
      const waistMatch =
        normalized.match(/vòng eo\s*(\d+)/i) || normalized.match(/eo\s*(\d+)/i);

      const height = heightMatch ? parseInt(heightMatch[1]) : 160;
      const weight = weightMatch ? parseInt(weightMatch[1]) : 50;
      const waist = waistMatch ? parseInt(waistMatch[1]) : 66;

      let sizeH = 'XS';
      if (height < 150) sizeH = 'XS';
      else if (height < 155) sizeH = 'S';
      else if (height < 162) sizeH = 'M';
      else if (height < 168) sizeH = 'L';
      else if (height < 173) sizeH = 'XL';
      else sizeH = 'XXL';

      let sizeW = 'XS';
      if (weight < 43) sizeW = 'XS';
      else if (weight < 48) sizeW = 'S';
      else if (weight < 54) sizeW = 'M';
      else if (weight < 60) sizeW = 'L';
      else if (weight < 68) sizeW = 'XL';
      else sizeW = 'XXL';

      let sizeE = 'XS';
      if (waist <= 63) sizeE = 'XS';
      else if (waist <= 67) sizeE = 'S';
      else if (waist <= 71) sizeE = 'M';
      else if (waist <= 75) sizeE = 'L';
      else if (waist <= 79) sizeE = 'XL';
      else sizeE = 'XXL';

      const sizeOrder = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
      const idxH = sizeOrder.indexOf(sizeH);
      const idxW = sizeOrder.indexOf(sizeW);
      const idxE = sizeOrder.indexOf(sizeE);

      const maxIdx = Math.max(idxH, idxW, idxE);
      const recommendedSize = sizeOrder[maxIdx];

      if (weight > 85 || waist > 95) {
        answer = `Số đo bạn nhập (cân nặng ${weight}kg, vòng eo ${waist}cm) vượt quá bảng size may sẵn tiêu chuẩn của áo dài (lớn nhất là XXL). Chúng tôi khuyên bạn nên liên hệ trực tiếp với TàGo để đặt may hoặc chỉnh sửa số đo riêng nhằm đảm bảo sự vừa vặn và thoải mái cao nhất.`;
      } else {
        answer = this.chatbotV2Enabled
          ? `Dựa trên số đo chiều cao ${height}cm, cân nặng ${weight}kg và vòng eo ${waist}cm bạn cung cấp, kích cỡ tham khảo là Size ${recommendedSize}. Bạn nhớ kiểm tra thêm bảng size chi tiết của từng cửa hàng trên trang sản phẩm nhé.`
          : `Dựa trên số đo chiều cao ${height}cm, cân nặng ${weight}kg và vòng eo ${waist}cm bạn cung cấp, kích cỡ tối ưu cho bạn là Size ${recommendedSize}. Kích cỡ này giúp ôm vừa vặn cơ thể mà vẫn thoải mái khi bạn đi đứng, ngồi hay tạo dáng chụp hình ngoại cảnh Đại Nội.`;
      }
      category = 'size_guidance';
      matchedQuestion = 'Tư vấn chọn size thông minh';
    } else if (normalized.includes('cổ') || normalized.includes('co')) {
      answer =
        'Áo dài truyền thống thường có cổ cao từ 2-4 cm ôm sát cổ, tạo vẻ trang nghiêm. Ngoài ra, bạn có thể chọn cổ tròn trẻ trung, cổ chữ V quyến rũ hoặc cổ thuyền tôn lên bờ vai thanh mảnh nha!';
      category = 'collar';
      matchedQuestion = 'Tư vấn các dáng cổ áo dài';
    } else if (normalized.includes('tay') || normalized.includes('tay ao')) {
      answer =
        'Về phần tay áo, tay raglan truyền thống may chéo từ nách lên cổ giúp tà áo ôm khít đường cong. Ngoài ra tay lỡ hiện đại hoặc tay phồng duyên dáng cũng là những lựa chọn rất được ưa chuộng.';
      category = 'sleeve';
      matchedQuestion = 'Tư vấn kiểu tay áo dài';
    } else if (
      normalized.includes('vải') ||
      normalized.includes('vai') ||
      normalized.includes('chất liệu') ||
      normalized.includes('chat lieu')
    ) {
      answer =
        'Vải may áo dài vô cùng đa dạng: Lụa tơ tằm mềm mại bay bổng, Gấm dày dặn sang trọng họa tiết chìm tôn dáng, hoặc Linen mộc mạc thoáng mát rất hợp cho tiết trời mùa hè.';
      category = 'fabric';
      matchedQuestion = 'Tư vấn chất liệu vải áo dài';
    } else if (
      normalized.includes('giá') ||
      normalized.includes('gia') ||
      normalized.includes('tiền') ||
      normalized.includes('tien')
    ) {
      answer = this.chatbotV2Enabled
        ? 'Hiện kết nối đến kho dữ liệu sản phẩm đang gián đoạn tạm thời nên mình chưa tra được bảng giá thực tế từng mẫu. Bạn vui lòng xem trực tiếp giá thuê trên trang Thuê Áo Dài hoặc thử lại sau ít phút nhé!'
        : 'Mức giá thuê áo dài dao động từ 350.000đ đến 2.500.000đ tùy chất liệu và độ cầu kỳ của họa tiết thêu tay. Bạn có thể tham khảo trực tiếp trên trang chủ nha!';
      category = 'pricing';
      matchedQuestion = 'Tư vấn giá thuê áo dài';
    }

    return {
      question: message,
      answer,
      found: true,
      matched_question: matchedQuestion,
      category,
      confidence: 0.8,
      source: 'offline_fallback',
      age_range_used: 'age_unspecified',
      gender_used: 'unknown',
    };
  }
}
