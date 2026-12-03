import React, { useState, useEffect, useCallback } from 'react';
import {
  Search, Lock, Unlock, Eye
} from 'lucide-react';
import Swal from 'sweetalert2';
import { httpClient } from '../../../services/httpClient';
import { useToast } from '../../../components/feedback/Toast';
import { Modal } from '../../../components/common/Modal';
import { getSettlementStatusMeta } from '../../../utils/bookingStatus';

interface SettlementPolicySnapshot {
  policyCode: string;
  policyVersion: number;
  defaultCommissionRate: number;
  sameProviderComboCommissionRate: number;
  crossProviderComboCommissionRate: number;
  fixedPlatformFee: number;
  minCommissionAmount: number;
  appliedRateType: string;
}

interface SettlementItemSnapshot {
  bookingItemId: string;
  itemType: string;
  itemName?: string;
  serviceAmount: number;
  providerDiscountAmount: number;
  commissionBaseAmount: number;
  commissionRate: number;
  commissionAmount: number;
  allocatedPlatformFee: number;
  netAmount: number;
}

interface SettlementBooking {
  _id: string;
  bookingCode?: string;
  status?: string;
}

interface SettlementProvider {
  _id: string;
  businessName?: string;
  paymentAccounts?: Array<{
    bankName: string;
    bankCode?: string;
    accountNumber?: string;
    accountNumberMasked: string;
    accountHolder: string;
    isDefault: boolean;
  }>;
}

interface Settlement {
  _id: string;
  settlementCode: string;
  bookingId: SettlementBooking | string;
  providerId: SettlementProvider | string;
  grossAmount: number;
  commissionBaseAmount: number;
  commissionRate: number;
  commissionAmount: number;
  fixedPlatformFee: number;
  allocatedPlatformFee: number;
  netAmount: number;
  refundAmount: number;
  penaltyAmount: number;
  compensationAmount?: number;
  payableAmount: number;
  status: 'READY_TO_SETTLE' | 'ON_HOLD' | 'SETTLED' | 'CANCELLED';
  holdReason?: string;
  policySnapshot: SettlementPolicySnapshot;
  itemSnapshots: SettlementItemSnapshot[];
  payoutReference?: string;
  note?: string;
  settledAt?: string;
  createdAt: string;
}

interface SettlementSummaryBucket {
  amount: number;
  count: number;
}

interface SettlementSummary {
  pending: SettlementSummaryBucket;
  settled: SettlementSummaryBucket;
  held: SettlementSummaryBucket;
  cancelled: SettlementSummaryBucket;
  totalCount: number;
}

interface BulkPayoutRequest {
  _id: string;
  requestCode: string;
  providerId: SettlementProvider | string;
  settlementCount: number;
  totalAmount: number;
  bankSnapshot: {
    bankName: string;
    bankCode?: string | null;
    accountNumberMasked: string;
    accountHolder: string;
  };
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  note?: string | null;
  rejectionReason?: string | null;
  payoutReferences?: string[];
  createdAt: string;
}

const EMPTY_SUMMARY: SettlementSummary = {
  pending: { amount: 0, count: 0 },
  settled: { amount: 0, count: 0 },
  held: { amount: 0, count: 0 },
  cancelled: { amount: 0, count: 0 },
  totalCount: 0,
};

export const SettlementManagement: React.FC = () => {
  const toast = useToast();
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [selectedSettlement, setSelectedSettlement] = useState<Settlement | null>(null);

  // Filters
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [bookingIdDraft, setBookingIdDraft] = useState('');
  const [providerIdDraft, setProviderIdDraft] = useState('');
  const [fromDateDraft, setFromDateDraft] = useState('');
  const [toDateDraft, setToDateDraft] = useState('');
  const [appliedFilters, setAppliedFilters] = useState({ bookingId: '', providerId: '', fromDate: '', toDate: '' });
  const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });

  // Stats (global summary from backend across all pages & statuses)
  const [stats, setStats] = useState<SettlementSummary>(EMPTY_SUMMARY);
  const [payoutRequests, setPayoutRequests] = useState<BulkPayoutRequest[]>([]);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const [loadingRequests, setLoadingRequests] = useState(false);

  const fetchPayoutRequests = useCallback(async () => {
    setLoadingRequests(true);
    try {
      const res = await httpClient.get<{
        items?: BulkPayoutRequest[];
        pendingCount?: number;
      }>('/admin/settlements/payout-requests');
      setPayoutRequests(res.items || []);
      setPendingRequestCount(res.pendingCount ?? 0);
    } catch {
      // ignore silent error
    } finally {
      setLoadingRequests(false);
    }
  }, []);

  useEffect(() => {
    void fetchPayoutRequests();
  }, [fetchPayoutRequests]);

  const fetchSettlements = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(pagination.page),
        limit: String(pagination.limit),
      });
      if (statusFilter !== 'ALL' && statusFilter !== 'PAYOUT_REQUESTS') {
        params.set('status', statusFilter);
      }
      Object.entries(appliedFilters).forEach(([key, value]) => {
        if (value) params.set(key, value);
      });
      const res = await httpClient.get<{
        items: Settlement[];
        pagination: typeof pagination;
        summary?: SettlementSummary;
      }>(`/admin/settlements?${params.toString()}`);
      const items = res.items || [];
      setSettlements(items);
      setPagination(res.pagination);

      if (res.summary) {
        setStats(res.summary);
      } else {
        const sumByStatus = (target: Settlement['status']) => {
          const matched = items.filter((s) => s.status === target);
          return {
            amount: matched.reduce(
              (sum, s) =>
                sum +
                (target === 'CANCELLED'
                  ? (s.netAmount ?? s.payableAmount ?? 0)
                  : (s.payableAmount ?? 0)),
              0,
            ),
            count: matched.length,
          };
        };
        const pending = sumByStatus('READY_TO_SETTLE');
        const settled = sumByStatus('SETTLED');
        const held = sumByStatus('ON_HOLD');
        const cancelled = sumByStatus('CANCELLED');
        setStats({
          pending,
          settled,
          held,
          cancelled,
          totalCount: pending.count + settled.count + held.count + cancelled.count,
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Không thể tải danh sách quyết toán';
      setError(message);
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }, [appliedFilters, pagination.limit, pagination.page, statusFilter, toast]);

  useEffect(() => {
    void fetchSettlements();
  }, [fetchSettlements]);

  const handleHoldSettlement = async (id: string) => {
    const { value: reason } = await Swal.fire({
      title: 'Tạm giữ quyết toán?',
      input: 'textarea',
      inputLabel: 'Lý do tạm giữ tiền ký quỹ *',
      inputPlaceholder: 'Ví dụ: Đang giải quyết tranh chấp hư hỏng đồ / Khách hàng khiếu nại...',
      inputAttributes: { required: 'true' },
      showCancelButton: true,
      confirmButtonColor: '#4A0E17',
      confirmButtonText: 'Xác nhận giữ quỹ',
      cancelButtonText: 'Quay lại',
      background: 'white'
    });

    if (reason) {
      setActionId(id);
      try {
        await httpClient.patch(`/admin/settlements/${id}/hold`, { reason: reason.trim() });
        toast.success('Đã tạm giữ quyết toán giao dịch này');
        await fetchSettlements();
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : 'Lỗi tạm giữ quỹ');
      } finally {
        setActionId(null);
      }
    }
  };

  const handleReleaseSettlement = async (id: string) => {
    const { value: reason } = await Swal.fire({
      title: 'Giải phóng quyết toán?',
      input: 'textarea',
      inputLabel: 'Lý do giải phóng quyết toán *',
      inputPlaceholder: 'Ví dụ: Tranh chấp đã được xử lý / Đã đối soát xong...',
      inputAttributes: { required: 'true' },
      showCancelButton: true,
      confirmButtonColor: '#706E3B',
      confirmButtonText: 'Xác nhận giải phóng',
      cancelButtonText: 'Quay lại',
      background: 'white'
    });

    if (reason) {
      setActionId(id);
      try {
        await httpClient.patch(`/admin/settlements/${id}/release`, { reason: reason.trim() });
        toast.success('Giao dịch đã được đưa về trạng thái sẵn sàng quyết toán');
        await fetchSettlements();
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : 'Lỗi giải phóng quỹ');
      } finally {
        setActionId(null);
      }
    }
  };

  const handleApproveBulkRequest = async (req: BulkPayoutRequest) => {
    const confirm = await Swal.fire({
      title: 'Duyệt & Auto-Payout toàn bộ?',
      html: `
        <div style="text-align: left; font-size: 13.5px;">
          <p>Hệ thống sẽ tự động chuyển khoản <strong>${req.totalAmount.toLocaleString('vi-VN')}đ</strong> cho <strong>${req.settlementCount} đơn</strong> của đối tác:</p>
          <div style="background: #FAF6F0; border: 1px solid #E2D9CB; border-radius: 8px; padding: 10px 12px; margin-top: 8px;">
            <div>Ngân hàng: <strong>${req.bankSnapshot.bankCode ? `[${req.bankSnapshot.bankCode}] ` : ''}${req.bankSnapshot.bankName}</strong></div>
            <div>STK: <strong>${req.bankSnapshot.accountNumberMasked}</strong></div>
            <div>Chủ TK: <strong>${req.bankSnapshot.accountHolder}</strong></div>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonColor: '#706E3B',
      confirmButtonText: 'Duyệt & Auto-Payout ngay',
      cancelButtonText: 'Hủy',
    });

    if (!confirm.isConfirmed) return;
    setActionId(req._id);
    try {
      const res = await httpClient.post<{ settledCount?: number }>(
        `/admin/settlements/payout-requests/${req._id}/approve`,
        {},
      );
      toast.success(`Đã duyệt và Auto-Payout thành công ${res?.settledCount ?? req.settlementCount} đơn!`);
      await Promise.all([fetchPayoutRequests(), fetchSettlements()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Duyệt yêu cầu thất bại');
    } finally {
      setActionId(null);
    }
  };

  const handleRunWeeklyAutoPayout = async () => {
    const confirm = await Swal.fire({
      title: 'Chạy Auto-Payout hàng tuần ngay?',
      text: 'Hệ thống sẽ tự động giải ngân tất cả các phiếu Chờ quyết toán của các Nhà cung cấp đã liên kết STK ngân hàng.',
      showCancelButton: true,
      confirmButtonColor: '#706E3B',
      confirmButtonText: 'Chạy ngay',
      cancelButtonText: 'Hủy',
    });
    if (!confirm.isConfirmed) return;
    setActionId('weekly-auto-payout');
    try {
      const res = await httpClient.post<{
        totalEligible: number;
        succeededCount: number;
        skippedOrFailedCount: number;
      }>('/admin/settlements/run-weekly-auto-payout', {});
      toast.success(
        `Đã giải ngân ${res.succeededCount}/${res.totalEligible} phiếu (${res.skippedOrFailedCount} phiếu bỏ qua do chưa có STK hoặc lỗi).`,
      );
      await Promise.all([fetchSettlements(), fetchPayoutRequests()]);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Chạy Auto-Payout tuần thất bại');
    } finally {
      setActionId(null);
    }
  };

  const handleRejectBulkRequest = async (req: BulkPayoutRequest) => {
    const { value: reason } = await Swal.fire({
      title: 'Từ chối yêu cầu quyết toán?',
      input: 'textarea',
      inputLabel: 'Lý do từ chối',
      inputPlaceholder: 'Nhập lý do từ chối gửi cho nhà cung cấp...',
      showCancelButton: true,
      confirmButtonColor: '#991B1B',
      confirmButtonText: 'Từ chối',
      cancelButtonText: 'Hủy',
    });
    if (reason === undefined) return;
    setActionId(req._id);
    try {
      await httpClient.post(`/admin/settlements/payout-requests/${req._id}/reject`, {
        reason: reason || 'Admin từ chối yêu cầu quyết toán',
      });
      toast.success('Đã từ chối yêu cầu quyết toán.');
      await fetchPayoutRequests();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Không thể từ chối yêu cầu');
    } finally {
      setActionId(null);
    }
  };

  const handleMarkSettled = async (
    id: string,
    payableAmount: number,
    defaultAccount?: NonNullable<SettlementProvider['paymentAccounts']>[number],
  ) => {
    const hasBank = Boolean(
      defaultAccount?.bankName &&
        (defaultAccount?.accountNumber || defaultAccount?.accountNumberMasked),
    );

    const bankHtml = hasBank
      ? `
        <div style="background: #FAF6F0; border: 1px solid #E2D9CB; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; font-size: 13px;">
          <div style="font-weight: 700; color: #460D1D; margin-bottom: 4px;">Thông tin nhận giải ngân tự động:</div>
          <div>Ngân hàng: <strong>${defaultAccount?.bankCode ? `[${defaultAccount.bankCode}] ` : ''}${defaultAccount?.bankName}</strong></div>
          <div>Số tài khoản: <strong>${defaultAccount?.accountNumber || defaultAccount?.accountNumberMasked}</strong></div>
          <div>Chủ tài khoản: <strong>${defaultAccount?.accountHolder}</strong></div>
        </div>
      `
      : `
        <div style="background: #FFFBEB; border: 1px dashed #F59E0B; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; font-size: 12.5px; color: #92400E;">
          Nhà cung cấp chưa cập nhật STK ngân hàng nên chưa thể chạy <strong>Auto-Payout</strong>. Bạn chỉ có thể nhập mã tham chiếu thủ công nếu đã chuyển khoản ngoài.
        </div>
      `;

    const { value: formValues } = await Swal.fire({
      title: hasBank ? 'Tự động Payout cho Đối tác?' : 'Xác nhận Đã quyết toán?',
      html: `
        <div style="text-align: left; font-size: 13.5px; font-family: inherit;">
          <p style="margin-bottom: 10px;">Số tiền giải ngân: <strong>${payableAmount.toLocaleString()}đ</strong></p>
          ${bankHtml}
          <div style="margin-bottom: 12px;">
            <label style="font-weight: 700; display: block; margin-bottom: 4px; color: #7A7A7A;">
              MÃ THAM CHIẾU NGÂN HÀNG ${hasBank ? '(Để trống để Auto-Payout tự sinh mã)' : '*'}
            </label>
            <input id="swal-ref" class="swal2-input" style="width: 100%; margin: 0; box-sizing: border-box; height: 38px; font-size: 13px;" placeholder="${hasBank ? 'Để trống nếu dùng Auto-Payout' : 'Ví dụ: CTG182938192'}">
          </div>
          <div>
            <label style="font-weight: 700; display: block; margin-bottom: 4px; color: #7A7A7A;">GHI CHÚ QUYẾT TOÁN</label>
            <textarea id="swal-note" class="swal2-textarea" style="width: 100%; margin: 0; box-sizing: border-box; height: 60px; font-size: 13px; font-family: inherit;" placeholder="Nhập ghi chú chi tiết nếu có..."></textarea>
          </div>
        </div>
      `,
      showCancelButton: true,
      confirmButtonColor: '#706E3B',
      confirmButtonText: hasBank ? 'Auto-Payout ngay' : 'Xác nhận hoàn tất',
      cancelButtonText: 'Hủy bỏ',
      background: 'white',
      preConfirm: () => {
        const ref = (document.getElementById('swal-ref') as HTMLInputElement).value.trim();
        const note = (document.getElementById('swal-note') as HTMLTextAreaElement).value.trim();
        if (!hasBank && !ref) {
          Swal.showValidationMessage('Vui lòng nhập mã tham chiếu ngân hàng!');
          return false;
        }
        return { payoutReference: ref, note };
      },
    });

    if (formValues) {
      setActionId(id);
      try {
        if (hasBank && !formValues.payoutReference) {
          const res = await httpClient.post<{
            transfer?: { transactionReference?: string; bankName?: string; accountNumberMasked?: string };
          }>(`/admin/settlements/${id}/auto-payout`, {
            note: formValues.note || undefined,
          });
          toast.success(
            `Auto-Payout thành công! Mã GD: ${res?.transfer?.transactionReference || 'OK'}`,
          );
        } else {
          await httpClient.patch(`/admin/settlements/${id}/mark-settled`, formValues);
          toast.success('Đã xác nhận thanh toán quyết toán thành công!');
        }
        await fetchSettlements();
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : 'Xác nhận quyết toán thất bại');
      } finally {
        setActionId(null);
      }
    }
  };

  const handleViewSettlement = async (id: string) => {
    setActionId(id);
    try {
      const settlement = await httpClient.get<Settlement>(`/admin/settlements/${id}`);
      setSelectedSettlement(settlement);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Không thể tải chi tiết quyết toán');
    } finally {
      setActionId(null);
    }
  };

  const handleRegenerateByBooking = async () => {
    const { value } = await Swal.fire({
      title: 'Tạo lại quyết toán theo booking',
      html: '<input id="regenerate-booking-id" class="swal2-input" placeholder="Booking ObjectId"><textarea id="regenerate-reason" class="swal2-textarea" placeholder="Lý do tạo lại"></textarea>',
      showCancelButton: true,
      confirmButtonText: 'Tạo lại',
      cancelButtonText: 'Hủy',
      confirmButtonColor: '#4A0E17',
      preConfirm: () => {
        const bookingId = (document.getElementById('regenerate-booking-id') as HTMLInputElement).value.trim();
        const reason = (document.getElementById('regenerate-reason') as HTMLTextAreaElement).value.trim();
        if (!/^[a-f\d]{24}$/i.test(bookingId)) {
          Swal.showValidationMessage('Booking ID phải là MongoDB ObjectId hợp lệ');
          return false;
        }
        if (!reason) {
          Swal.showValidationMessage('Vui lòng nhập lý do tạo lại');
          return false;
        }
        return { bookingId, reason };
      },
    });

    if (!value) return;
    setActionId('regenerate');
    try {
      await httpClient.post(`/admin/settlements/booking/${value.bookingId}/regenerate`, { reason: value.reason });
      toast.success('Đã tạo lại quyết toán cho booking');
      await fetchSettlements();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Không thể tạo lại quyết toán');
    } finally {
      setActionId(null);
    }
  };

  const getFilteredSettlements = () => {
    let list = settlements;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter(s =>
        s.settlementCode.toLowerCase().includes(q) ||
        bookingLabel(s.bookingId).toLowerCase().includes(q) ||
        providerLabel(s.providerId).toLowerCase().includes(q)
      );
    }

    return list;
  };

  const hasContextFilters = Boolean(
    appliedFilters.bookingId ||
      appliedFilters.providerId ||
      appliedFilters.fromDate ||
      appliedFilters.toDate,
  );
  const summaryScopeLabel = hasContextFilters ? 'Theo bộ lọc hiện tại' : 'Toàn bộ hệ thống';

  const applyFilters = () => {
    setPagination((current) => ({ ...current, page: 1 }));
    setAppliedFilters({
      bookingId: bookingIdDraft.trim(),
      providerId: providerIdDraft.trim(),
      fromDate: fromDateDraft ? `${fromDateDraft}T00:00:00.000Z` : '',
      toDate: toDateDraft ? `${toDateDraft}T23:59:59.999Z` : '',
    });
  };

  const clearFilters = () => {
    setBookingIdDraft('');
    setProviderIdDraft('');
    setFromDateDraft('');
    setToDateDraft('');
    setPagination((current) => ({ ...current, page: 1 }));
    setAppliedFilters({ bookingId: '', providerId: '', fromDate: '', toDate: '' });
  };

  const selectStatusTab = (status: string) => {
    setStatusFilter(status);
    setPagination((current) => ({ ...current, page: 1 }));
  };

  const formatMoney = (value: number) => `${(value || 0).toLocaleString('vi-VN')}đ`;
  const bookingLabel = (booking: Settlement['bookingId']) =>
    typeof booking === 'string' ? `BK-${booking.slice(-6).toUpperCase()}` : booking.bookingCode || `BK-${booking._id.slice(-6).toUpperCase()}`;
  const providerLabel = (provider: Settlement['providerId']) =>
    typeof provider === 'string' ? provider : provider.businessName || provider._id;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>

      {/* Metric Cards Row */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '20px' }}>
        <div
          role="button"
          tabIndex={0}
          onClick={() => selectStatusTab(statusFilter === 'READY_TO_SETTLE' ? 'ALL' : 'READY_TO_SETTLE')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectStatusTab(statusFilter === 'READY_TO_SETTLE' ? 'ALL' : 'READY_TO_SETTLE');
            }
          }}
          style={{
            backgroundColor: 'white',
            borderRadius: '12px',
            border: statusFilter === 'READY_TO_SETTLE' ? '1.5px solid #B89047' : '1px solid #E8E2D5',
            padding: '20px',
            boxShadow: '0 2px 4px rgba(0,0,0,0.01)',
            cursor: 'pointer',
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: 700, color: '#7A7A7A', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Chờ quyết toán</div>
          <div style={{ fontSize: '22px', fontWeight: 800, marginTop: '6px', color: '#B89047' }}>{stats.pending.amount.toLocaleString('vi-VN')}đ</div>
          <div style={{ fontSize: '11px', color: '#7A7A7A', marginTop: '4px' }}>{stats.pending.count.toLocaleString('vi-VN')} phiếu · {summaryScopeLabel}</div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => selectStatusTab(statusFilter === 'SETTLED' ? 'ALL' : 'SETTLED')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectStatusTab(statusFilter === 'SETTLED' ? 'ALL' : 'SETTLED');
            }
          }}
          style={{
            backgroundColor: 'white',
            borderRadius: '12px',
            border: statusFilter === 'SETTLED' ? '1.5px solid #166534' : '1px solid #E8E2D5',
            padding: '20px',
            boxShadow: '0 2px 4px rgba(0,0,0,0.01)',
            cursor: 'pointer',
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: 700, color: '#7A7A7A', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Đã giải ngân</div>
          <div style={{ fontSize: '22px', fontWeight: 800, marginTop: '6px', color: '#166534' }}>{stats.settled.amount.toLocaleString('vi-VN')}đ</div>
          <div style={{ fontSize: '11px', color: '#706E3B', marginTop: '4px', fontWeight: 600 }}>{stats.settled.count.toLocaleString('vi-VN')} phiếu · {summaryScopeLabel}</div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => selectStatusTab(statusFilter === 'ON_HOLD' ? 'ALL' : 'ON_HOLD')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectStatusTab(statusFilter === 'ON_HOLD' ? 'ALL' : 'ON_HOLD');
            }
          }}
          style={{
            backgroundColor: 'white',
            borderRadius: '12px',
            border: statusFilter === 'ON_HOLD' ? '1.5px solid #4A0E17' : '1px solid #E8E2D5',
            padding: '20px',
            boxShadow: '0 2px 4px rgba(0,0,0,0.01)',
            cursor: 'pointer',
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: 700, color: '#7A7A7A', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Đang tạm giữ</div>
          <div style={{ fontSize: '22px', fontWeight: 800, marginTop: '6px', color: '#4A0E17' }}>{stats.held.amount.toLocaleString('vi-VN')}đ</div>
          <div style={{ fontSize: '11px', color: '#991B1B', marginTop: '4px', fontWeight: 600 }}>{stats.held.count.toLocaleString('vi-VN')} phiếu · {summaryScopeLabel}</div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => selectStatusTab(statusFilter === 'CANCELLED' ? 'ALL' : 'CANCELLED')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectStatusTab(statusFilter === 'CANCELLED' ? 'ALL' : 'CANCELLED');
            }
          }}
          style={{
            backgroundColor: 'white',
            borderRadius: '12px',
            border: statusFilter === 'CANCELLED' ? '1.5px solid #2B6CB0' : '1px solid #E8E2D5',
            padding: '20px',
            boxShadow: '0 2px 4px rgba(0,0,0,0.01)',
            cursor: 'pointer',
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: 700, color: '#7A7A7A', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Đã hủy quyết toán</div>
          <div style={{ fontSize: '22px', fontWeight: 800, marginTop: '6px', color: '#2B6CB0' }}>{stats.cancelled.amount.toLocaleString('vi-VN')}đ</div>
          <div style={{ fontSize: '11px', color: '#7A7A7A', marginTop: '4px' }}>{stats.cancelled.count.toLocaleString('vi-VN')} phiếu · {summaryScopeLabel}</div>
        </div>
      </div>

      {/* Action Toolbar */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        gap: '16px',
        flexWrap: 'wrap',
        backgroundColor: 'white',
        padding: '16px 20px',
        borderRadius: '8px',
        border: '1px solid #E8E2D5'
      }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { id: 'ALL', label: 'TẤT CẢ', count: stats.totalCount },
              { id: 'READY_TO_SETTLE', label: 'CHỜ PAYOUT', count: stats.pending.count },
              { id: 'ON_HOLD', label: 'TẠM GIỮ', count: stats.held.count },
              { id: 'SETTLED', label: 'ĐÃ TRẢ TIỀN', count: stats.settled.count },
              { id: 'CANCELLED', label: 'ĐÃ HỦY', count: stats.cancelled.count },
              { id: 'PAYOUT_REQUESTS', label: 'YÊU CẦU QUYẾT TOÁN', count: pendingRequestCount },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => selectStatusTab(tab.id)}
                style={{
                  padding: '7px 14px',
                  border: tab.id === 'PAYOUT_REQUESTS' && statusFilter !== tab.id ? '1px solid #C29B56' : '1px solid #E8E2D5',
                  borderRadius: '6px',
                  fontSize: '11.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  backgroundColor: statusFilter === tab.id ? '#4A0E17' : tab.id === 'PAYOUT_REQUESTS' && pendingRequestCount > 0 ? '#FFFBEB' : 'white',
                  color: statusFilter === tab.id ? 'white' : tab.id === 'PAYOUT_REQUESTS' && pendingRequestCount > 0 ? '#B45309' : '#2A2A2A',
                  transition: 'all 0.15s'
                }}
              >
                {tab.label} ({tab.count})
              </button>
            ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '11.5px', color: '#5F5A52', backgroundColor: '#FAF6F0', padding: '6px 10px', borderRadius: '6px', border: '1px solid #E8E2D5', fontWeight: 600 }}>
            Lịch Auto-Payout: 09:00 Thứ 2 hàng tuần
          </span>
          <button
            onClick={() => void handleRunWeeklyAutoPayout()}
            disabled={actionId === 'weekly-auto-payout'}
            style={{
              padding: '7px 14px',
              border: 'none',
              borderRadius: '6px',
              fontSize: '11.5px',
              fontWeight: 700,
              cursor: actionId === 'weekly-auto-payout' ? 'wait' : 'pointer',
              backgroundColor: '#706E3B',
              color: 'white',
              whiteSpace: 'nowrap',
            }}
            title="Chạy ngay tác vụ tự động quyết toán hàng tuần"
          >
            {actionId === 'weekly-auto-payout' ? 'Đang chạy...' : 'Chạy Auto-Payout tuần'}
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 2fr) repeat(2, minmax(150px, 1fr)) auto', gap: '12px', padding: '16px 20px', backgroundColor: 'white', border: '1px solid #E8E2D5', borderRadius: '8px', alignItems: 'end' }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '11px', fontWeight: 700, color: '#5F5A52' }}>
          TÌM KIẾM TRONG TRANG
          <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #D9D1C4', borderRadius: '6px', padding: '0 10px', backgroundColor: '#FAF6F0', height: '36px' }}>
            <Search size={15} color="#7A7A7A" />
            <input
              type="text"
              placeholder="Tìm theo mã quyết toán, mã booking, nhà cung cấp..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ border: 'none', background: 'none', padding: '6px 10px', fontSize: '13px', width: '100%', outline: 'none' }}
            />
          </div>
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '11px', fontWeight: 700, color: '#5F5A52' }}>
          TỪ NGÀY
          <input type="date" value={fromDateDraft} onChange={(event) => setFromDateDraft(event.target.value)} style={{ padding: '8px 10px', border: '1px solid #D9D1C4', borderRadius: '6px' }} />
        </label>
        <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '11px', fontWeight: 700, color: '#5F5A52' }}>
          ĐẾN NGÀY
          <input type="date" value={toDateDraft} onChange={(event) => setToDateDraft(event.target.value)} style={{ padding: '8px 10px', border: '1px solid #D9D1C4', borderRadius: '6px' }} />
        </label>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button onClick={applyFilters} style={{ padding: '9px 18px', border: 'none', borderRadius: '6px', backgroundColor: '#4A0E17', color: 'white', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>Lọc dữ liệu</button>
          {(hasContextFilters || searchQuery || bookingIdDraft || providerIdDraft || fromDateDraft || toDateDraft) && (
            <button onClick={() => { setSearchQuery(''); clearFilters(); }} style={{ padding: '9px 12px', border: '1px solid #D9D1C4', borderRadius: '6px', backgroundColor: '#FAF6F0', color: '#5F5A52', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>Xóa lọc</button>
          )}
          <button disabled={actionId === 'regenerate'} onClick={() => void handleRegenerateByBooking()} style={{ padding: '9px 14px', border: '1px solid #706E3B', borderRadius: '6px', backgroundColor: 'white', color: '#706E3B', fontWeight: 700, cursor: actionId === 'regenerate' ? 'wait' : 'pointer', whiteSpace: 'nowrap' }}>Tạo lại</button>
        </div>
      </div>

      {statusFilter === 'PAYOUT_REQUESTS' ? (
        <div style={{ backgroundColor: 'white', borderRadius: '12px', border: '1px solid #E8E2D5', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ backgroundColor: '#FAF6F0', borderBottom: '1px solid #E8E2D5' }}>
                <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>MÃ YÊU CẦU</th>
                <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>NHÀ CUNG CẤP & STK</th>
                <th style={{ padding: '14px 20px', textAlign: 'center', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>SỐ ĐƠN</th>
                <th style={{ padding: '14px 20px', textAlign: 'right', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>TỔNG TIỀN YÊU CẦU</th>
                <th style={{ padding: '14px 20px', textAlign: 'center', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>TRẠNG THÁI</th>
                <th style={{ padding: '14px 20px', textAlign: 'center', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>THAO TÁC</th>
              </tr>
            </thead>
            <tbody>
              {loadingRequests ? (
                <tr>
                  <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: '#7A7A7A', fontStyle: 'italic' }}>
                    Đang tải danh sách yêu cầu quyết toán...
                  </td>
                </tr>
              ) : payoutRequests.filter((r) => !searchQuery.trim() || r.requestCode.toLowerCase().includes(searchQuery.toLowerCase()) || providerLabel(r.providerId).toLowerCase().includes(searchQuery.toLowerCase())).length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ padding: '40px', textAlign: 'center', color: '#7A7A7A' }}>
                    Chưa có yêu cầu quyết toán toàn bộ nào từ nhà cung cấp.
                  </td>
                </tr>
              ) : (
                payoutRequests
                  .filter((r) => !searchQuery.trim() || r.requestCode.toLowerCase().includes(searchQuery.toLowerCase()) || providerLabel(r.providerId).toLowerCase().includes(searchQuery.toLowerCase()))
                  .map((req) => (
                    <tr key={req._id} style={{ borderBottom: '1px solid #FAF6F0' }}>
                      <td style={{ padding: '16px 20px', fontWeight: 700, color: '#4A0E17' }}>
                        <div>{req.requestCode}</div>
                        <div style={{ fontSize: '11px', color: '#7A7A7A', fontWeight: 500 }}>
                          {new Date(req.createdAt).toLocaleString('vi-VN')}
                        </div>
                      </td>
                      <td style={{ padding: '16px 20px' }}>
                        <div style={{ fontWeight: 600 }}>{providerLabel(req.providerId)}</div>
                        <div style={{ fontSize: '11.5px', color: '#2D6A4F' }}>
                          {req.bankSnapshot.bankCode ? `[${req.bankSnapshot.bankCode}] ` : ''}
                          {req.bankSnapshot.bankName} • {req.bankSnapshot.accountNumberMasked}
                        </div>
                        <div style={{ fontSize: '11px', color: '#7A7A7A' }}>
                          Chủ TK: {req.bankSnapshot.accountHolder}
                        </div>
                      </td>
                      <td style={{ padding: '16px 20px', textAlign: 'center', fontWeight: 700 }}>
                        {req.settlementCount} đơn
                      </td>
                      <td style={{ padding: '16px 20px', textAlign: 'right', fontWeight: 800, color: '#2D6A4F' }}>
                        {req.totalAmount.toLocaleString('vi-VN')}đ
                      </td>
                      <td style={{ padding: '16px 20px', textAlign: 'center' }}>
                        <span
                          style={{
                            padding: '4px 10px',
                            borderRadius: '999px',
                            fontSize: '11px',
                            fontWeight: 700,
                            backgroundColor: req.status === 'APPROVED' ? '#ECFDF5' : req.status === 'REJECTED' ? '#FEF2F2' : '#FFFBEB',
                            color: req.status === 'APPROVED' ? '#047857' : req.status === 'REJECTED' ? '#991B1B' : '#B45309',
                          }}
                        >
                          {req.status === 'APPROVED' ? 'Đã duyệt & giải ngân' : req.status === 'REJECTED' ? 'Đã từ chối' : 'Chờ duyệt'}
                        </span>
                      </td>
                      <td style={{ padding: '16px 20px', textAlign: 'center' }}>
                        {req.status === 'PENDING' ? (
                          <div style={{ display: 'inline-flex', gap: '6px' }}>
                            <button
                              onClick={() => void handleApproveBulkRequest(req)}
                              disabled={actionId === req._id}
                              style={{ padding: '6px 12px', border: 'none', borderRadius: '6px', backgroundColor: '#706E3B', color: 'white', fontWeight: 700, fontSize: '11.5px', cursor: 'pointer' }}
                            >
                              {actionId === req._id ? 'Đang xử lý...' : 'Duyệt & Auto-Payout'}
                            </button>
                            <button
                              onClick={() => void handleRejectBulkRequest(req)}
                              disabled={actionId === req._id}
                              style={{ padding: '6px 10px', border: '1px solid #FCA5A5', borderRadius: '6px', backgroundColor: '#FEF2F2', color: '#991B1B', fontWeight: 700, fontSize: '11.5px', cursor: 'pointer' }}
                            >
                              Từ chối
                            </button>
                          </div>
                        ) : (
                          <span style={{ fontSize: '11.5px', color: '#7A7A7A' }}>
                            {req.status === 'APPROVED'
                              ? `${req.payoutReferences?.length || req.settlementCount} GD`
                              : req.rejectionReason || 'Đã xử lý'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
      <div style={{ backgroundColor: 'white', borderRadius: '12px', border: '1px solid #E8E2D5', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ backgroundColor: '#FAF6F0', borderBottom: '1px solid #E8E2D5' }}>
                <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>MÃ QUYẾT TOÁN</th>
                <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>ĐƠN HÀNG</th>
                <th style={{ padding: '14px 20px', textAlign: 'left', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>NHÀ CUNG CẤP</th>
                <th style={{ padding: '14px 20px', textAlign: 'right', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>TỔNG TIỀN</th>
                <th style={{ padding: '14px 20px', textAlign: 'right', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>HOA HỒNG</th>
                <th style={{ padding: '14px 20px', textAlign: 'right', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>SỐ TIỀN QUYẾT TOÁN</th>
                <th style={{ padding: '14px 20px', textAlign: 'center', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>TRẠNG THÁI</th>
                <th style={{ padding: '14px 20px', textAlign: 'center', fontWeight: 700, color: '#7A7A7A', fontSize: '11px' }}>THAO TÁC</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} style={{ padding: '40px', textAlign: 'center', color: '#7A7A7A', fontStyle: 'italic' }}>Đang tải danh sách quyết toán...</td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={8} style={{ padding: '40px', textAlign: 'center', color: '#991B1B' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
                      <span>{error}</span>
                      <button onClick={() => void fetchSettlements()} style={{ padding: '7px 14px', border: '1px solid #4A0E17', borderRadius: '6px', background: 'white', color: '#4A0E17', cursor: 'pointer', fontWeight: 700 }}>Thử lại</button>
                    </div>
                  </td>
                </tr>
              ) : getFilteredSettlements().length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ padding: '40px', textAlign: 'center', color: '#7A7A7A', fontStyle: 'italic' }}>Không có giao dịch quyết toán nào phù hợp</td>
                </tr>
              ) : (
                getFilteredSettlements().map((s) => {
                  const bCode = bookingLabel(s.bookingId);
                  const provider = typeof s.providerId === 'string' ? null : s.providerId;
                  const defaultAccount = provider?.paymentAccounts?.find((account) => account.isDefault) || provider?.paymentAccounts?.[0];

                  return (
                    <tr key={s._id} style={{ borderBottom: '1px solid #FAF6F0' }}>
                      <td style={{ padding: '16px 20px', fontWeight: 700 }}>{s.settlementCode}</td>
                      <td style={{ padding: '16px 20px', color: '#4A0E17', fontWeight: 600 }}>{bCode}</td>
                      <td style={{ padding: '16px 20px' }}>
                        <div style={{ fontWeight: 600 }}>{providerLabel(s.providerId)}</div>
                        <span style={{ fontSize: '11px', color: defaultAccount ? '#2D6A4F' : '#7A7A7A' }}>
                          {defaultAccount
                            ? `STK: ${defaultAccount.bankCode || defaultAccount.bankName} • ${defaultAccount.accountNumberMasked}`
                            : 'STK: Chưa cập nhật'}
                        </span>
                      </td>
                      <td style={{ padding: '16px 20px', textAlign: 'right', fontWeight: 600 }}>{(s.grossAmount ?? 0).toLocaleString()}đ</td>
                      <td style={{ padding: '16px 20px', textAlign: 'right', color: '#B89047', fontWeight: 600 }}>
                        -{(s.commissionAmount ?? 0).toLocaleString()}đ
                        <span style={{ display: 'block', fontSize: '10px', color: '#7A7A7A' }}>{((s.commissionRate ?? 0) * 100).toLocaleString('vi-VN')}%</span>
                      </td>
                      <td
                        style={{
                          padding: '16px 20px',
                          textAlign: 'right',
                          color: s.status === 'CANCELLED' ? '#6B7280' : '#166534',
                          fontWeight: 800,
                        }}
                      >
                        <div>{(s.payableAmount ?? 0).toLocaleString('vi-VN')}đ</div>
                        {s.status === 'CANCELLED' && (s.payableAmount ?? 0) === 0 && (s.netAmount ?? 0) > 0 && (
                          <span style={{ display: 'block', fontSize: '10px', color: '#7A7A7A', fontWeight: 600 }}>
                            Gốc: {(s.netAmount ?? 0).toLocaleString('vi-VN')}đ
                            {(s.refundAmount ?? 0) > 0 ? ' (đã hoàn)' : ' (đã hủy)'}
                          </span>
                        )}
                        {(s.compensationAmount ?? 0) > 0 && (
                          <span style={{ display: 'block', fontSize: '10px', color: '#706E3B', fontWeight: 600 }}>
                            +{(s.compensationAmount ?? 0).toLocaleString('vi-VN')}đ bồi thường
                          </span>
                        )}
                      </td>

                      <td style={{ padding: '16px 20px', textAlign: 'center' }}>
                        {(() => {
                          const sMeta = getSettlementStatusMeta(s.status);
                          return (
                            <span style={{
                              padding: '4px 8px', borderRadius: '4px', fontSize: '11px', fontWeight: 700,
                              backgroundColor: sMeta.bg,
                              color: sMeta.color,
                            }}>
                              {sMeta.label}
                            </span>
                          );
                        })()}
                      </td>

                       <td style={{ padding: '16px 20px', textAlign: 'center' }}>
                         <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                           <button
                             onClick={() => void handleViewSettlement(s._id)}
                             disabled={actionId === s._id}
                             style={{ padding: '6px', border: 'none', borderRadius: '4px', backgroundColor: '#FAF6F0', color: '#4A0E17', cursor: 'pointer' }}
                             title="Xem chi tiết quyết toán"
                           >
                             <Eye size={12} />
                           </button>
                           {s.status === 'READY_TO_SETTLE' && (
                            <>
                              <button
                                onClick={() => handleMarkSettled(s._id, s.payableAmount, defaultAccount)}
                                disabled={actionId === s._id}
                                style={{ padding: '6px 10px', border: 'none', borderRadius: '4px', backgroundColor: '#706E3B', color: 'white', fontWeight: 700, fontSize: '11px', cursor: 'pointer' }}
                                title="Đã chuyển tiền"
                              >
                                {actionId === s._id ? 'Đang xử lý...' : 'Payout'}
                              </button>
                              <button
                                onClick={() => handleHoldSettlement(s._id)}
                                disabled={actionId === s._id}
                                style={{ padding: '6px', border: 'none', borderRadius: '4px', backgroundColor: '#FFF5F5', color: '#E53E3E', cursor: 'pointer' }}
                                title="Tạm giữ quỹ"
                              >
                                <Lock size={12} />
                              </button>
                            </>
                          )}
                          {s.status === 'ON_HOLD' && (
                            <button
                              onClick={() => handleReleaseSettlement(s._id)}
                              disabled={actionId === s._id}
                              style={{ padding: '6px 10px', border: 'none', borderRadius: '4px', backgroundColor: '#FAF6F0', color: '#706E3B', fontWeight: 700, fontSize: '11px', cursor: 'pointer' }}
                              title="Giải phóng quỹ"
                            >
                              <Unlock size={12} style={{ display: 'inline-block', marginRight: '4px' }} /> Release
                            </button>
                          )}
                          {s.status === 'SETTLED' && (
                            <span style={{ fontSize: '11px', color: '#7A7A7A', fontStyle: 'italic' }}>
                              Ref: {s.payoutReference || 'Manual'}
                            </span>
                          )}
                           {s.status === 'CANCELLED' && (
                            <span style={{ fontSize: '11px', color: '#7A7A7A', fontStyle: 'italic' }}>Quyết toán đã bị hủy</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          {!loading && !error && pagination.totalPages > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '14px 20px', borderTop: '1px solid #E8E2D5', fontSize: '12px', color: '#5F5A52' }}>
              <span>{pagination.total.toLocaleString('vi-VN')} kết quả · Trang {pagination.page}/{pagination.totalPages}</span>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button disabled={pagination.page <= 1} onClick={() => setPagination((current) => ({ ...current, page: current.page - 1 }))} style={{ padding: '7px 12px', border: '1px solid #D9D1C4', borderRadius: '6px', background: 'white', cursor: pagination.page <= 1 ? 'not-allowed' : 'pointer' }}>Trang trước</button>
                <button disabled={pagination.page >= pagination.totalPages} onClick={() => setPagination((current) => ({ ...current, page: current.page + 1 }))} style={{ padding: '7px 12px', border: '1px solid #D9D1C4', borderRadius: '6px', background: 'white', cursor: pagination.page >= pagination.totalPages ? 'not-allowed' : 'pointer' }}>Trang sau</button>
              </div>
            </div>
          )}
        </div>
      )}

      <Modal isOpen={Boolean(selectedSettlement)} onClose={() => setSelectedSettlement(null)} title={selectedSettlement ? `Chi tiết ${selectedSettlement.settlementCode}` : ''} maxWidth="860px">
        {selectedSettlement && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
              {[
                ['Đơn hàng', bookingLabel(selectedSettlement.bookingId)],
                ['Nhà cung cấp', providerLabel(selectedSettlement.providerId)],
                ['Trạng thái', getSettlementStatusMeta(selectedSettlement.status).label],
                ['Tổng dịch vụ', formatMoney(selectedSettlement.grossAmount)],
                [`Hoa hồng (${(selectedSettlement.commissionRate * 100).toLocaleString('vi-VN')}%)`, formatMoney(selectedSettlement.commissionAmount)],
                ['Phí nền tảng', formatMoney(selectedSettlement.allocatedPlatformFee)],
                ['Hoàn tiền điều chỉnh', formatMoney(selectedSettlement.refundAmount)],
                ['Phạt vi phạm', formatMoney(selectedSettlement.penaltyAmount)],
                ...((selectedSettlement.compensationAmount ?? 0) > 0
                  ? [['Bồi thường quá hạn', `+${formatMoney(selectedSettlement.compensationAmount ?? 0)}`]]
                  : []),
                ['Số tiền quyết toán', formatMoney(selectedSettlement.payableAmount)],
              ].map(([label, value]) => (
                <div key={label} style={{ border: '1px solid #E8E2D5', borderRadius: '7px', padding: '12px', background: '#FCFAF7' }}>
                  <div style={{ fontSize: '10px', fontWeight: 700, color: '#7A7A7A', marginBottom: '5px' }}>{label.toUpperCase()}</div>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: '#2A2A2A' }}>{value}</div>
                </div>
              ))}
            </div>
            <div style={{ padding: '14px', border: '1px solid #E8E2D5', borderRadius: '7px' }}>
              <strong style={{ fontSize: '13px' }}>Policy áp dụng</strong>
              <div style={{ marginTop: '8px', color: '#5F5A52', fontSize: '13px' }}>Phiên bản {selectedSettlement.policySnapshot.policyVersion} · Loại rate {selectedSettlement.policySnapshot.appliedRateType} · Phí cố định {formatMoney(selectedSettlement.policySnapshot.fixedPlatformFee)}</div>
            </div>
            <div>
              <h4 style={{ margin: '0 0 10px', fontSize: '14px' }}>Chi tiết dịch vụ</h4>
              <div style={{ overflowX: 'auto', border: '1px solid #E8E2D5', borderRadius: '7px' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead><tr style={{ background: '#FAF6F0' }}><th style={{ padding: '10px', textAlign: 'left' }}>Dịch vụ</th><th style={{ padding: '10px', textAlign: 'right' }}>Giá</th><th style={{ padding: '10px', textAlign: 'right' }}>Giảm giá</th><th style={{ padding: '10px', textAlign: 'right' }}>Hoa hồng</th><th style={{ padding: '10px', textAlign: 'right' }}>Thực nhận</th></tr></thead>
                  <tbody>{selectedSettlement.itemSnapshots.map((item) => <tr key={item.bookingItemId} style={{ borderTop: '1px solid #E8E2D5' }}><td style={{ padding: '10px' }}>{item.itemName || item.itemType}</td><td style={{ padding: '10px', textAlign: 'right' }}>{formatMoney(item.serviceAmount)}</td><td style={{ padding: '10px', textAlign: 'right' }}>{formatMoney(item.providerDiscountAmount)}</td><td style={{ padding: '10px', textAlign: 'right' }}>{formatMoney(item.commissionAmount)}</td><td style={{ padding: '10px', textAlign: 'right', fontWeight: 700 }}>{formatMoney(item.netAmount)}</td></tr>)}</tbody>
                </table>
              </div>
            </div>
            {(selectedSettlement.holdReason || selectedSettlement.payoutReference || selectedSettlement.note) && <div style={{ padding: '14px', borderRadius: '7px', background: '#F8F4EC', fontSize: '13px', lineHeight: 1.7 }}>{selectedSettlement.holdReason && <div><strong>Lý do tạm giữ:</strong> {selectedSettlement.holdReason}</div>}{selectedSettlement.payoutReference && <div><strong>Mã chuyển khoản:</strong> {selectedSettlement.payoutReference}</div>}{selectedSettlement.note && <div><strong>Ghi chú:</strong> {selectedSettlement.note}</div>}</div>}
          </div>
        )}
      </Modal>

    </div>
  );
};
