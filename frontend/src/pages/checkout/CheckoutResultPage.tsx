import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock3,
  FileText,
  Home,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import { ROUTES } from '../../config/routes';
import { CONTRACTS_V2_ENABLED } from '../../config/features';
import { useCart } from '../../context/CartContext';
import { httpClient } from '../../services/httpClient';
import './CheckoutResultPage.css';

export type CheckoutResultState =
  | 'PENDING'
  | 'SUCCESS'
  | 'REVIEW_REQUIRED'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIMEOUT'
  | 'ERROR';

export interface PaymentAllocationStatusItem {
  bookingId: string;
  bookingCode: string;
  bookingType?: string | null;
  bookingStatus: string;
  purpose: string;
  amount: number;
  status: string;
  confirmed: boolean;
  needsManualReview: boolean;
  reviewReason?: string | null;
  contractFlowVersion?: number | null;
}

export interface PaymentStatusResponse {
  paymentCode: string;
  paymentStatus: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | string;
  bookingStatus: string;
  confirmed: boolean;
  needsManualReview?: boolean;
  reviewReason?: string | null;
  bookingId?: string;
  bookingCode?: string;
  bookingType?: string;
  contractFlowVersion?: number | null;
  checkoutSessionId?: string;
  checkoutSessionStatus?: string;
  allocations?: PaymentAllocationStatusItem[];
}

const MAX_POLL_COUNT = 30;
const POLL_INTERVAL_MS = 2000;

function resolveScheduleCategoryParam(
  bookingType?: string,
): 'rental' | 'photoshoot' | 'combo' {
  const normalized = String(bookingType || '').toUpperCase();
  if (normalized === 'COMBO') return 'combo';
  if (normalized === 'PHOTOGRAPHY') return 'photoshoot';
  return 'rental';
}

function buildOrderDetailUrl(data: PaymentStatusResponse | null): string {
  const category = resolveScheduleCategoryParam(data?.bookingType);
  const params = new URLSearchParams({ tab: 'schedule', category });
  if (data?.bookingId) {
    params.set('bookingId', data.bookingId);
  }
  return `${ROUTES.PROFILE}?${params.toString()}`;
}

export const CheckoutResultPage: React.FC = () => {
  const routeParams = useParams<{ code?: string }>();
  const [searchParams] = useSearchParams();
  const code =
    routeParams.code ||
    searchParams.get('paymentCode') ||
    searchParams.get('code') ||
    '';
  const { removeFromCart } = useCart();
  const [state, setState] = useState<CheckoutResultState>('PENDING');
  const [paymentData, setPaymentData] =
    useState<PaymentStatusResponse | null>(null);
  const [message, setMessage] = useState(
    'Hệ thống đang xác minh giao dịch của bạn. Quá trình này chỉ mất ít phút.',
  );
  const [isChecking, setIsChecking] = useState(false);
  const pollCountRef = useRef(0);
  const isMountedRef = useRef(true);

  const clearPendingCart = useCallback(() => {
    if (!code) return;
    const key = 'vh_pending_checkout_' + code;
    const raw = localStorage.getItem(key);
    if (raw) {
      try {
        (JSON.parse(raw) as { cartItemIds?: string[] }).cartItemIds?.forEach(
          removeFromCart,
        );
      } finally {
        localStorage.removeItem(key);
      }
    }
  }, [code, removeFromCart]);

  /**
   * Evaluates payment status response into deterministic terminal or pending state.
   * Returns true if a terminal state was reached (polling should stop), false if still pending.
   */
  const evaluateStatus = useCallback(
    (data: PaymentStatusResponse): boolean => {
      setPaymentData(data);
      // 1. High priority: If payment was SUCCESS, evaluate whether it is truly confirmed or needs review/reconciliation
      if (data.paymentStatus === 'SUCCESS') {
        // If needs manual review, or booking is not confirmed, or booking was cancelled while payment succeeded:
        if (
          data.needsManualReview ||
          !data.confirmed ||
          data.bookingStatus === 'CANCELLED'
        ) {
          setState('REVIEW_REQUIRED');
          setMessage(
            'Giao dịch thanh toán đã được ghi nhận trên hệ thống nhưng đơn hàng đang chờ xác thực bảo mật trước khi kích hoạt. Vui lòng không thực hiện thanh toán lại để tránh phát sinh giao dịch trùng lặp.',
          );
          return true;
        }

        // Strictly confirmed success without review flags:
        clearPendingCart();
        setState('SUCCESS');
        setMessage(
          'Đơn hàng đã được xác nhận và sẵn sàng trong tài khoản của bạn.',
        );
        return true;
      }

      // 2. Terminal: Payment CANCELLED or Booking CANCELLED (only when payment is NOT SUCCESS)
      if (
        data.paymentStatus === 'CANCELLED' ||
        data.bookingStatus === 'CANCELLED'
      ) {
        setState('CANCELLED');
        setMessage(
          'Giao dịch đã được hủy. Các sản phẩm vẫn được lưu trong giỏ hàng để bạn có thể tiếp tục bất cứ lúc nào.',
        );
        return true;
      }

      // 3. Terminal: Payment genuinely FAILED
      if (data.paymentStatus === 'FAILED') {
        setState('FAILED');
        setMessage(
          'Giao dịch thanh toán chưa thành công. Các sản phẩm vẫn được giữ nguyên trong giỏ hàng.',
        );
        return true;
      }

      // 4. Non-terminal: Still PENDING
      setState('PENDING');
      setMessage(
        'Hệ thống đang xác minh giao dịch của bạn. Quá trình này chỉ mất ít phút.',
      );
      return false;
    },
    [clearPendingCart],
  );

  /**
   * Single controlled verification call.
   */
  const verify = useCallback(
    async (isManual = false): Promise<boolean> => {
      if (!code) {
        setState('ERROR');
        setMessage('Không tìm thấy mã giao dịch để xác minh.');
        return true;
      }
      if (isManual) {
        setIsChecking(true);
      }
      try {
        const data = await httpClient.get<PaymentStatusResponse>(
          '/payments/' + encodeURIComponent(code) + '/status',
        );
        if (!isMountedRef.current) return true;
        const isTerminal = evaluateStatus(data);
        if (!isTerminal && isManual) {
          // If manual check is still pending, let user know
          setMessage(
            'Giao dịch vẫn đang được xử lý bởi cổng thanh toán. Vui lòng kiểm tra lại sau giây lát.',
          );
        }
        return isTerminal;
      } catch (error) {
        if (!isMountedRef.current) return true;
        setState('ERROR');
        setMessage(
          error instanceof Error
            ? error.message
            : 'Chưa thể kiểm tra giao dịch lúc này do sự cố kết nối.',
        );
        return true;
      } finally {
        if (isMountedRef.current && isManual) {
          setIsChecking(false);
        }
      }
    },
    [code, evaluateStatus],
  );

  // Automatic bounded polling on mount
  useEffect(() => {
    isMountedRef.current = true;
    let stopped = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    pollCountRef.current = 0;

    const runPoll = async () => {
      const isTerminal = await verify(false);
      if (stopped || !isMountedRef.current) return;

      if (!isTerminal) {
        pollCountRef.current += 1;
        if (pollCountRef.current < MAX_POLL_COUNT) {
          timerId = setTimeout(() => void runPoll(), POLL_INTERVAL_MS);
        } else {
          // Bounded polling exhausted: transition cleanly to TIMEOUT (stop spinner)
          setState('TIMEOUT');
          setMessage(
            'Hệ thống chưa nhận được phản hồi xác nhận từ cổng thanh toán sau thời gian chờ. Vui lòng không thực hiện thanh toán lại lúc này để tránh phát sinh giao dịch trùng lặp. Bạn có thể kiểm tra lại sau giây lát, xem lịch sử đơn hàng hoặc liên hệ bộ phận hỗ trợ.',
          );
        }
      }
    };

    void runPoll();

    return () => {
      stopped = true;
      isMountedRef.current = false;
      if (timerId) clearTimeout(timerId);
    };
  }, [verify]);

  const success = state === 'SUCCESS';
  const reviewRequired = state === 'REVIEW_REQUIRED';
  const pending = state === 'PENDING';
  const timeout = state === 'TIMEOUT';
  const failed = state === 'FAILED';
  const cancelled = state === 'CANCELLED';
  const isError = state === 'ERROR';

  const orderDetailUrl = buildOrderDetailUrl(paymentData);
  const bookingCategory = resolveScheduleCategoryParam(paymentData?.bookingType);
  const successSummaryCopy =
    bookingCategory === 'photoshoot'
      ? {
          text: 'Lịch chụp của bạn đã được xác nhận. Studio sẽ chuẩn bị ekip và liên hệ trước buổi chụp.',
          cta: 'Xem chi tiết lịch chụp →',
        }
      : bookingCategory === 'combo'
        ? {
            text: 'Đơn Combo của bạn đã được xác nhận. Đối tác sẽ chuẩn bị trang phục và lịch chụp theo hẹn.',
            cta: 'Xem chi tiết combo →',
          }
        : {
            text: 'Đơn thuê của bạn đã được xác nhận. Shop sẽ chuẩn bị trang phục sẵn sàng trước giờ hẹn nhận.',
            cta: 'Xem chi tiết đơn thuê →',
          };

  return (
    <main
      className={
        'checkout-result-page checkout-result-page--' + state.toLowerCase()
      }
    >
      <div className="checkout-result-glow" aria-hidden="true" />
      <section className="checkout-result-card" aria-live="polite">
        <div className="checkout-result-icon-wrap" aria-hidden="true">
          {success && <CheckCircle2 size={46} />}
          {reviewRequired && <ShieldCheck size={46} />}
          {pending && (
            <LoaderCircle className="checkout-result-spinner" size={43} />
          )}
          {timeout && <Clock3 size={46} />}
          {(failed || cancelled || isError) && <XCircle size={46} />}
        </div>

        <span className="checkout-result-eyebrow">
          {success && 'Giao dịch hoàn tất'}
          {reviewRequired && 'Đã ghi nhận thanh toán'}
          {pending && 'Đang xử lý giao dịch'}
          {timeout && 'Quá thời gian phản hồi'}
          {failed && 'Giao dịch thất bại'}
          {cancelled && 'Giao dịch đã hủy'}
          {isError && 'Sự cố kết nối'}
        </span>

        <h1>
          {success && 'Thanh toán thành công!'}
          {reviewRequired && 'Giao dịch đang được xác thực'}
          {pending && 'Vui lòng chờ trong giây lát'}
          {timeout && 'Chưa có kết quả giao dịch'}
          {failed && 'Thanh toán không thành công'}
          {cancelled && 'Đơn hàng đã được hủy'}
          {isError && 'Có lỗi xảy ra'}
        </h1>

        <p className="checkout-result-message">{message}</p>

        <div className="checkout-result-reference">
          <span>Mã giao dịch</span>
          <strong>{code ? code.slice(-12).toUpperCase() : 'CHƯA CÓ'}</strong>
        </div>

        {paymentData?.allocations && paymentData.allocations.length > 1 && (
          <div
            style={{
              marginTop: '14px',
              padding: '12px 14px',
              borderRadius: '10px',
              backgroundColor: '#F8FAFC',
              border: '1px solid #E2E8F0',
              textAlign: 'left',
              fontSize: '13px',
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: '8px', color: '#1E293B' }}>
              Chi tiết phân bổ {paymentData.allocations.length} đơn hàng
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {paymentData.allocations.map((alloc) => (
                <div
                  key={alloc.bookingId}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                    color: '#334155',
                  }}
                >
                  <span>
                    <strong>{alloc.bookingCode || alloc.bookingId.slice(-6)}</strong>
                    {' · '}
                    {alloc.purpose === 'DEPOSIT_PAYMENT' ? 'Đặt cọc' : 'Thanh toán đủ'}
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span>{alloc.amount.toLocaleString('vi-VN')}đ</span>
                    <span
                      style={{
                        fontSize: '11.5px',
                        fontWeight: 600,
                        color: alloc.confirmed
                          ? '#15803D'
                          : alloc.needsManualReview
                            ? '#B45309'
                            : '#475569',
                      }}
                    >
                      {alloc.confirmed
                        ? 'Đã xác nhận'
                        : alloc.needsManualReview
                          ? 'Chờ đối soát'
                          : 'Đang xử lý'}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {success && (
          <div className="checkout-result-steps">
            <div className="checkout-result-step done">
              <span>
                <Check size={14} />
              </span>
              <small>Thanh toán</small>
            </div>
            <i />
            <div className="checkout-result-step done">
              <span>
                <Check size={14} />
              </span>
              <small>Xác nhận đơn</small>
            </div>
            <i />
            <div className="checkout-result-step">
              <span>
                <Clock3 size={15} />
              </span>
              <small>Chờ phục vụ</small>
            </div>
          </div>
        )}

        {success && (
          paymentData?.contractFlowVersion === 2 &&
          CONTRACTS_V2_ENABLED &&
          paymentData?.bookingType !== 'AODAI_RENTAL' &&
          (paymentData?.bookingType === 'COMBO' ||
            paymentData?.bookingType === 'PHOTOGRAPHY') ? (
            <div
              style={{
                marginTop: '16px',
                padding: '12px 16px',
                backgroundColor: '#F8FAFC',
                borderRadius: '10px',
                border: '1px solid #E2E8F0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: '13px',
                color: '#334155',
                textAlign: 'left',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <FileText size={18} color="#76141c" style={{ flexShrink: 0 }} />
                <span>Hợp đồng điện tử của bạn đã được xác lập và sẵn sàng trong tài khoản.</span>
              </div>
              <Link
                to={`${ROUTES.PROFILE}?tab=contracts`}
                style={{
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: '#76141c',
                  textDecoration: 'none',
                  whiteSpace: 'nowrap',
                }}
              >
                Xem hợp đồng →
              </Link>
            </div>
          ) : (
            <div
              style={{
                marginTop: '16px',
                padding: '12px 16px',
                backgroundColor: '#F8FAFC',
                borderRadius: '10px',
                border: '1px solid #E2E8F0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                fontSize: '13px',
                color: '#334155',
                textAlign: 'left',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShoppingBag size={18} color="#76141c" style={{ flexShrink: 0 }} />
                <span>{successSummaryCopy.text}</span>
              </div>
              <Link
                to={orderDetailUrl}
                style={{
                  fontSize: '12.5px',
                  fontWeight: 700,
                  color: '#76141c',
                  textDecoration: 'none',
                  whiteSpace: 'nowrap',
                }}
              >
                {successSummaryCopy.cta}
              </Link>
            </div>
          )
        )}

        {reviewRequired && (
          <div className="checkout-result-steps">
            <div className="checkout-result-step done">
              <span>
                <Check size={14} />
              </span>
              <small>Thanh toán</small>
            </div>
            <i />
            <div className="checkout-result-step done">
              <span>
                <Clock3 size={14} />
              </span>
              <small>Xác thực bảo mật</small>
            </div>
            <i />
            <div className="checkout-result-step">
              <span>
                <ShoppingBag size={14} />
              </span>
              <small>Kích hoạt đơn</small>
            </div>
          </div>
        )}

        <div className="checkout-result-actions">
          {/* Controlled Single Re-check Button */}
          {(pending || timeout || reviewRequired || isError) && (
            <button
              className="checkout-result-button secondary"
              onClick={() => void verify(true)}
              disabled={isChecking}
              aria-label="Kiểm tra lại trạng thái giao dịch"
            >
              {isChecking ? (
                <LoaderCircle className="checkout-result-spinner" size={18} />
              ) : (
                <RefreshCw size={18} />
              )}
              {isChecking ? 'Đang kiểm tra...' : 'Kiểm tra lại'}
            </button>
          )}

          {/* View Profile/Orders when Payment is recorded (SUCCESS, REVIEW_REQUIRED, or TIMEOUT) */}
          {(success || reviewRequired || timeout) && (
            <Link
              className="checkout-result-button primary"
              to={orderDetailUrl}
            >
              <ShoppingBag size={18} /> Xem đơn hàng <ArrowRight size={17} />
            </Link>
          )}

          {/* Return to Cart only when Payment genuinely failed or was cancelled */}
          {(failed || cancelled) && (
            <Link className="checkout-result-button primary" to={ROUTES.CART}>
              <ShoppingBag size={18} /> Quay lại giỏ hàng
            </Link>
          )}

          <Link
            className="checkout-result-button secondary"
            to={ROUTES.LANDING}
          >
            <Home size={18} /> Về trang chủ
          </Link>
        </div>

        <p className="checkout-result-help">
          Cần hỗ trợ?{' '}
          <a href="mailto:support@disanaodai.vn">Liên hệ với chúng tôi</a>
        </p>
      </section>
    </main>
  );
};

export default CheckoutResultPage;
