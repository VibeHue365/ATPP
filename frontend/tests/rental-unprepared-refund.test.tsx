// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RentalBottomActionBar } from '../src/features/profile/components/rental-detail/RentalBottomActionBar';
import { evaluateFrontendUnpreparedRentalSla } from '../src/utils/rentalHandoverSla';

describe('Customer self-refund when shop is unprepared', () => {
  afterEach(() => {
    cleanup();
  });

  it('unlocks customer self-refund 15 minutes after pickup ONLY when all rental items have no handover evidence', () => {
    const rentalFrom = new Date(2026, 11, 14, 0, 0, 0).toISOString();
    const booking = {
      _id: 'b-1',
      bookingType: 'AODAI_RENTAL',
      status: 'CONFIRMED',
      createdAt: new Date(2026, 11, 10, 9, 0, 0).toISOString(),
      items: [
        {
          _id: 'item-1',
          itemType: 'PRODUCT',
          rentalType: 'DAILY',
          rentalFrom,
          rentalFulfillment: { status: 'PENDING' },
        },
        {
          _id: 'item-2',
          itemType: 'PRODUCT',
          rentalType: 'DAILY',
          rentalFrom,
          rentalFulfillment: { status: 'PENDING' },
        },
      ],
    };

    const beforeGrace = evaluateFrontendUnpreparedRentalSla(
      booking,
      {},
      new Date(2026, 11, 14, 8, 10, 0).getTime(),
    );
    expect(beforeGrace.isEligibleForUnpreparedRefund).toBe(false);

    const afterGrace = evaluateFrontendUnpreparedRentalSla(
      booking,
      {},
      new Date(2026, 11, 14, 8, 20, 0).getTime(),
    );
    expect(afterGrace.allItemsUnprepared).toBe(true);
    expect(afterGrace.isEligibleForUnpreparedRefund).toBe(true);

    // If evidence exists only on item-1, the booking is mixed -> do NOT allow whole-booking self-refund!
    const withPartialEvidence = evaluateFrontendUnpreparedRentalSla(
      booking,
      { 'item-1': [{ fileId: 'pickup-img-1' }] },
      new Date(2026, 11, 14, 8, 20, 0).getTime(),
    );
    expect(withPartialEvidence.allItemsUnprepared).toBe(false);
    expect(withPartialEvidence.hasMixedHandoverState).toBe(true);
    expect(withPartialEvidence.isEligibleForUnpreparedRefund).toBe(false);
  });

  it('renders and fires self-refund button in RentalBottomActionBar when eligible', () => {
    const onRefundUnprepared = vi.fn();
    render(
      <RentalBottomActionBar
        status="CONFIRMED"
        onCancel={vi.fn()}
        onSupport={vi.fn()}
        onReturn={vi.fn()}
        canRefundUnprepared={true}
        onRefundUnprepared={onRefundUnprepared}
      />,
    );

    const btn = screen.getByRole('button', { name: /Shop chưa giao — Hoàn tiền 100%/i });
    fireEvent.click(btn);
    expect(onRefundUnprepared).toHaveBeenCalledTimes(1);
  });
});
