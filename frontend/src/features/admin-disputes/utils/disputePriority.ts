import type { Dispute, DisputePriorityLevel } from '../types';

export interface FrontendDisputePriorityMeta {
  level: DisputePriorityLevel;
  label: 'Cao' | 'Trung bình' | 'Thấp' | 'Đã xong';
  score: number;
  reasons: string[];
  cssClass: 'df-prio-high' | 'df-prio-med' | 'df-prio-low' | 'df-prio-done';
  tooltip: string;
}

const formatVnd = (amount: number): string =>
  `${Math.round(amount).toLocaleString('vi-VN')} đ`;

const isResolvedDispute = (d: Dispute): boolean =>
  d.status === 'RESOLVED' ||
  d.status === 'CANCELLED' ||
  d.status === 'ACCEPTED' ||
  Boolean(d.resolvedAt) ||
  Boolean(d.adminDecision);

const PRIORITY_LABELS: Record<DisputePriorityLevel, FrontendDisputePriorityMeta['label']> = {
  HIGH: 'Cao',
  MEDIUM: 'Trung bình',
  LOW: 'Thấp',
  DONE: 'Đã xong',
};

const PRIORITY_CLASSES: Record<DisputePriorityLevel, FrontendDisputePriorityMeta['cssClass']> = {
  HIGH: 'df-prio-high',
  MEDIUM: 'df-prio-med',
  LOW: 'df-prio-low',
  DONE: 'df-prio-done',
};

function computeFallbackPriority(
  d: Dispute,
  nowMs = Date.now(),
): { level: DisputePriorityLevel; score: number; reasons: string[] } {
  if (isResolvedDispute(d)) {
    return {
      level: 'DONE',
      score: 0,
      reasons: ['Tranh chấp đã được giải quyết'],
    };
  }

  let score = 0;
  const reasons: string[] = [];

  const amount =
    Number(d.requestedAmount) ||
    Number(d.bookingId?.pricingSummary?.depositTotal) ||
    Number(d.bookingId?.pricingSummary?.grandTotal) ||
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

  if (d.createdAt) {
    const createdMs = new Date(d.createdAt).getTime();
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
    Boolean(d.isDirectDispute) ||
    Boolean(typeof d.customerReason === 'string' && d.customerReason.trim()) ||
    (Array.isArray(d.customerEvidencePhotos) && d.customerEvidencePhotos.length > 0);

  if (hasEscalation) {
    score += 1;
    reasons.push('Có đối chất / tranh chấp trực tiếp từ khách hàng');
  }

  const level: DisputePriorityLevel =
    score >= 4 ? 'HIGH' : score >= 2 ? 'MEDIUM' : 'LOW';

  return { level, score, reasons };
}

export function getDisputePriorityMeta(
  d: Dispute,
  nowMs = Date.now(),
): FrontendDisputePriorityMeta {
  if (isResolvedDispute(d)) {
    const reasons = ['Tranh chấp đã được giải quyết'];
    return {
      level: 'DONE',
      label: PRIORITY_LABELS.DONE,
      score: 0,
      reasons,
      cssClass: PRIORITY_CLASSES.DONE,
      tooltip: reasons.join(' • '),
    };
  }

  const fallback = computeFallbackPriority(d, nowMs);
  const level: DisputePriorityLevel =
    d.priority && d.priority in PRIORITY_LABELS ? d.priority : fallback.level;
  const score =
    typeof d.priorityScore === 'number' && Number.isFinite(d.priorityScore)
      ? d.priorityScore
      : fallback.score;
  const reasons =
    Array.isArray(d.priorityReasons) && d.priorityReasons.length > 0
      ? d.priorityReasons
      : fallback.reasons;

  return {
    level,
    label: PRIORITY_LABELS[level],
    score,
    reasons,
    cssClass: PRIORITY_CLASSES[level],
    tooltip: `${reasons.join(' • ')} (Điểm: ${score})`,
  };
}
