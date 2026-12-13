import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, FileText, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { contractService } from '../../services/contractService';
import { translateError } from '../../utils/errorTranslator';
import { ContractDocumentPreview } from './ContractDocumentPreview';
import './ContractReviewModal.css';

type ReviewEntry = {
  bookingId: string;
  bookingCode?: string;
  contract: any;
  status?: string;
};

type ShopContractGroup = {
  key: string;
  providerName: string;
  entries: ReviewEntry[];
  status: 'ACCEPTED' | 'STALE_SNAPSHOT' | 'AWAITING_CUSTOMER';
  mergedContract: any;
  bookingIdsLabel: string;
  bookingCodeLabel: string;
};

interface Props {
  isOpen: boolean;
  bookings: Array<{ bookingId: string; bookingCode?: string }>;
  holdExpiresAt?: string;
  onClose: () => void;
  onHoldExpired?: () => void | Promise<void>;
  onAllAccepted: () => void | Promise<void>;
}

function resolveGroupStatus(entries: ReviewEntry[]): ShopContractGroup['status'] {
  if (entries.some((entry) => entry.status === 'STALE_SNAPSHOT')) {
    return 'STALE_SNAPSHOT';
  }
  if (entries.length > 0 && entries.every((entry) => entry.status === 'ACCEPTED')) {
    return 'ACCEPTED';
  }
  return 'AWAITING_CUSTOMER';
}

function buildMergedShopContract(entries: ReviewEntry[]) {
  if (entries.length === 1) {
    return entries[0].contract;
  }

  const primary = entries[0].contract || {};
  const primarySnapshot = primary.snapshot || {};
  const allItems = entries.flatMap((entry) =>
    Array.isArray(entry.contract?.snapshot?.providerItems)
      ? entry.contract.snapshot.providerItems
      : [],
  );
  const mergedPhotographyPolicy =
    entries.find((entry) => entry.contract?.snapshot?.policies?.photographyPolicy)?.contract
      ?.snapshot?.policies?.photographyPolicy || primarySnapshot.policies?.photographyPolicy;
  const hasPhotoEntry = entries.some(
    (entry) =>
      entry.contract?.scope === 'PHOTOGRAPHY' ||
      entry.contract?.snapshot?.bookingType === 'PHOTOGRAPHY' ||
      entry.contract?.snapshot?.policies?.contractScope === 'PHOTOGRAPHY',
  );
  const hasAoDaiEntry = entries.some(
    (entry) =>
      entry.contract?.scope === 'AO_DAI_RENTAL' ||
      entry.contract?.snapshot?.bookingType === 'AODAI_RENTAL' ||
      (!entry.contract?.scope && entry.contract?.snapshot?.bookingType !== 'PHOTOGRAPHY'),
  );
  const mergedContractScope =
    hasPhotoEntry && hasAoDaiEntry
      ? 'MIXED_SERVICE'
      : hasPhotoEntry
        ? 'PHOTOGRAPHY'
        : primarySnapshot.policies?.contractScope;

  let sumSubTotal = 0;
  let sumDepositTotal = 0;
  let sumDiscountAmount = 0;
  let sumGrandTotal = 0;

  for (const entry of entries) {
    const snap = entry.contract?.snapshot || {};
    const summary = snap.pricing?.bookingSummary || {};
    const items = Array.isArray(snap.providerItems) ? snap.providerItems : [];

    const itemSubTotal = items.reduce(
      (sum: number, it: any) => sum + (Number(it.unitPrice) || Number(it.rentalPrice) || 0) * (Number(it.quantity) || 1),
      0,
    );
    const itemDepositTotal = items.reduce(
      (sum: number, it: any) => sum + (Number(it.depositAmount) || 0) * (Number(it.quantity) || 1),
      0,
    );

    const sub = Number(summary.subTotal) || Number(summary.rentalTotal) || itemSubTotal;
    const dep = Number(summary.depositTotal) || itemDepositTotal;
    const disc = Number(summary.discountAmount) || Number(summary.voucherDiscountTotal) || 0;
    const grand = Number(summary.grandTotal) || Math.max(0, sub + dep - disc);

    sumSubTotal += sub;
    sumDepositTotal += dep;
    sumDiscountAmount += disc;
    sumGrandTotal += grand;
  }

  const bookingCodes = entries
    .map((entry) => entry.bookingCode || entry.contract?.snapshot?.booking?.bookingCode)
    .filter(Boolean)
    .join(', ');
  const contractCodes = entries
    .map((entry) => entry.contract?.contractCode)
    .filter(Boolean)
    .join(' • ');

  return {
    ...primary,
    contractCode: contractCodes || primary.contractCode,
    bookingCode: bookingCodes || primary.bookingCode,
    contentHash: entries
      .map((entry) => entry.contract?.contentHash)
      .filter(Boolean)
      .join(' | '),
    bookingFingerprint: entries
      .map((entry) => entry.contract?.bookingFingerprint)
      .filter(Boolean)
      .join(' | '),
    snapshot: {
      ...primarySnapshot,
      bookingType: primarySnapshot.bookingType,
      booking: {
        ...(primarySnapshot.booking || {}),
        bookingCode: bookingCodes || primarySnapshot.booking?.bookingCode,
      },
      policies: {
        ...(primarySnapshot.policies || {}),
        ...(mergedContractScope ? { contractScope: mergedContractScope } : {}),
        ...(mergedPhotographyPolicy ? { photographyPolicy: mergedPhotographyPolicy } : {}),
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

/**
 * Checkout-level contract review grouped by Shop (providerId).
 * Each operational schedule keeps its own independent Booking & DigitalContract
 * record for fulfillment, while the customer reviews and accepts all items of
 * the same shop in a single contract tab and pays once in one CheckoutSession.
 */
export const CheckoutContractsReviewModal: React.FC<Props> = ({
  isOpen,
  bookings,
  holdExpiresAt,
  onClose,
  onHoldExpired,
  onAllAccepted,
}) => {
  const [entries, setEntries] = useState<ReviewEntry[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [agreed, setAgreed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const expiredHoldHandledRef = useRef(false);

  const buildGroups = useCallback((rows: ReviewEntry[]): ShopContractGroup[] => {
    const map = new Map<string, ReviewEntry[]>();
    for (const row of rows) {
      const providerKey =
        row.contract?.providerId?.toString?.() ||
        row.contract?.snapshot?.providerId?.toString?.() ||
        row.contract?.provider?.businessName ||
        row.contract?.snapshot?.provider?.businessName ||
        row.bookingId;
      const list = map.get(providerKey) || [];
      list.push(row);
      map.set(providerKey, list);
    }

    return Array.from(map.entries()).map(([key, groupEntries]) => {
      const first = groupEntries[0];
      const providerName =
        first.contract?.snapshot?.provider?.businessName ||
        first.contract?.provider?.businessName ||
        first.bookingCode ||
        'Cửa hàng đối tác';
      const bookingCodeLabel = groupEntries
        .map((e) => e.bookingCode || e.contract?.snapshot?.booking?.bookingCode)
        .filter(Boolean)
        .join(', ');
      const bookingIdsLabel = groupEntries.map((e) => e.bookingId).join(', ');

      return {
        key,
        providerName,
        entries: groupEntries,
        status: resolveGroupStatus(groupEntries),
        mergedContract: buildMergedShopContract(groupEntries),
        bookingIdsLabel,
        bookingCodeLabel,
      };
    });
  }, []);

  const shopGroups = useMemo(() => buildGroups(entries), [buildGroups, entries]);

  const load = useCallback(async (): Promise<ReviewEntry[]> => {
    if (!bookings.length) return [];
    setLoading(true);
    setError(null);
    try {
      const readinessRows = await Promise.all(
        bookings.map(async (booking) => ({
          booking,
          readiness: await contractService.getBookingReadiness(booking.bookingId),
        })),
      );
      const blockerMessages = readinessRows.flatMap(({ readiness }) =>
        Array.isArray(readiness?.blockers) ? readiness.blockers : [],
      );
      const details = await Promise.all(
        readinessRows.flatMap(({ booking, readiness }) =>
          (readiness.providers || [])
            .filter((provider: any) => provider.contractId)
            .map(async (provider: any) => ({
              bookingId: booking.bookingId,
              bookingCode: booking.bookingCode,
              contract: await contractService.getContractDetail(provider.contractId),
              status: provider.status,
            })),
        ),
      );
      if (blockerMessages.length > 0 && details.length === 0) {
        const firstMsg = translateError(blockerMessages[0]) || blockerMessages[0];
        setError(`Không thể khởi tạo hợp đồng điện tử: ${firstMsg}`);
      } else if (blockerMessages.length > 0) {
        const firstMsg = translateError(blockerMessages[0]) || blockerMessages[0];
        setError(`Một số đơn hàng chưa thể khởi tạo hợp đồng: ${firstMsg}`);
      }
      setEntries(details);
      const grouped = buildGroups(details);
      setActiveIndex((current) => Math.min(current, Math.max(0, grouped.length - 1)));
      setAgreed(false);
      return details;
    } catch (cause: any) {
      setError(translateError(cause?.message) || 'Không thể tải các hợp đồng của lần checkout này.');
      return [];
    } finally {
      setLoading(false);
    }
  }, [bookings, buildGroups]);

  useEffect(() => {
    if (isOpen) void load();
  }, [isOpen, load]);

  useEffect(() => {
    if (!isOpen || !holdExpiresAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [isOpen, holdExpiresAt]);

  const holdSeconds = holdExpiresAt
    ? Math.max(0, Math.ceil((new Date(holdExpiresAt).getTime() - now) / 1_000))
    : null;
  const holdCountdown = holdSeconds === null
    ? null
    : `${String(Math.floor(holdSeconds / 60)).padStart(2, '0')}:${String(holdSeconds % 60).padStart(2, '0')}`;
  const isHoldExpired = holdSeconds === 0;

  useEffect(() => {
    if (!isHoldExpired || expiredHoldHandledRef.current) return;
    expiredHoldHandledRef.current = true;
    setError('Thời gian giữ chỗ đã hết. Hệ thống đang hủy giữ chỗ và mở lại giỏ hàng.');
    void onHoldExpired?.();
  }, [isHoldExpired, onHoldExpired]);

  const activeGroup = shopGroups[activeIndex];
  const allAccepted =
    shopGroups.length > 0 && shopGroups.every((group) => group.status === 'ACCEPTED');
  const acceptedCount = shopGroups.filter((group) => group.status === 'ACCEPTED').length;

  const acceptActive = async () => {
    if (isHoldExpired) {
      setError('Thời gian giữ chỗ đã hết. Vui lòng chọn lại lịch thuê.');
      return;
    }
    if (!activeGroup || !agreed) return;
    const pendingEntries = activeGroup.entries.filter((entry) => entry.status !== 'ACCEPTED');
    for (const entry of pendingEntries) {
      const c = entry.contract;
      if (!c?.contractId || !c?.versionId || !c?.contentHash || !c?.bookingFingerprint) {
        setError('Thiếu dữ liệu chứng thực của hợp đồng.');
        return;
      }
    }

    const previousIndex = activeIndex;
    setSubmitting(true);
    setError(null);
    try {
      for (const entry of pendingEntries) {
        const c = entry.contract;
        await contractService.submitConsent(c.contractId, {
          contractVersionId: c.versionId,
          action: 'ACCEPT',
          contentHash: c.contentHash,
          bookingFingerprint: c.bookingFingerprint,
          idempotencyKey: `checkout-consent-${c.contractId}-${c.versionId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        });
      }
      const updated = await load();
      const updatedGroups = buildGroups(updated);
      const nextAfter = updatedGroups.findIndex(
        (group, idx) => idx > previousIndex && group.status !== 'ACCEPTED',
      );
      const nextAny =
        nextAfter !== -1
          ? nextAfter
          : updatedGroups.findIndex((group) => group.status !== 'ACCEPTED');
      if (nextAny !== -1) {
        setActiveIndex(nextAny);
        setAgreed(false);
        if (previewScrollRef.current) previewScrollRef.current.scrollTop = 0;
      }
    } catch (cause: any) {
      setError(translateError(cause?.message) || 'Không thể ghi nhận chấp thuận hợp đồng.');
      await load();
    } finally {
      setSubmitting(false);
    }
  };

  const refreshActive = async () => {
    if (!activeGroup) return;
    setSubmitting(true);
    setError(null);
    try {
      const staleBookingIds = Array.from(
        new Set(
          activeGroup.entries
            .filter((entry) => entry.status === 'STALE_SNAPSHOT')
            .map((entry) => entry.bookingId),
        ),
      );
      const targets = staleBookingIds.length > 0
        ? staleBookingIds
        : activeGroup.entries.map((entry) => entry.bookingId);
      await Promise.all(targets.map((bId) => contractService.refreshContracts(bId)));
      await load();
    } catch (cause: any) {
      setError(translateError(cause?.message) || 'Không thể làm mới hợp đồng bị thay đổi.');
    } finally {
      setSubmitting(false);
    }
  };

  const statusLabel = (status?: string) =>
    status === 'ACCEPTED'
      ? 'Đã chấp thuận'
      : status === 'STALE_SNAPSHOT'
        ? 'Cần làm mới'
        : 'Chờ chấp thuận';

  if (!isOpen) return null;
  return (
    <div className="vh-contract-modal-overlay" data-testid="checkout-contract-review-modal">
      <div className="vh-contract-modal-container" style={{ maxWidth: 1120 }}>
        <div className="vh-contract-modal-header">
          <div className="vh-contract-modal-title">
            <ShieldCheck size={22} />
            <span>Xem xét hợp đồng điện tử theo cửa hàng</span>
          </div>
          <button
            type="button"
            className="vh-contract-modal-close-btn"
            aria-label="Đóng"
            onClick={onClose}
          >
            <X size={22} />
          </button>
        </div>
        <div style={{ padding: '12px 22px', borderBottom: '1px solid #e5e7eb', fontSize: 13 }}>
          Đã chấp thuận <strong>{acceptedCount}/{shopGroups.length}</strong> hợp đồng cửa hàng.
          Các trang phục cùng cửa hàng được gom chung để bạn ký 1 lần và thanh toán chung; mỗi lịch thuê vẫn giữ đơn vận hành riêng để shop giao/nhận đúng ngày.
          {holdCountdown && (
            <div style={{ marginTop: 8, color: holdSeconds === 0 ? '#b91c1c' : '#92400e', fontWeight: 700 }}>
              Thời gian giữ chỗ còn lại: {holdCountdown}. Hãy hoàn tất chấp thuận và thanh toán trước khi hết hạn.
            </div>
          )}
        </div>
        {error && <div style={{ margin: '14px 22px', color: '#b91c1c' }}>{error}</div>}
        {loading ? (
          <div style={{ padding: 32 }}>Đang tải hợp đồng…</div>
        ) : shopGroups.length === 0 ? (
          <div style={{ padding: 32 }}>Không có hợp đồng cần chấp thuận.</div>
        ) : (
          <>
            <div className="vh-contract-tabs-nav" style={{ padding: '10px 22px 0', overflowX: 'auto' }}>
              {shopGroups.map((group, index) => (
                <button
                  type="button"
                  key={group.key}
                  onClick={() => {
                    setActiveIndex(index);
                    setAgreed(false);
                    if (previewScrollRef.current) previewScrollRef.current.scrollTop = 0;
                  }}
                  className={`vh-contract-tab-btn ${index === activeIndex ? 'active' : ''}`}
                >
                  {group.status === 'ACCEPTED' ? (
                    <CheckCircle2 size={14} color="#16a34a" />
                  ) : (
                    <FileText size={14} />
                  )}
                  <span>
                    {group.providerName}
                    {group.entries.length > 1 ? ` (${group.entries.length} lịch thuê)` : ''} ·{' '}
                    {statusLabel(group.status)}
                  </span>
                </button>
              ))}
            </div>
            {activeGroup && (
              <div
                ref={previewScrollRef}
                style={{ maxHeight: '54vh', overflowY: 'auto', padding: '0 22px 16px' }}
              >
                <h3 style={{ margin: '10px 0' }}>
                  {activeGroup.providerName}
                  {activeGroup.entries.length > 1 && (
                    <span style={{ fontSize: 13, fontWeight: 500, color: '#64748b', marginLeft: 8 }}>
                      (Gồm {activeGroup.entries.length} đơn vận hành theo lịch: {activeGroup.bookingCodeLabel})
                    </span>
                  )}
                </h3>
                <ContractDocumentPreview
                  {...activeGroup.mergedContract}
                  bookingId={activeGroup.bookingIdsLabel}
                  bookingCode={activeGroup.bookingCodeLabel || activeGroup.mergedContract?.bookingCode}
                  providerStatus={activeGroup.status}
                />
              </div>
            )}
            <div
              className="vh-contract-modal-footer"
              style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}
            >
              <button type="button" className="vh-btn-cancel" onClick={onClose}>
                Hủy checkout
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {activeGroup?.status === 'STALE_SNAPSHOT' && (
                  <button
                    type="button"
                    className="vh-btn-secondary"
                    disabled={submitting}
                    onClick={() => void refreshActive()}
                  >
                    <RefreshCw size={16} /> Làm mới hợp đồng này
                  </button>
                )}
                {activeGroup?.status !== 'ACCEPTED' && activeGroup?.status !== 'STALE_SNAPSHOT' && (
                  <label style={{ fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={agreed}
                      disabled={isHoldExpired}
                      onChange={(event) => setAgreed(event.target.checked)}
                    />{' '}
                    Tôi đã đọc và đồng ý hợp đồng đang mở
                  </label>
                )}
                {activeGroup?.status !== 'ACCEPTED' && activeGroup?.status !== 'STALE_SNAPSHOT' && (
                  <button
                    type="button"
                    className="vh-btn-accept"
                    disabled={!agreed || submitting || isHoldExpired}
                    onClick={() => void acceptActive()}
                  >
                    <CheckCircle2 size={16} /> Chấp thuận hợp đồng này
                  </button>
                )}
                {allAccepted && (
                  <button
                    type="button"
                    className="vh-btn-accept"
                    disabled={submitting || isHoldExpired}
                    onClick={() => void onAllAccepted()}
                  >
                    Tiếp tục thanh toán
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
