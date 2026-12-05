import { calculateDisputePriority } from './dispute-priority.util';

describe('calculateDisputePriority', () => {
  const fixedNow = new Date('2026-12-05T12:00:00.000Z').getTime();
  const hoursAgo = (hours: number) =>
    new Date(fixedNow - hours * 3_600_000).toISOString();

  it('marks RESOLVED, CANCELLED, ACCEPTED or admin-decided cases as DONE', () => {
    expect(
      calculateDisputePriority(
        {
          status: 'RESOLVED',
          requestedAmount: 2_500_000,
          createdAt: hoursAgo(72),
        },
        fixedNow,
      ),
    ).toMatchObject({ priority: 'DONE', priorityScore: 0 });

    expect(
      calculateDisputePriority(
        {
          status: 'CANCELLED',
          requestedAmount: 1_500_000,
        },
        fixedNow,
      ),
    ).toMatchObject({ priority: 'DONE', priorityScore: 0 });

    expect(
      calculateDisputePriority(
        {
          status: 'DISPUTED',
          adminDecision: { decision: 'CUSTOMER_FULL_REFUND' },
          requestedAmount: 2_000_000,
        },
        fixedNow,
      ),
    ).toMatchObject({ priority: 'DONE', priorityScore: 0 });
  });

  it('assigns LOW to fresh low-amount non-escalated disputes', () => {
    const result = calculateDisputePriority(
      {
        status: 'DISPUTED',
        requestedAmount: 300_000,
        isDirectDispute: false,
        createdAt: hoursAgo(2),
      },
      fixedNow,
    );

    expect(result.priority).toBe('LOW');
    expect(result.priorityScore).toBe(1);
  });

  it('assigns MEDIUM to fresh medium-amount disputes', () => {
    const result = calculateDisputePriority(
      {
        status: 'DISPUTED',
        requestedAmount: 900_000,
        isDirectDispute: false,
        createdAt: hoursAgo(2),
      },
      fixedNow,
    );

    expect(result.priority).toBe('MEDIUM');
    expect(result.priorityScore).toBe(2);
  });

  it('assigns HIGH to high-amount direct disputes', () => {
    const result = calculateDisputePriority(
      {
        status: 'DISPUTED',
        requestedAmount: 1_600_000,
        isDirectDispute: true,
        createdAt: hoursAgo(2),
      },
      fixedNow,
    );

    expect(result.priority).toBe('HIGH');
    expect(result.priorityScore).toBe(4);
  });

  it('escalates low-amount disputes waiting >= 48h to HIGH via SLA breach', () => {
    const result = calculateDisputePriority(
      {
        status: 'DISPUTED',
        requestedAmount: 300_000,
        isDirectDispute: false,
        createdAt: hoursAgo(50),
      },
      fixedNow,
    );

    expect(result.priority).toBe('HIGH');
    expect(result.priorityScore).toBe(4);
    expect(result.priorityReasons.join(' ')).toContain('48 giờ');
  });

  it('escalates medium-amount disputes waiting 24-48h to HIGH', () => {
    const result = calculateDisputePriority(
      {
        status: 'DISPUTED',
        requestedAmount: 800_000,
        isDirectDispute: false,
        createdAt: hoursAgo(30),
      },
      fixedNow,
    );

    expect(result.priority).toBe('HIGH');
    expect(result.priorityScore).toBe(4);
    expect(result.priorityReasons.join(' ')).toContain('30 giờ');
  });
});
