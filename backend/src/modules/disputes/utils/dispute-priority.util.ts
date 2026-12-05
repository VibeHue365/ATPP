export type DisputePriorityLevel = 'HIGH' | 'MEDIUM' | 'LOW' | 'DONE';

export interface DisputePriorityMeta {
  priority: DisputePriorityLevel;
  priorityScore: number;
  priorityReasons: string[];
}

export interface DisputePriorityInput {
  status?: string | null;
  resolvedAt?: string | Date | null;
  adminDecision?: unknown;
  requestedAmount?: number | null;
  isDirectDispute?: boolean | null;
  customerReason?: string | null;
  customerEvidencePhotos?: unknown[] | null;
  createdAt?: string | Date | null;
  bookingId?: {
    pricingSummary?: {
      depositTotal?: number | null;
      grandTotal?: number | null;
    } | null;
  } | null;
}

const formatVnd = (amount: number): string =>
  `${Math.round(amount).toLocaleString('vi-VN')} đ`;

export const isDisputeResolvedState = (entry: DisputePriorityInput): boolean =>
  entry.status === 'RESOLVED' ||
  entry.status === 'CANCELLED' ||
  entry.status === 'ACCEPTED' ||
  Boolean(entry.resolvedAt) ||
  Boolean(entry.adminDecision);

/**
 * Computes dispute priority transparently from SLA waiting time, disputed/escrow value,
 * and customer escalation/counter-evidence signals.
 */
export function calculateDisputePriority(
  entry: DisputePriorityInput,
  nowMs = Date.now(),
): DisputePriorityMeta {
  if (isDisputeResolvedState(entry)) {
    return {
      priority: 'DONE',
      priorityScore: 0,
      priorityReasons: ['Tranh chấp đã được giải quyết'],
    };
  }

  let score = 0;
  const reasons: string[] = [];

  const amount =
    Number(entry.requestedAmount) ||
    Number(entry.bookingId?.pricingSummary?.depositTotal) ||
    Number(entry.bookingId?.pricingSummary?.grandTotal) ||
    0;

  if (amount >= 1_500_000) {
    score += 3;
    reasons.push(`Giá trị tranh chấp cao (${formatVnd(amount)})`);
  } else if (amount >= 700_000) {
    score += 2;
    reasons.push(`Giá trị tranh chấp trung bình (${formatVnd(amount)})`);
  } else {
    score += 1;
    reasons.push(`Giá trị tranh chấp ${formatVnd(amount)}`);
  }

  if (entry.createdAt) {
    const createdMs = new Date(entry.createdAt).getTime();
    if (Number.isFinite(createdMs)) {
      const waitHours = Math.max(0, Math.floor((nowMs - createdMs) / 3_600_000));
      if (waitHours >= 48) {
        score += 3;
        reasons.push(`Quá hạn SLA 48 giờ (${waitHours} giờ chờ)`);
      } else if (waitHours >= 24) {
        score += 2;
        reasons.push(`Sắp quá hạn SLA (${waitHours} giờ chờ)`);
      }
    }
  }

  const hasEscalation =
    Boolean(entry.isDirectDispute) ||
    Boolean(
      typeof entry.customerReason === 'string' && entry.customerReason.trim(),
    ) ||
    (Array.isArray(entry.customerEvidencePhotos) &&
      entry.customerEvidencePhotos.length > 0);

  if (hasEscalation) {
    score += 1;
    reasons.push('Có đối chất / tranh chấp trực tiếp từ khách hàng');
  }

  const priority: DisputePriorityLevel =
    score >= 4 ? 'HIGH' : score >= 2 ? 'MEDIUM' : 'LOW';

  return {
    priority,
    priorityScore: score,
    priorityReasons: reasons,
  };
}
