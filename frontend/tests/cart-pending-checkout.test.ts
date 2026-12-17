// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolvePendingCheckout } from '../src/pages/cart/utils/pendingCheckout';

describe('BUG-LOG-11 resolvePendingCheckout', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('auto-resumes immediately without prompting when localStorage matches the exact selected items', async () => {
    window.localStorage.setItem(
      'vh_pending_checkout_PAY_MATCH',
      JSON.stringify({ cartItemIds: ['item-b', 'item-a'] }),
    );
    const get = vi.fn().mockResolvedValue({
      paymentStatus: 'PENDING',
      bookingStatus: 'PENDING_PAYMENT',
      checkoutUrl: 'https://pay.test/PAY_MATCH',
    });
    const confirm = vi.fn();
    const redirect = vi.fn();
    const onInfo = vi.fn();

    const outcome = await resolvePendingCheckout({
      selectedItemIds: ['item-a', 'item-b'],
      get: get as any,
      confirm: confirm as any,
      redirect,
      onInfo,
    });

    expect(outcome).toBe('redirected');
    expect(confirm).not.toHaveBeenCalled();
    expect(redirect).toHaveBeenCalledWith('https://pay.test/PAY_MATCH');
    expect(onInfo).toHaveBeenCalledTimes(1);
  });

  it('asks the user and redirects only when they explicitly choose "Mở lại đơn cũ" (isDenied)', async () => {
    const get = vi.fn().mockResolvedValue([
      { paymentCode: 'PAYV2_OLD', checkoutUrl: 'https://pay.test/PAYV2_OLD' },
    ]);
    const confirm = vi.fn().mockResolvedValue({
      isConfirmed: false,
      isDenied: true,
      isDismissed: false,
    });
    const redirect = vi.fn();

    const outcome = await resolvePendingCheckout({
      selectedItemIds: ['item-new'],
      get: get as any,
      confirm: confirm as any,
      redirect,
    });

    expect(outcome).toBe('redirected');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(String(confirm.mock.calls[0][1])).toContain('PAYV2_OLD');
    expect(redirect).toHaveBeenCalledWith('https://pay.test/PAYV2_OLD');
  });

  it('continues checking out the new cart when user chooses "Tiếp tục đặt đơn mới" (isConfirmed)', async () => {
    const get = vi.fn().mockResolvedValue([
      { paymentCode: 'PAYV2_OLD', checkoutUrl: 'https://pay.test/PAYV2_OLD' },
    ]);
    const confirm = vi.fn().mockResolvedValue({
      isConfirmed: true,
      isDenied: false,
      isDismissed: false,
    });
    const redirect = vi.fn();

    const outcome = await resolvePendingCheckout({
      selectedItemIds: ['item-new'],
      get: get as any,
      confirm: confirm as any,
      redirect,
    });

    expect(outcome).toBe('continue');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('returns "cancelled" when user dismisses the dialog (Esc / X / backdrop) without redirecting', async () => {
    const get = vi.fn().mockResolvedValue([
      { paymentCode: 'PAYV2_OLD', checkoutUrl: 'https://pay.test/PAYV2_OLD' },
    ]);
    const confirm = vi.fn().mockResolvedValue({
      isConfirmed: false,
      isDenied: false,
      isDismissed: true,
    });
    const redirect = vi.fn();

    const outcome = await resolvePendingCheckout({
      selectedItemIds: ['item-new'],
      get: get as any,
      confirm: confirm as any,
      redirect,
    });

    expect(outcome).toBe('cancelled');
    expect(redirect).not.toHaveBeenCalled();
  });

  it('blocks new checkout with an info message when multiple pending checkouts exist', async () => {
    const get = vi.fn().mockResolvedValue([
      { paymentCode: 'PAYV2_OLD_1', checkoutUrl: 'https://pay.test/PAYV2_OLD_1' },
      { paymentCode: 'PAYV2_OLD_2', checkoutUrl: 'https://pay.test/PAYV2_OLD_2' },
    ]);
    const confirm = vi.fn();
    const redirect = vi.fn();
    const onInfo = vi.fn();

    const outcome = await resolvePendingCheckout({
      selectedItemIds: ['item-new'],
      get: get as any,
      confirm: confirm as any,
      redirect,
      onInfo,
    });

    expect(outcome).toBe('cancelled');
    expect(confirm).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
    expect(onInfo).toHaveBeenCalledWith(
      'Bạn đang có nhiều đơn chờ thanh toán. Vui lòng vào “Đơn thuê của tôi” để tiếp tục hoặc hủy đơn cũ trước khi tạo đơn mới.',
    );
  });

  it('cleans up stale localStorage entry when old checkout was cancelled and continues normally', async () => {
    window.localStorage.setItem(
      'vh_pending_checkout_PAY_STALE',
      JSON.stringify({ cartItemIds: ['item-new'] }),
    );
    const get = vi
      .fn()
      .mockResolvedValueOnce({
        paymentStatus: 'CANCELLED',
        bookingStatus: 'CANCELLED',
        checkoutUrl: null,
      })
      .mockResolvedValueOnce([]);
    const confirm = vi.fn();
    const redirect = vi.fn();

    const outcome = await resolvePendingCheckout({
      selectedItemIds: ['item-new'],
      get: get as any,
      confirm: confirm as any,
      redirect,
    });

    expect(outcome).toBe('continue');
    expect(window.localStorage.getItem('vh_pending_checkout_PAY_STALE')).toBeNull();
    expect(confirm).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
});
