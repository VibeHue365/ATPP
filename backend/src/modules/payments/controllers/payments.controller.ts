import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  Post,
  Res,
  UseGuards,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import type { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import * as crypto from 'crypto';
import { getPrimaryFrontendUrl } from '../../../common/config/frontend-url.util';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Permissions } from '../../../common/decorators/permissions.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import type { AuthUser } from '../../../common/decorators/current-user.decorator';
import { PaymentsService } from '../services/payments.service';
import { PaymentsRepository } from '../repositories/payments.repository';
import { WebhookEventRepository } from '../repositories/webhook-event.repository';
import { CreatePaymentLinkDto } from '../dto/create-payment-link.dto';
import { ResolveDisputeDto } from '../dto/resolve-dispute.dto';
import { WebhookBodyDto } from '../dto/webhook-body.dto';
import { WebhookData } from '../interfaces/webhook.interfaces';
import { PaymentStatus } from '../schemas/payment.schema';

@Controller('payments')
export class PaymentsController {
  private readonly logger = new Logger(PaymentsController.name);

  constructor(
    private readonly paymentsService: PaymentsService,
    private readonly configService: ConfigService,
    private readonly paymentsRepository: PaymentsRepository,
    private readonly webhookEventRepository: WebhookEventRepository,
  ) {}

  private ensureSimulatorEnabled() {
    const rawEnv =
      this.configService.get<string>('NODE_ENV') ?? process.env.NODE_ENV;
    const nodeEnv = (rawEnv || 'development').toLowerCase();
    const isSimExplicitlyEnabled =
      this.configService.get<string>('ENABLE_PAYMENT_SIMULATOR') === 'true';
    if (nodeEnv === 'production' && !isSimExplicitlyEnabled) {
      throw new NotFoundException(
        'Cổng thanh toán giả lập không khả dụng trên môi trường này.',
      );
    }
    if (
      nodeEnv !== 'development' &&
      nodeEnv !== 'test' &&
      !isSimExplicitlyEnabled
    ) {
      throw new NotFoundException(
        'Cổng thanh toán giả lập không khả dụng trên môi trường này.',
      );
    }
  }

  private getSimulatorSecret(): string {
    return (
      this.configService.get<string>('PAYMENT_SIMULATOR_SECRET') ||
      this.configService.get<string>('JWT_SECRET') ||
      'vibehue-sim-local-secret'
    );
  }

  private signSimulatorToken(paymentCode: string): string {
    const normalizedCode = paymentCode.trim().toUpperCase();
    const exp = Date.now() + 15 * 60 * 1000;
    const payload = `sim:${normalizedCode}:${exp}`;
    const sig = crypto
      .createHmac('sha256', this.getSimulatorSecret())
      .update(payload)
      .digest('hex');
    return `${exp}.${sig}`;
  }

  private verifySimulatorToken(paymentCode: string, token?: string): void {
    const raw = (token || '').trim();
    const dotIdx = raw.indexOf('.');
    if (dotIdx <= 0) {
      throw new ForbiddenException(
        'Thiếu hoặc sai token xác thực cổng giả lập.',
      );
    }
    const expStr = raw.slice(0, dotIdx);
    const providedSig = raw.slice(dotIdx + 1);
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || Date.now() > exp) {
      throw new ForbiddenException(
        'Token xác thực cổng giả lập đã hết hạn. Vui lòng tải lại trang thanh toán.',
      );
    }
    const normalizedCode = paymentCode.trim().toUpperCase();
    const payload = `sim:${normalizedCode}:${expStr}`;
    const expectedSig = crypto
      .createHmac('sha256', this.getSimulatorSecret())
      .update(payload)
      .digest('hex');

    const providedBuf = Buffer.from(providedSig, 'utf-8');
    const expectedBuf = Buffer.from(expectedSig, 'utf-8');
    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      throw new ForbiddenException(
        'Token xác thực cổng giả lập không hợp lệ.',
      );
    }
  }

  @Post(['create-link', 'create'])
  @UseGuards(JwtAuthGuard)
  async createLink(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreatePaymentLinkDto,
  ) {
    const rawIds = (
      dto.allocations && dto.allocations.length > 0
        ? dto.allocations.map((a) => a.bookingId)
        : dto.bookingIds && dto.bookingIds.length > 0
          ? dto.bookingIds
          : dto.bookingId
            ? [dto.bookingId]
            : []
    ).filter(Boolean);

    if (rawIds.length === 0) {
      throw new BadRequestException('Vui lòng cung cấp ít nhất một bookingId.');
    }

    const resolvedPurpose = dto.purpose ?? dto.allocations?.[0]?.purpose;
    if (!resolvedPurpose) {
      throw new BadRequestException('Vui lòng cung cấp mục đích thanh toán.');
    }

    return dto.allocations && dto.allocations.length > 0
      ? this.paymentsService.createPaymentLink(
          rawIds[0],
          resolvedPurpose,
          user.sub,
          rawIds,
          dto.allocations,
        )
      : this.paymentsService.createPaymentLink(
          rawIds[0],
          resolvedPurpose,
          user.sub,
          rawIds,
        );
  }

  @Get(':code/status')
  @UseGuards(JwtAuthGuard)
  @SkipThrottle()
  async getStatus(@CurrentUser() user: AuthUser, @Param('code') code: string) {
    return this.paymentsService.getPaymentStatus(code, user.sub);
  }

  @Get('pending-checkouts')
  @UseGuards(JwtAuthGuard)
  async getPendingCheckouts(@CurrentUser() user: AuthUser) {
    return this.paymentsService.getPendingCheckouts(user.sub);
  }

  @Get('history')
  @UseGuards(JwtAuthGuard)
  async getHistory(@CurrentUser() user: AuthUser) {
    return this.paymentsService.getTransactions(user.sub, user.roles);
  }

  @Get('settlement-transfers/provider')
  @UseGuards(JwtAuthGuard)
  async getProviderSettlementTransfers(@CurrentUser() user: AuthUser) {
    return this.paymentsService.getProviderSettlementTransfers(user.sub);
  }

  @Post(':code/confirm')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('ADMIN')
  @Permissions('payment:manage')
  async confirmManual(@Param('code') code: string) {
    return this.paymentsService.confirmPayment(code);
  }

  @Post('settlement/:bookingId/resolve-dispute')
  @UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
  @Roles('ADMIN')
  @Permissions('dispute:manage')
  async resolveDispute(
    @Param('bookingId') bookingId: string,
    @Body() dto: ResolveDisputeDto,
  ) {
    return this.paymentsService.resolveDispute(
      bookingId,
      dto.refundToCustomer,
      dto.payToProvider,
      dto.providerId,
    );
  }

  @Post('webhook')
  async handlePayOSWebhook(@Body() body: WebhookBodyDto) {
    const webhookData = body.data as WebhookData;
    const orderCode = webhookData?.orderCode;
    const status = webhookData?.status;
    if (orderCode === undefined || !status) {
      throw new BadRequestException(
        'Webhook PayOS thiếu orderCode hoặc trạng thái.',
      );
    }

    const matchedPayment =
      await this.paymentsRepository.findByOrderCode(orderCode);
    const isCheckoutSession = Boolean(matchedPayment?.checkoutSessionId);
    const sessionMeta =
      isCheckoutSession &&
      typeof this.paymentsService?.isCheckoutSessionV2 === 'function'
        ? await this.paymentsService.isCheckoutSessionV2(
            matchedPayment?.checkoutSessionId,
          )
        : { isV2: false, currency: 'VND' };
    const isV2 =
      matchedPayment?.contractBinding?.flowVersion === 2 || sessionMeta.isV2;
    const expectedV2Currency =
      matchedPayment?.contractBinding?.currency ?? sessionMeta.currency;

    const checksumKey = this.configService.get<string>(
      'PAYOS_CHECKSUM_KEY',
      '',
    );
    if (isV2) {
      if (!checksumKey || checksumKey.includes('your_'))
        throw new BadRequestException('V2_WEBHOOK_SIGNATURE_KEY_REQUIRED');
      if (
        !matchedPayment ||
        webhookData.amount !== matchedPayment.amount ||
        webhookData.currency !== expectedV2Currency ||
        webhookData.orderCode !== matchedPayment.payos?.orderCode ||
        !['PAID', 'FAILED', 'EXPIRED', 'CANCELLED'].includes(status)
      )
        throw new BadRequestException('V2_WEBHOOK_PAYMENT_MISMATCH');
    }
    if (checksumKey && !checksumKey.includes('your_')) {
      if (!this.verifyPayOSSignature(body.data, body.signature, checksumKey)) {
        this.logger.warn(
          `Invalid signature detected in PayOS webhook for order ${orderCode}.`,
        );
        throw new BadRequestException('Signature verification failed');
      }
    } else {
      this.logger.warn(
        'PAYOS_CHECKSUM_KEY is not configured; signature check is bypassed for the local simulator.',
      );
    }

    const webhookId = `payos_${orderCode}_${status}`;
    const claim = await this.webhookEventRepository.claimVerifiedEvent(
      webhookId,
      isV2
        ? {
            orderCode,
            status,
            amount: webhookData.amount,
            currency: webhookData.currency,
          }
        : body.data,
      isV2 ? null : body.signature,
    );
    if (claim.state === 'processed') {
      return { status: 'success', note: 'already_processed' };
    }
    if (claim.state === 'processing') {
      return { status: 'success', note: 'already_processing' };
    }

    try {
      this.logger.log(`Processing PayOS webhook ${webhookId}.`);
      if (status === 'PAID') {
        const payment =
          await this.paymentsRepository.findByOrderCode(orderCode);
        if (!payment) {
          throw new BadRequestException(
            `Không tìm thấy giao dịch PayOS có orderCode ${orderCode}.`,
          );
        }
        if (
          typeof webhookData.amount === 'number' &&
          webhookData.amount !== payment.amount
        ) {
          throw new BadRequestException(
            'Số tiền webhook không khớp giao dịch.',
          );
        }
        if (isV2 || isCheckoutSession)
          await this.paymentsService.confirmPayment(payment.paymentCode, {
            source: 'WEBHOOK',
            orderCode,
          });
        else await this.paymentsService.confirmPayment(payment.paymentCode);
      } else if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(status)) {
        const payment =
          await this.paymentsRepository.findByOrderCode(orderCode);
        if (!payment) {
          throw new BadRequestException(
            `Không tìm thấy giao dịch PayOS có orderCode ${orderCode}.`,
          );
        }
        await this.paymentsService.failPayment(
          payment.paymentCode,
          status === 'CANCELLED'
            ? PaymentStatus.Cancelled
            : PaymentStatus.Failed,
        );
      }
      await this.webhookEventRepository.markProcessed(webhookId);
      return { status: 'success' };
    } catch (error: any) {
      await this.webhookEventRepository.markError(
        webhookId,
        error?.message || 'Webhook processing failed',
      );
      throw error;
    }
  }
  private verifyPayOSSignature(
    data: Record<string, unknown>,
    signature: string,
    checksumKey: string,
  ): boolean {
    try {
      const sortedKeys = Object.keys(data).sort();
      const signDataString = sortedKeys
        .map((key) => `${key}=${String(data[key])}`)
        .join('&');

      const computedSignature = crypto
        .createHmac('sha256', checksumKey)
        .update(signDataString)
        .digest('hex');

      return crypto.timingSafeEqual(
        Buffer.from(computedSignature, 'utf-8'),
        Buffer.from(signature, 'utf-8'),
      );
    } catch {
      return false;
    }
  }

  @Post('checkout/:code/confirm')
  @SkipThrottle()
  async confirmSimulation(
    @Param('code') code: string,
    @Headers('x-simulator-token') simToken?: string,
  ) {
    this.ensureSimulatorEnabled();
    this.verifySimulatorToken(code, simToken);
    return this.paymentsService.confirmPayment(code, { source: 'SIMULATOR' });
  }

  @Post('checkout/:code/cancel')
  @SkipThrottle()
  async cancelSimulation(
    @Param('code') code: string,
    @Headers('x-simulator-token') simToken?: string,
  ) {
    this.ensureSimulatorEnabled();
    this.verifySimulatorToken(code, simToken);
    return this.paymentsService.cancelPayment(code);
  }

  // CHECKOUT SCREEN SIMULATOR (HTML View)
  @Get('checkout/:code')
  @SkipThrottle()
  async renderCheckout(@Param('code') code: string, @Res() res: Response) {
    this.ensureSimulatorEnabled();
    try {
      const payment =
        await this.paymentsRepository.findPaymentWithBooking(code);
      if (!payment) {
        return res.status(404).send('Không tìm thấy thông tin thanh toán.');
      }

      const booking = payment.bookingId as any;
      const bookingCode = booking?.bookingCode || 'N/A';
      const amount = payment.amount;
      const memo = `TAGO PAY ${payment.paymentCode}`;
      const frontendUrl = getPrimaryFrontendUrl(process.env.FRONTEND_URL);
      const simToken = this.signSimulatorToken(payment.paymentCode);

      const html = `
        <!DOCTYPE html>
        <html>
        <head>
          <title>Cổng Thanh Toán PayOS Simulator</title>
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700&display=swap" rel="stylesheet">
          <script src="https://cdn.tailwindcss.com"></script>
          <style>
            body {
              font-family: 'Montserrat', sans-serif;
              background-color: #FCF9F2;
            }
            .vh-text-red { color: #8B1E22; }
            .vh-bg-red { background-color: #8B1E22; }
            .vh-bg-red-hover:hover { background-color: #72181B; }
            .vh-border-gold { border-color: #EAE1D4; }
          </style>
        </head>
        <body class="min-h-screen flex items-center justify-center p-4 md:p-8">
          
          <!-- MAIN CONTAINER -->
          <div id="payment-card" class="bg-white rounded-2xl shadow-xl border vh-border-gold max-w-4xl w-full overflow-hidden transition-all duration-300 transform scale-100 flex flex-col md:flex-row">
            
            <!-- LEFT PANEL: Order details -->
            <div class="flex-1 p-8 md:p-12 border-b md:border-b-0 md:border-r vh-border-gold flex flex-col justify-between bg-stone-50/50">
              <div>
                <div class="flex items-center gap-2 mb-8">
                  <span class="vh-bg-red text-white text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider">CỔNG THANH TOÁN</span>
                  <span class="text-stone-400 font-semibold text-xs">PAYOS SIMULATOR</span>
                </div>
                
                <h1 class="text-2xl font-bold text-stone-900 mb-6">Thanh toán đơn hàng</h1>
                
                <!-- Pricing detail -->
                <div class="bg-white p-6 rounded-xl border vh-border-gold shadow-sm mb-6 flex justify-between items-center">
                  <div>
                    <span class="text-[10px] font-bold text-stone-400 uppercase tracking-wider block">SỐ TIỀN CẦN THANH TOÁN</span>
                    <span class="text-3xl font-extrabold vh-text-red mt-1 block">${amount.toLocaleString('vi-VN')}đ</span>
                  </div>
                  <div class="text-right">
                    <span class="text-[10px] font-bold text-stone-400 uppercase tracking-wider block">MÃ ĐƠN HÀNG</span>
                    <span class="text-base font-bold text-stone-800 mt-1 block">${bookingCode}</span>
                  </div>
                </div>

                <!-- Txn Info -->
                <div class="space-y-4">
                  <div class="flex justify-between text-sm py-1 border-b border-stone-100">
                    <span class="text-stone-500 font-medium">Mã giao dịch:</span>
                    <strong class="text-stone-800 font-bold">${payment.paymentCode}</strong>
                  </div>
                  <div class="flex justify-between text-sm py-1 border-b border-stone-100">
                    <span class="text-stone-500 font-medium">Nội dung chuyển khoản (Memo):</span>
                    <strong class="text-stone-800 font-bold text-emerald-700">${memo}</strong>
                  </div>
                  <div class="flex justify-between text-sm py-1 border-b border-stone-100">
                    <span class="text-stone-500 font-medium">Hình thức:</span>
                    <strong class="text-stone-800 font-bold">Đặt cọc giữ lịch</strong>
                  </div>
                </div>
              </div>

              <!-- Back link -->
              <div class="mt-8 pt-4 border-t border-stone-100">
                <a id="cancel-back-btn" href="tago://payment/cancel" class="text-xs font-bold text-stone-500 hover:text-stone-700 flex items-center gap-1">
                  ← Hủy thanh toán
                </a>
              </div>
            </div>

            <!-- RIGHT PANEL: QR & Config -->
            <div class="flex-1 p-8 md:p-12 flex flex-col justify-between items-center">
              
              <!-- Recipient bank details configurator -->
              <div class="w-full">
                <div id="config-panel" class="hidden mt-4 p-4 bg-stone-50 rounded-xl border border-stone-200 space-y-3">
                  <div>
                    <label class="block text-[10px] font-bold text-stone-500 uppercase mb-1">Ngân hàng nhận</label>
                    <select id="bank-select" class="w-full p-2 bg-white border border-stone-300 rounded-lg text-xs font-semibold text-stone-800 focus:outline-none focus:border-stone-500">
                      <option value="970436">Vietcombank (VCB)</option>
                      <option value="970415" selected>VietinBank (CTG)</option>
                      <option value="970407">Techcombank (TCB)</option>
                      <option value="970418">BIDV</option>
                      <option value="970422">MB Bank</option>
                      <option value="970416">ACB</option>
                      <option value="970403">Sacombank</option>
                      <option value="970423">TPBank</option>
                      <option value="970405">Agribank</option>
                    </select>
                  </div>
                  <div>
                    <label class="block text-[10px] font-bold text-stone-500 uppercase mb-1">Số tài khoản nhận</label>
                    <input type="text" id="acc-input" class="w-full p-2 bg-white border border-stone-300 rounded-lg text-xs font-bold text-stone-800 focus:outline-none focus:border-stone-500" value="1029384756" placeholder="Nhập số tài khoản...">
                  </div>
                  <div>
                    <label class="block text-[10px] font-bold text-stone-500 uppercase mb-1">Tên chủ tài khoản (Không dấu)</label>
                    <input type="text" id="holder-input" class="w-full p-2 bg-white border border-stone-300 rounded-lg text-xs font-bold text-stone-800 focus:outline-none focus:border-stone-500" value="CONG TY TAGO" placeholder="Nhập tên chủ tài khoản...">
                  </div>
                  <p class="text-[10px] text-stone-400 italic">
                    * Bạn có thể nhập số tài khoản thực của bạn ở trên để quét QR chuyển khoản thực tế. Cấu hình được lưu tự động.
                  </p>
                </div>
              </div>

              <!-- VietQR image container -->
              <div class="flex flex-col items-center gap-3 bg-[#FCF9F2] p-6 rounded-xl border border-stone-200/80 shadow-inner w-full">
                <span class="text-[10px] font-bold text-stone-500 tracking-wide uppercase">QUÉT MÃ VIETQR ĐỂ CHUYỂN KHOẢN</span>
                <div class="bg-white p-3 rounded-lg border border-stone-200 shadow-sm relative">
                  <img id="qr-img" src="" alt="VietQR Code" class="w-48 h-48 transition-all duration-300">
                  <div id="qr-loader" class="absolute inset-0 bg-white/90 flex items-center justify-center hidden">
                    <span class="w-6 h-6 border-2 border-stone-300 border-t-stone-800 rounded-full animate-spin"></span>
                  </div>
                </div>
                <div class="text-center">
                  <span class="text-xs text-stone-500 block">Người thụ hưởng: <strong id="lbl-holder" class="text-stone-800 uppercase">...</strong></span>
                  <span class="text-xs text-stone-500 block">Tại ngân hàng: <strong id="lbl-bank" class="text-stone-800">...</strong></span>
                </div>
              </div>

              <!-- Complete payment action button -->
              <button id="confirm-btn" class="w-full mt-6 py-4 vh-bg-red vh-bg-red-hover text-white font-bold text-sm tracking-wider rounded-xl transition flex items-center justify-center gap-2 shadow-md hover:shadow-lg">
                <span>TÔI ĐÃ CHUYỂN KHOẢN THÀNH CÔNG</span>
                <span id="spinner" class="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin hidden"></span>
              </button>
            </div>
          </div>

          <!-- SUCCESS MODAL (HIDDEN BY DEFAULT) -->
          <div id="success-card" class="bg-white rounded-2xl shadow-2xl border vh-border-gold max-w-md w-full p-8 text-center hidden transform scale-95 transition-all duration-300 opacity-0">
            <div class="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto mb-6 border border-emerald-100">
              <svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h2 class="text-2xl font-bold text-stone-900 mb-2">Thanh toán thành công!</h2>
            <p class="text-sm text-stone-500 mb-6 leading-relaxed">
              Hệ thống đã xác nhận khoản chuyển tiền cọc trị giá <strong>${amount.toLocaleString('vi-VN')}đ</strong> cho giao dịch <strong>${payment.paymentCode}</strong> hoàn tất thành công.
            </p>
            <a id="success-back-btn" href="tago://payment/success" class="w-full py-3.5 vh-bg-red vh-bg-red-hover text-white font-bold text-sm rounded-xl transition inline-flex items-center justify-center shadow-md">
              Xác nhận và quay lại
            </a>
          </div>

          <!-- JAVASCRIPT FOR LIVE UPDATE & API CALL -->
          <script>
            const amount = ${Number(amount) || 0};
            const memo = ${JSON.stringify(memo)};
            const code = ${JSON.stringify(payment.paymentCode)};
            const frontendUrl = ${JSON.stringify(frontendUrl)};
            const simToken = ${JSON.stringify(simToken)};

            const bankSelect = document.getElementById('bank-select');
            const accInput = document.getElementById('acc-input');
            const holderInput = document.getElementById('holder-input');
            const qrImg = document.getElementById('qr-img');
            const qrLoader = document.getElementById('qr-loader');
            
            const lblHolder = document.getElementById('lbl-holder');
            const lblBank = document.getElementById('lbl-bank');
 
            // Toggle Config panel drawer (if button exists)
            const toggleBtn = document.getElementById('toggle-config-btn');
            const configPanel = document.getElementById('config-panel');
            const toggleArrow = document.getElementById('toggle-arrow');
            
            if (toggleBtn && configPanel) {
              toggleBtn.addEventListener('click', () => {
                const isHidden = configPanel.classList.contains('hidden');
                if (isHidden) {
                  configPanel.classList.remove('hidden');
                  if (toggleArrow) toggleArrow.textContent = '▲';
                } else {
                  configPanel.classList.add('hidden');
                  if (toggleArrow) toggleArrow.textContent = '▼';
                }
              });
            }

            // Load saved settings from localStorage
            if (localStorage.getItem('vh_sim_bank')) {
              bankSelect.value = localStorage.getItem('vh_sim_bank');
            }
            if (localStorage.getItem('vh_sim_account')) {
              accInput.value = localStorage.getItem('vh_sim_account');
            }
            if (localStorage.getItem('vh_sim_holder')) {
              const savedHolder = localStorage.getItem('vh_sim_holder');
              holderInput.value = savedHolder === 'CONG TY VIBEHUE' ? 'CONG TY TAGO' : savedHolder;
            }

             function updateQR() {
               qrLoader.classList.remove('hidden');
               const bankBin = bankSelect.value;
               const accountNo = accInput.value.trim() || '1029384756';
               const accountHolder = holderInput.value.trim().toUpperCase() || 'CONG TY TAGO';
               const bankText = bankSelect.options[bankSelect.selectedIndex].text;

               // VietQR API endpoint (use stable img.vietqr.io domain, omit accountName to let the bank app look it up dynamically via Napas)
               const qrUrl = "https://img.vietqr.io/image/" + bankBin + "-" + accountNo + "-compact2.jpg?amount=" + amount + "&addInfo=" + encodeURIComponent(memo);

               qrImg.src = qrUrl;
               lblHolder.textContent = accountHolder;
               lblBank.textContent = bankText;

               // Save settings
               localStorage.setItem('vh_sim_bank', bankBin);
               localStorage.setItem('vh_sim_account', accountNo);
               localStorage.setItem('vh_sim_holder', accountHolder);
             }

            // Listeners
            qrImg.addEventListener('load', () => qrLoader.classList.add('hidden'));
            bankSelect.addEventListener('change', updateQR);
            accInput.addEventListener('input', updateQR);
            holderInput.addEventListener('input', updateQR);

            // Init
            updateQR();

            // Setup deep link click handlers with web redirects fallbacks
            const cancelBackBtn = document.getElementById('cancel-back-btn');
            cancelBackBtn.addEventListener('click', async (e) => {
              e.preventDefault();
              try {
                await fetch('/payments/checkout/' + code + '/cancel', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-simulator-token': simToken
                  }
                });
              } catch (err) {
                console.error('Failed to cancel payment:', err);
              }
              window.location.href = 'tago://payment/cancel';
              setTimeout(() => {
                 window.location.href = frontendUrl + '/checkout/result?paymentCode=' + encodeURIComponent(code);
              }, 500);
            });

            const successBackBtn = document.getElementById('success-back-btn');
            successBackBtn.addEventListener('click', (e) => {
              e.preventDefault();
              window.location.href = 'tago://payment/success';
              setTimeout(() => {
                 window.location.href = frontendUrl + '/checkout/result?paymentCode=' + encodeURIComponent(code);
              }, 500);
            });

            // Confirm payment API call
            const confirmBtn = document.getElementById('confirm-btn');
            const spinner = document.getElementById('spinner');
            const paymentCard = document.getElementById('payment-card');
            const successCard = document.getElementById('success-card');

            confirmBtn.addEventListener('click', async () => {
              confirmBtn.disabled = true;
              spinner.classList.remove('hidden');

              try {
                const response = await fetch('/payments/checkout/' + code + '/confirm', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    'x-simulator-token': simToken
                  }
                });

                if (response.ok) {
                  // Show success card
                  paymentCard.classList.add('hidden');
                  successCard.classList.remove('hidden');
                  setTimeout(() => {
                    successCard.classList.remove('opacity-0', 'scale-95');
                    successCard.classList.add('opacity-100', 'scale-100');
                    // Thử chuyển hướng ứng dụng di động trước, sau đó fallback về web sau 1.5s
                    window.location.href = 'tago://payment/success';
                    setTimeout(() => {
                       window.location.href = frontendUrl + '/checkout/result?paymentCode=' + encodeURIComponent(code);
                    }, 1500);
                  }, 800);
                } else {
                  alert('Xác nhận thanh toán thất bại. Vui lòng thử lại!');
                  confirmBtn.disabled = false;
                  spinner.classList.add('hidden');
                }
              } catch (e) {
                console.error(e);
                alert('Có lỗi mạng xảy ra khi gửi yêu cầu xác nhận.');
                confirmBtn.disabled = false;
                spinner.classList.add('hidden');
              }
            });
          </script>
        </body>
        </html>
      `;
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com",
          "img-src 'self' data: blob: https://img.vietqr.io",
          "connect-src 'self'",
          "object-src 'none'",
          "frame-ancestors 'none'",
        ].join('; '),
      );
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(html);
    } catch {
      res.status(404).send('Không tìm thấy thông tin thanh toán.');
    }
  }
}
