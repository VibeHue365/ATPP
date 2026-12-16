// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import {
  ProfileScheduleTab,
  sortScheduleRows,
} from '../src/features/profile/components/schedule/ProfileScheduleTab';
import type { ScheduleRowItem } from '../src/features/profile/components/schedule/ScheduleDataTable';

vi.mock('../src/features/auth/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { _id: 'user-1', fullName: 'Khách Test', email: 'test@example.com' },
  }),
}));

afterEach(() => {
  cleanup();
});

const makeBooking = ({
  id,
  code,
  title,
  status,
  createdAt,
  rentalFrom,
  rentalTo,
}: {
  id: string;
  code: string;
  title: string;
  status: string;
  createdAt: string;
  rentalFrom: string;
  rentalTo: string;
}) => ({
  _id: id,
  bookingCode: code,
  bookingType: 'AODAI_RENTAL',
  status,
  createdAt,
  items: [
    {
      _id: `item-${id}`,
      itemType: 'PRODUCT',
      productName: title,
      selectedSize: 'M',
      quantity: 1,
      rentalFrom,
      rentalTo,
    },
  ],
});

const makeRow = (booking: ReturnType<typeof makeBooking>): ScheduleRowItem => ({
  id: `${booking._id}-row`,
  bookingId: booking._id,
  code: booking.bookingCode,
  title: booking.items[0].productName,
  size: 'M',
  pickupDate: booking.items[0].rentalFrom,
  pickupTime: '09:00',
  returnDate: booking.items[0].rentalTo,
  returnTime: '18:00',
  status: booking.status,
  statusLabel: booking.status,
  statusSubtext: '',
  statusBg: '#fff',
  statusColor: '#000',
  booking,
  item: booking.items[0],
});

describe('ProfileScheduleTab sorting (BUG-LOG-12)', () => {
  const oldestCancelled = makeBooking({
    id: 'bk-old-cancel',
    code: 'TG-OLD-CANCEL',
    title: 'Áo dài Cũ Đã Hủy',
    status: 'CANCELLED',
    createdAt: '2026-11-20T08:00:00.000Z',
    rentalFrom: '2026-11-23',
    rentalTo: '2026-11-24',
  });

  const activeDueLater = makeBooking({
    id: 'bk-active-later',
    code: 'TG-ACTIVE-LATER',
    title: 'Áo dài Mới Nhất Hạn Xa',
    status: 'CONFIRMED',
    createdAt: '2026-12-15T10:00:00.000Z',
    rentalFrom: '2026-12-25',
    rentalTo: '2026-12-27',
  });

  const activeDueSoon = makeBooking({
    id: 'bk-active-soon',
    code: 'TG-ACTIVE-SOON',
    title: 'Áo dài Sắp Hết Hạn',
    status: 'PICKED_UP',
    createdAt: '2026-12-10T09:00:00.000Z',
    rentalFrom: '2026-12-16',
    rentalTo: '2026-12-18',
  });

  it('sorts rows accurately for NEAR_DUE, NEWEST, and OLDEST', () => {
    const rows = [
      makeRow(oldestCancelled),
      makeRow(activeDueLater),
      makeRow(activeDueSoon),
    ];

    expect(sortScheduleRows(rows, 'NEAR_DUE').map((r) => r.code)).toEqual([
      'TG-ACTIVE-SOON',
      'TG-ACTIVE-LATER',
      'TG-OLD-CANCEL',
    ]);

    expect(sortScheduleRows(rows, 'NEWEST').map((r) => r.code)).toEqual([
      'TG-ACTIVE-LATER',
      'TG-ACTIVE-SOON',
      'TG-OLD-CANCEL',
    ]);

    expect(sortScheduleRows(rows, 'OLDEST').map((r) => r.code)).toEqual([
      'TG-OLD-CANCEL',
      'TG-ACTIVE-SOON',
      'TG-ACTIVE-LATER',
    ]);
  });

  it('reorders rendered rows in ProfileScheduleTab when changing the sort dropdown', () => {
    const { container } = render(
      <MemoryRouter>
        <ProfileScheduleTab
          bookings={[oldestCancelled, activeDueLater, activeDueSoon]}
          activeCategory="RENTAL"
          onViewDetails={vi.fn()}
          onOpenReschedule={vi.fn()}
          onOpenCancel={vi.fn()}
          onOpenReview={vi.fn()}
          onContinuePayment={vi.fn()}
        />
      </MemoryRouter>,
    );

    const getDisplayedRowOrder = () => {
      const codes = ['TG-OLD-CANCEL', 'TG-ACTIVE-LATER', 'TG-ACTIVE-SOON'];
      return Array.from(container.querySelectorAll('tbody tr')).map((row) => {
        const text = row.textContent || '';
        return codes.find((code) => text.includes(code));
      });
    };

    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(select.value).toBe('NEAR_DUE');
    expect(getDisplayedRowOrder()).toEqual([
      'TG-ACTIVE-SOON',
      'TG-ACTIVE-LATER',
      'TG-OLD-CANCEL',
    ]);

    fireEvent.change(select, { target: { value: 'NEWEST' } });
    expect(getDisplayedRowOrder()).toEqual([
      'TG-ACTIVE-LATER',
      'TG-ACTIVE-SOON',
      'TG-OLD-CANCEL',
    ]);

    fireEvent.change(select, { target: { value: 'OLDEST' } });
    expect(getDisplayedRowOrder()).toEqual([
      'TG-OLD-CANCEL',
      'TG-ACTIVE-SOON',
      'TG-ACTIVE-LATER',
    ]);
  });
});
