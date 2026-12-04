import type { CustomerContractItem } from '../../services/contractService';

export interface GroupedContractCard {
  key: string;
  primary: CustomerContractItem;
  items: CustomerContractItem[];
  isGrouped: boolean;
  bookingCodesLabel: string;
  contractIds: string[];
}

export function groupContractsByCheckoutSession(
  contracts: CustomerContractItem[],
): GroupedContractCard[] {
  const groups = new Map<string, CustomerContractItem[]>();
  const order: string[] = [];

  for (const item of contracts) {
    const groupKey =
      item.checkoutSessionId && item.providerId
        ? `session:${item.checkoutSessionId}:provider:${item.providerId}`
        : `single:${item.contractId}`;
    if (!groups.has(groupKey)) {
      groups.set(groupKey, []);
      order.push(groupKey);
    }
    groups.get(groupKey)!.push(item);
  }

  return order.map((key) => {
    const items = groups.get(key)!;
    return {
      key,
      primary: items[0],
      items,
      isGrouped: items.length > 1,
      bookingCodesLabel: items.map((i) => `#${i.bookingCode}`).join(' + '),
      contractIds: items.map((i) => i.contractId),
    };
  });
}

export function mergeContractDetailsForPreview(contracts: any[]) {
  if (!contracts || contracts.length === 0) return null;
  if (contracts.length === 1) return contracts[0];

  const primary = contracts[0] || {};
  const primarySnapshot = primary.snapshot || {};
  const allItems = contracts.flatMap((c) =>
    Array.isArray(c?.snapshot?.providerItems) ? c.snapshot.providerItems : [],
  );
  const mergedPhotographyPolicy =
    contracts.find((c) => c?.snapshot?.policies?.photographyPolicy)?.snapshot
      ?.policies?.photographyPolicy ||
    primarySnapshot.policies?.photographyPolicy;

  const hasPhoto = contracts.some(
    (c) =>
      c?.scope === 'PHOTOGRAPHY' ||
      c?.snapshot?.bookingType === 'PHOTOGRAPHY' ||
      c?.snapshot?.policies?.contractScope === 'PHOTOGRAPHY',
  );
  const hasAoDai = contracts.some(
    (c) =>
      c?.scope === 'AO_DAI_RENTAL' ||
      c?.snapshot?.bookingType === 'AODAI_RENTAL' ||
      (!c?.scope && c?.snapshot?.bookingType !== 'PHOTOGRAPHY'),
  );
  const mergedContractScope =
    hasPhoto && hasAoDai
      ? 'COMBO'
      : hasPhoto
        ? 'PHOTOGRAPHY'
        : primarySnapshot.policies?.contractScope;

  let sumSubTotal = 0;
  let sumDepositTotal = 0;
  let sumDiscountAmount = 0;
  let sumGrandTotal = 0;

  for (const c of contracts) {
    const snap = c?.snapshot || {};
    const summary = snap.pricing?.bookingSummary || {};
    const items = Array.isArray(snap.providerItems) ? snap.providerItems : [];

    const itemSubTotal = items.reduce(
      (sum: number, it: any) =>
        sum +
        (Number(it.unitPrice) || Number(it.rentalPrice) || 0) *
          (Number(it.quantity) || 1),
      0,
    );
    const itemDepositTotal = items.reduce(
      (sum: number, it: any) =>
        sum + (Number(it.depositAmount) || 0) * (Number(it.quantity) || 1),
      0,
    );

    const sub =
      Number(summary.subTotal) || Number(summary.rentalTotal) || itemSubTotal;
    const dep = Number(summary.depositTotal) || itemDepositTotal;
    const disc =
      Number(summary.discountAmount) ||
      Number(summary.voucherDiscountTotal) ||
      0;
    const grand = Number(summary.grandTotal) || Math.max(0, sub + dep - disc);

    sumSubTotal += sub;
    sumDepositTotal += dep;
    sumDiscountAmount += disc;
    sumGrandTotal += grand;
  }

  const bookingCodes = contracts
    .map((c) => c?.bookingCode || c?.snapshot?.booking?.bookingCode)
    .filter(Boolean)
    .join(', ');
  const contractCodes = contracts
    .map((c) => c?.contractCode)
    .filter(Boolean)
    .join(' • ');

  return {
    ...primary,
    contractCode: contractCodes || primary.contractCode,
    bookingCode: bookingCodes || primary.bookingCode,
    contentHash: contracts
      .map((c) => c?.contentHash)
      .filter(Boolean)
      .join(' | '),
    bookingFingerprint: contracts
      .map((c) => c?.bookingFingerprint)
      .filter(Boolean)
      .join(' | '),
    snapshot: {
      ...primarySnapshot,
      bookingType:
        mergedContractScope === 'COMBO'
          ? 'COMBO'
          : primarySnapshot.bookingType,
      booking: {
        ...(primarySnapshot.booking || {}),
        bookingCode: bookingCodes || primarySnapshot.booking?.bookingCode,
      },
      policies: {
        ...(primarySnapshot.policies || {}),
        ...(mergedContractScope ? { contractScope: mergedContractScope } : {}),
        ...(mergedPhotographyPolicy
          ? { photographyPolicy: mergedPhotographyPolicy }
          : {}),
      },
      providerItems: allItems,
      pricing: {
        ...(primarySnapshot.pricing || {}),
        bookingSummary: {
          ...(primarySnapshot.pricing?.bookingSummary || {}),
          subTotal: sumSubTotal,
          rentalTotal: sumSubTotal,
          depositTotal: sumDepositTotal,
          discountAmount: sumDiscountAmount,
          grandTotal: sumGrandTotal,
        },
      },
    },
  };
}
