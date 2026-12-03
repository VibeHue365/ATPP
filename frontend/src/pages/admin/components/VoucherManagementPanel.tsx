import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Crown,
  Edit3,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Sparkles,
  Store,
  Ticket,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { httpClient } from '../../../services/httpClient';
import { useToast } from '../../../components/feedback/Toast';
import { ConfirmModal } from '../../../utils/confirmModal';
import { MEMBERSHIP_TIER_ENABLED } from '../../../config/features';
import { AdminReloadButton } from './AdminReloadButton';
import './voucherManagement.css';

interface AdminVoucher {
  _id: string;
  code: string;
  name: string;
  description?: string | null;
  discountType: 'PERCENTAGE' | 'FIXED_AMOUNT';
  discountValue: number;
  maxDiscountAmount?: number | null;
  minOrderValue?: number;
  usageLimit?: number | null;
  usedCount?: number;
  usageLimitPerUser?: number | null;
  startDate: string;
  endDate: string;
  status: 'ACTIVE' | 'INACTIVE' | 'EXPIRED';
  audience?: 'ALL' | 'NEW_CUSTOMER';
  applicableBookingTypes?: string[];
  requiredTiers?: string[];
  providerId?: string | null;
  providerName?: string | null;
  scope?: 'PLATFORM' | 'SHOP';
  createdAt?: string;
}

interface VoucherFormState {
  code: string;
  name: string;
  description: string;
  discountType: 'PERCENTAGE' | 'FIXED_AMOUNT';
  discountValue: string;
  maxDiscountAmount: string;
  minOrderValue: string;
  usageLimit: string;
  usageLimitPerUser: string;
  startDate: string;
  endDate: string;
  audience: 'ALL' | 'NEW_CUSTOMER';
  requiredTiers: string[];
  applicableBookingTypes: string[];
  status: 'ACTIVE' | 'INACTIVE';
}

const BOOKING_TYPE_OPTIONS = [
  { value: 'AODAI_RENTAL', label: 'Thuê Áo dài' },
  { value: 'PHOTOGRAPHY', label: 'Chụp ảnh' },
  { value: 'COMBO', label: 'Combo trọn gói' },
];

const TIER_OPTIONS = [
  { value: 'SILVER', label: 'Silver' },
  { value: 'GOLD', label: 'Gold' },
  { value: 'DIAMOND', label: 'Diamond' },
];

const BOOKING_TYPE_LABELS: Record<string, string> = {
  AODAI_RENTAL: 'Áo dài',
  PHOTOGRAPHY: 'Chụp ảnh',
  COMBO: 'Combo',
};

type ComputedStatus = 'active' | 'inactive' | 'upcoming' | 'expired' | 'depleted';

const toDateInput = (value?: string | Date): string => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const getDefaultForm = (): VoucherFormState => {
  const start = new Date();
  const end = new Date(start.getTime() + 30 * 86400000);
  return {
    code: '',
    name: '',
    description: '',
    discountType: 'PERCENTAGE',
    discountValue: '15',
    maxDiscountAmount: '100000',
    minOrderValue: '0',
    usageLimit: '100',
    usageLimitPerUser: '1',
    startDate: toDateInput(start),
    endDate: toDateInput(end),
    audience: 'ALL',
    requiredTiers: [],
    applicableBookingTypes: [],
    status: 'ACTIVE',
  };
};

const getComputedStatus = (v: AdminVoucher, now: number): { key: ComputedStatus; label: string } => {
  const endMs = v.endDate ? new Date(v.endDate).getTime() : null;
  const startMs = v.startDate ? new Date(v.startDate).getTime() : null;
  const used = Number(v.usedCount || 0);
  const limit = v.usageLimit !== null && v.usageLimit !== undefined ? Number(v.usageLimit) : null;

  if (v.status === 'INACTIVE') {
    return { key: 'inactive', label: 'Đang tạm dừng' };
  }
  if (v.status === 'EXPIRED' || (endMs !== null && endMs < now)) {
    return { key: 'expired', label: 'Đã hết hạn' };
  }
  if (limit !== null && used >= limit) {
    return { key: 'depleted', label: 'Đã hết lượt' };
  }
  if (startMs !== null && startMs > now) {
    return { key: 'upcoming', label: 'Sắp diễn ra' };
  }
  return { key: 'active', label: 'Đang chạy' };
};

const getErrorMessage = (err: unknown, fallback: string): string => {
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message?: unknown }).message === 'string') {
    return (err as { message: string }).message || fallback;
  }
  return fallback;
};

export const VoucherManagementPanel: React.FC = () => {
  const toast = useToast();
  const toastRef = useRef(toast);
  useEffect(() => {
    toastRef.current = toast;
  }, [toast]);

  const [vouchers, setVouchers] = useState<AdminVoucher[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [now, setNow] = useState<number>(() => Date.now());
  const [scopeTab, setScopeTab] = useState<'PLATFORM' | 'SHOP'>('PLATFORM');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | ComputedStatus>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'used-desc' | 'discount-desc' | 'expiring'>('newest');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [editingVoucher, setEditingVoucher] = useState<AdminVoucher | null>(null);
  const [form, setForm] = useState<VoucherFormState>(getDefaultForm);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const loadVouchers = useCallback(async () => {
    setLoading(true);
    try {
      const data = await httpClient.get<AdminVoucher[]>('/promotions/provider');
      setVouchers(Array.isArray(data) ? data : []);
      setNow(Date.now());
    } catch (err: unknown) {
      toastRef.current.error(getErrorMessage(err, 'Không thể tải danh sách voucher.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const fetchInitial = async () => {
      try {
        const data = await httpClient.get<AdminVoucher[]>('/promotions/provider');
        if (active) {
          setVouchers(Array.isArray(data) ? data : []);
          setNow(Date.now());
        }
      } catch (err: unknown) {
        if (active) {
          toastRef.current.error(getErrorMessage(err, 'Không thể tải danh sách voucher.'));
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    };
    void fetchInitial();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!isModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isModalOpen]);

  const normalizedVouchers = useMemo(
    () =>
      vouchers.map((v) => ({
        ...v,
        scope: (v.scope || (v.providerId ? 'SHOP' : 'PLATFORM')) as 'PLATFORM' | 'SHOP',
      })),
    [vouchers],
  );

  const platformCount = useMemo(
    () => normalizedVouchers.filter((v) => v.scope === 'PLATFORM').length,
    [normalizedVouchers],
  );
  const shopCount = useMemo(
    () => normalizedVouchers.filter((v) => v.scope === 'SHOP').length,
    [normalizedVouchers],
  );

  const kpis = useMemo(() => {
    let active = 0;
    let pausedOrInactive = 0;
    let totalUsed = 0;
    let expiringSoon = 0;

    normalizedVouchers.forEach((v) => {
      const st = getComputedStatus(v, now);
      totalUsed += Number(v.usedCount || 0);
      if (st.key === 'active') {
        active += 1;
        const endMs = v.endDate ? new Date(v.endDate).getTime() : null;
        if (endMs && endMs - now <= 7 * 86400000) {
          expiringSoon += 1;
        }
      } else if (st.key === 'inactive') {
        pausedOrInactive += 1;
      }
    });

    return {
      total: normalizedVouchers.length,
      active,
      totalUsed,
      pausedOrInactive,
      expiringSoon,
    };
  }, [normalizedVouchers, now]);

  const filteredVouchers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return normalizedVouchers
      .filter((v) => v.scope === scopeTab)
      .filter((v) => {
        if (!q) return true;
        return (
          v.code.toLowerCase().includes(q) ||
          v.name.toLowerCase().includes(q) ||
          (v.description || '').toLowerCase().includes(q) ||
          (v.providerName || '').toLowerCase().includes(q)
        );
      })
      .filter((v) => {
        if (statusFilter === 'all') return true;
        return getComputedStatus(v, now).key === statusFilter;
      })
      .sort((a, b) => {
        if (sortBy === 'used-desc') {
          return Number(b.usedCount || 0) - Number(a.usedCount || 0);
        }
        if (sortBy === 'discount-desc') {
          return Number(b.discountValue || 0) - Number(a.discountValue || 0);
        }
        if (sortBy === 'expiring') {
          return new Date(a.endDate).getTime() - new Date(b.endDate).getTime();
        }
        return (
          new Date(b.createdAt || b.startDate).getTime() -
          new Date(a.createdAt || a.startDate).getTime()
        );
      });
  }, [normalizedVouchers, scopeTab, searchQuery, statusFilter, sortBy, now]);

  const openCreateModal = () => {
    setEditingVoucher(null);
    setForm(getDefaultForm());
    setIsModalOpen(true);
  };

  const openEditModal = (v: AdminVoucher) => {
    setEditingVoucher(v);
    setForm({
      code: v.code || '',
      name: v.name || '',
      description: v.description || '',
      discountType: v.discountType === 'FIXED_AMOUNT' ? 'FIXED_AMOUNT' : 'PERCENTAGE',
      discountValue: String(v.discountValue ?? ''),
      maxDiscountAmount: v.maxDiscountAmount != null ? String(v.maxDiscountAmount) : '',
      minOrderValue: String(v.minOrderValue ?? 0),
      usageLimit: v.usageLimit != null ? String(v.usageLimit) : '',
      usageLimitPerUser: v.usageLimitPerUser != null ? String(v.usageLimitPerUser) : '',
      startDate: toDateInput(v.startDate),
      endDate: toDateInput(v.endDate),
      audience: v.audience === 'NEW_CUSTOMER' ? 'NEW_CUSTOMER' : 'ALL',
      requiredTiers: Array.isArray(v.requiredTiers) ? v.requiredTiers : [],
      applicableBookingTypes: Array.isArray(v.applicableBookingTypes) ? v.applicableBookingTypes : [],
      status: v.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    });
    setIsModalOpen(true);
  };

  const handleGenerateCode = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let suffix = '';
    for (let i = 0; i < 5; i += 1) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setForm((prev) => ({ ...prev, code: `TAGO${suffix}` }));
  };

  const handleQuickDays = (days: number) => {
    const start = form.startDate ? new Date(form.startDate) : new Date();
    const end = new Date(start.getTime() + days * 86400000);
    setForm((prev) => ({
      ...prev,
      startDate: prev.startDate || toDateInput(start),
      endDate: toDateInput(end),
    }));
  };

  const toggleMultiField = (field: 'requiredTiers' | 'applicableBookingTypes', value: string) => {
    setForm((prev) => {
      const current = prev[field];
      const next = current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value];
      return { ...prev, [field]: next };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedCode = form.code.toUpperCase().trim();
    const discountVal = Number(form.discountValue);

    if (!normalizedCode) {
      toast.error('Vui lòng nhập mã voucher.');
      return;
    }
    if (!form.name.trim()) {
      toast.error('Vui lòng nhập tên chương trình khuyến mãi.');
      return;
    }
    if (!Number.isFinite(discountVal) || discountVal <= 0) {
      toast.error('Giá trị giảm phải lớn hơn 0.');
      return;
    }
    if (form.discountType === 'PERCENTAGE' && discountVal > 100) {
      toast.error('Phần trăm giảm giá không được vượt quá 100%.');
      return;
    }
    if (!form.startDate || !form.endDate) {
      toast.error('Vui lòng chọn ngày bắt đầu và ngày kết thúc.');
      return;
    }

    const startIso = new Date(`${form.startDate}T00:00:00`).toISOString();
    const endIso = new Date(`${form.endDate}T23:59:59`).toISOString();
    if (new Date(endIso) <= new Date(startIso)) {
      toast.error('Ngày kết thúc phải sau ngày bắt đầu.');
      return;
    }

    const payload: Record<string, unknown> = {
      code: normalizedCode,
      name: form.name.trim(),
      description: form.description.trim() || null,
      discountType: form.discountType,
      discountValue: discountVal,
      maxDiscountAmount:
        form.discountType === 'PERCENTAGE' && form.maxDiscountAmount.trim() !== ''
          ? Number(form.maxDiscountAmount)
          : null,
      minOrderValue: form.minOrderValue.trim() !== '' ? Number(form.minOrderValue) : 0,
      usageLimit: form.usageLimit.trim() !== '' ? Number(form.usageLimit) : null,
      usageLimitPerUser:
        form.usageLimitPerUser.trim() !== '' ? Number(form.usageLimitPerUser) : null,
      startDate: startIso,
      endDate: endIso,
      audience: form.audience,
      requiredTiers: MEMBERSHIP_TIER_ENABLED ? form.requiredTiers : [],
      applicableBookingTypes: form.applicableBookingTypes,
      status: form.status,
    };

    if (!editingVoucher) {
      payload.providerId = null;
    }

    setSubmitting(true);
    try {
      if (editingVoucher) {
        await httpClient.put(`/promotions/${editingVoucher._id}`, payload);
        toast.success(`Đã cập nhật voucher ${normalizedCode}.`);
      } else {
        await httpClient.post('/promotions', payload);
        toast.success(`Đã tạo voucher toàn sàn ${normalizedCode}.`);
      }
      setIsModalOpen(false);
      setEditingVoucher(null);
      await loadVouchers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Lưu voucher thất bại.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleStatus = async (v: AdminVoucher) => {
    const nextStatus = v.status === 'INACTIVE' ? 'ACTIVE' : 'INACTIVE';
    setTogglingId(v._id);
    try {
      await httpClient.put(`/promotions/${v._id}`, { status: nextStatus });
      toast.success(
        nextStatus === 'ACTIVE'
          ? `Đã kích hoạt lại mã ${v.code}.`
          : `Đã tạm dừng mã ${v.code}.`,
      );
      await loadVouchers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Không thể thay đổi trạng thái voucher.'));
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (v: AdminVoucher) => {
    const hasUsage = Number(v.usedCount || 0) > 0;
    const confirmed = await ConfirmModal.delete(
      hasUsage ? `Ngừng hoạt động mã ${v.code}?` : `Xóa vĩnh viễn mã ${v.code}?`,
      hasUsage
        ? `Mã này đã được sử dụng ${v.usedCount} lần. Hệ thống sẽ chuyển mã sang trạng thái Ngừng hoạt động để bảo toàn lịch sử đối soát.`
        : 'Mã chưa có lượt sử dụng nào và sẽ bị xóa hoàn toàn khỏi hệ thống.',
      {
        confirmButtonText: hasUsage ? 'Lưu trữ & Tạm dừng' : 'Xóa mã',
        cancelButtonText: 'Hủy',
      },
    );
    if (!confirmed.isConfirmed) return;

    try {
      const res = await httpClient.delete<{ success: boolean; action?: 'deleted' | 'archived' }>(
        `/promotions/${v._id}`,
      );
      if (res?.action === 'archived') {
        toast.success(`Đã chuyển mã ${v.code} sang trạng thái Ngừng hoạt động.`);
      } else {
        toast.success(`Đã xóa vĩnh viễn mã ${v.code}.`);
      }
      await loadVouchers();
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Xóa voucher thất bại.'));
    }
  };

  const handleCopy = async (v: AdminVoucher) => {
    try {
      await navigator.clipboard.writeText(v.code);
      setCopiedId(v._id);
      toast.success(`Đã sao chép mã: ${v.code}`);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      toast.error('Không thể sao chép mã.');
    }
  };

  return (
    <div className="admin-voucher-container">
      <div className="admin-voucher-breadcrumb">
        <span>Quản trị hệ thống</span>
        <span className="sep">/</span>
        <span className="current">Quản lý Voucher &amp; Khuyến mãi</span>
      </div>

      <div className="admin-voucher-header">
        <div className="admin-voucher-header-left">
          <h2>Quản lý Voucher &amp; Khuyến mãi</h2>
          <p>
            {MEMBERSHIP_TIER_ENABLED
              ? 'Tạo và điều phối mã giảm giá toàn sàn TàGo theo hạng thành viên, khách hàng mới hoặc loại dịch vụ; đồng thời giám sát mã khuyến mãi từ các đối tác.'
              : 'Tạo và điều phối mã giảm giá toàn sàn TàGo theo khách hàng mới hoặc loại dịch vụ; đồng thời giám sát mã khuyến mãi từ các đối tác.'}
          </p>
        </div>

        <div className="admin-voucher-header-actions">
          <AdminReloadButton isLoading={loading} onClick={loadVouchers} />
          <button
            type="button"
            className="admin-voucher-btn-primary"
            onClick={openCreateModal}
          >
            <Plus size={16} />
            <span>Tạo Voucher toàn sàn</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics */}
      <div className="admin-voucher-kpi-grid">
        <div className="admin-voucher-kpi-card">
          <div>
            <div className="admin-voucher-kpi-label">Tổng số mã voucher</div>
            <div className="admin-voucher-kpi-value">{kpis.total}</div>
            <div className="admin-voucher-kpi-sub">
              {platformCount} mã sàn · {shopCount} mã đối tác
            </div>
          </div>
          <div className="admin-voucher-kpi-icon burgundy">
            <Ticket size={20} />
          </div>
        </div>

        <div className="admin-voucher-kpi-card">
          <div>
            <div className="admin-voucher-kpi-label">Đang hoạt động</div>
            <div className="admin-voucher-kpi-value">{kpis.active}</div>
            <div className="admin-voucher-kpi-sub">
              {kpis.expiringSoon > 0
                ? `${kpis.expiringSoon} mã sắp hết hạn (≤ 7 ngày)`
                : 'Tất cả còn hạn dài'}
            </div>
          </div>
          <div className="admin-voucher-kpi-icon emerald">
            <Sparkles size={20} />
          </div>
        </div>

        <div className="admin-voucher-kpi-card">
          <div>
            <div className="admin-voucher-kpi-label">Tổng lượt đã áp dụng</div>
            <div className="admin-voucher-kpi-value">{kpis.totalUsed.toLocaleString('vi-VN')}</div>
            <div className="admin-voucher-kpi-sub">Tính trên toàn bộ voucher</div>
          </div>
          <div className="admin-voucher-kpi-icon amber">
            <TrendingUp size={20} />
          </div>
        </div>

        <div className="admin-voucher-kpi-card">
          <div>
            <div className="admin-voucher-kpi-label">Đang tạm dừng</div>
            <div className="admin-voucher-kpi-value">{kpis.pausedOrInactive}</div>
            <div className="admin-voucher-kpi-sub">Có thể kích hoạt lại bất kỳ lúc nào</div>
          </div>
          <div className="admin-voucher-kpi-icon slate">
            <Clock size={20} />
          </div>
        </div>
      </div>

      {/* Main Card */}
      <div className="admin-voucher-card">
        {/* Scope Tabs */}
        <div className="admin-voucher-tabs-bar">
          <div className="admin-voucher-scope-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={scopeTab === 'PLATFORM'}
              className={`admin-voucher-scope-tab ${scopeTab === 'PLATFORM' ? 'active' : ''}`}
              onClick={() => setScopeTab('PLATFORM')}
            >
              <Crown size={15} />
              <span>Voucher toàn sàn (TàGo)</span>
              <span className="admin-voucher-scope-count">{platformCount}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scopeTab === 'SHOP'}
              className={`admin-voucher-scope-tab ${scopeTab === 'SHOP' ? 'active' : ''}`}
              onClick={() => setScopeTab('SHOP')}
            >
              <Store size={15} />
              <span>Voucher của Đối tác (Giám sát)</span>
              <span className="admin-voucher-scope-count">{shopCount}</span>
            </button>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="admin-voucher-filters">
          <div className="admin-voucher-search">
            <Search size={15} />
            <input
              type="text"
              placeholder={
                scopeTab === 'PLATFORM'
                  ? 'Tìm theo mã code, tên chương trình...'
                  : 'Tìm theo mã code, tên chương trình, tên cửa hàng...'
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className="admin-voucher-select"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ComputedStatus)}
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang chạy</option>
            <option value="inactive">Đang tạm dừng</option>
            <option value="upcoming">Sắp diễn ra</option>
            <option value="depleted">Đã hết lượt</option>
            <option value="expired">Đã hết hạn</option>
          </select>

          <select
            className="admin-voucher-select"
            value={sortBy}
            onChange={(e) =>
              setSortBy(e.target.value as 'newest' | 'used-desc' | 'discount-desc' | 'expiring')
            }
          >
            <option value="newest">Mới nhất</option>
            <option value="used-desc">Lượt dùng cao nhất</option>
            <option value="discount-desc">Mức giảm cao nhất</option>
            <option value="expiring">Sắp hết hạn nhất</option>
          </select>
        </div>

        {/* Table Content */}
        {loading ? (
          <div className="admin-voucher-empty">
            <p>Đang tải danh sách mã khuyến mãi...</p>
          </div>
        ) : filteredVouchers.length === 0 ? (
          <div className="admin-voucher-empty">
            <Ticket size={34} color="#c4b5a5" />
            <h4>
              {scopeTab === 'PLATFORM'
                ? 'Chưa có voucher toàn sàn nào khớp bộ lọc'
                : 'Chưa có voucher đối tác nào khớp bộ lọc'}
            </h4>
            <p>
              {scopeTab === 'PLATFORM'
                ? 'Bấm "Tạo Voucher toàn sàn" để mở chương trình ưu đãi cho khách hàng trên toàn hệ thống TàGo.'
                : 'Khi các cửa hàng áo dài hoặc studio tạo mã giảm giá riêng, toàn bộ sẽ xuất hiện ở đây để bạn giám sát.'}
            </p>
            {scopeTab === 'PLATFORM' && (
              <button
                type="button"
                className="admin-voucher-btn-primary"
                onClick={openCreateModal}
              >
                <Plus size={15} />
                <span>Tạo Voucher toàn sàn</span>
              </button>
            )}
          </div>
        ) : (
          <div className="admin-voucher-table-wrap">
            <table className="admin-voucher-table">
              <thead>
                <tr>
                  <th>Mã &amp; Chương trình</th>
                  <th>Phạm vi</th>
                  <th>Mức giảm</th>
                  <th>Lượt dùng</th>
                  <th>Thời hạn</th>
                  <th>Trạng thái</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {filteredVouchers.map((v) => {
                  const statusMeta = getComputedStatus(v, now);
                  const used = Number(v.usedCount || 0);
                  const limit =
                    v.usageLimit !== null && v.usageLimit !== undefined
                      ? Number(v.usageLimit)
                      : null;
                  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
                  const isPaused = v.status === 'INACTIVE';

                  return (
                    <tr key={v._id}>
                      <td style={{ maxWidth: '330px' }}>
                        <div className="admin-voucher-code-row">
                          <span className="admin-voucher-code-pill">
                            <Ticket size={12} />
                            {v.code}
                          </span>
                          <button
                            type="button"
                            className="admin-voucher-copy-btn"
                            title="Sao chép mã"
                            onClick={() => void handleCopy(v)}
                          >
                            {copiedId === v._id ? <Check size={12} /> : <Copy size={12} />}
                          </button>
                        </div>
                        <div className="admin-voucher-name">{v.name}</div>
                        {v.description && (
                          <div className="admin-voucher-desc">{v.description}</div>
                        )}
                        <div className="admin-voucher-tags">
                          {Number(v.minOrderValue || 0) > 0 && (
                            <span className="admin-voucher-tag">
                              Đơn từ {Number(v.minOrderValue).toLocaleString('vi-VN')}đ
                            </span>
                          )}
                          {v.audience === 'NEW_CUSTOMER' && (
                            <span className="admin-voucher-tag new-user">Khách mới</span>
                          )}
                          {MEMBERSHIP_TIER_ENABLED &&
                            Array.isArray(v.requiredTiers) &&
                            v.requiredTiers.length > 0 && (
                              <span className="admin-voucher-tag tier">
                                Hạng: {v.requiredTiers.join(', ')}
                              </span>
                            )}
                          {Array.isArray(v.applicableBookingTypes) &&
                            v.applicableBookingTypes.length > 0 && (
                              <span className="admin-voucher-tag">
                                {v.applicableBookingTypes
                                  .map((t) => BOOKING_TYPE_LABELS[t] || t)
                                  .join(' · ')}
                              </span>
                            )}
                        </div>
                      </td>

                      <td>
                        {v.scope === 'PLATFORM' ? (
                          <span className="admin-voucher-scope-badge platform">
                            <Crown size={12} />
                            Toàn sàn TàGo
                          </span>
                        ) : (
                          <span className="admin-voucher-scope-badge shop">
                            <Store size={12} />
                            {v.providerName || 'Cửa hàng đối tác'}
                          </span>
                        )}
                      </td>

                      <td>
                        <div className="admin-voucher-discount-main">
                          {v.discountType === 'PERCENTAGE'
                            ? `-${v.discountValue}%`
                            : `-${Number(v.discountValue).toLocaleString('vi-VN')}đ`}
                        </div>
                        {v.discountType === 'PERCENTAGE' && v.maxDiscountAmount ? (
                          <div className="admin-voucher-discount-sub">
                            Tối đa {Number(v.maxDiscountAmount).toLocaleString('vi-VN')}đ
                          </div>
                        ) : null}
                      </td>

                      <td>
                        <div style={{ fontWeight: 700, fontSize: '13px' }}>
                          {used.toLocaleString('vi-VN')} /{' '}
                          {limit !== null ? limit.toLocaleString('vi-VN') : '∞'}
                        </div>
                        {limit !== null && (
                          <div className="admin-voucher-usage-bar">
                            <div
                              className={`admin-voucher-usage-fill ${pct >= 100 ? 'full' : pct >= 75 ? 'warn' : ''}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        )}
                        {v.usageLimitPerUser ? (
                          <div className="admin-voucher-discount-sub">
                            Tối đa {v.usageLimitPerUser} lượt/khách
                          </div>
                        ) : null}
                      </td>

                      <td style={{ whiteSpace: 'nowrap', fontSize: '12.5px', color: '#4b5563' }}>
                        <div>{new Date(v.startDate).toLocaleDateString('vi-VN')}</div>
                        <div style={{ color: '#9ca3af' }}>đến</div>
                        <div style={{ fontWeight: 600, color: '#111827' }}>
                          {new Date(v.endDate).toLocaleDateString('vi-VN')}
                        </div>
                      </td>

                      <td>
                        <span className={`admin-voucher-status-pill ${statusMeta.key}`}>
                          {statusMeta.label}
                        </span>
                      </td>

                      <td>
                        <div className="admin-voucher-actions">
                          <button
                            type="button"
                            className={`admin-voucher-icon-btn ${isPaused ? 'resume' : 'pause'}`}
                            disabled={togglingId === v._id}
                            onClick={() => void handleToggleStatus(v)}
                            title={isPaused ? 'Kích hoạt lại mã' : 'Tạm dừng mã'}
                          >
                            {isPaused ? <PlayCircle size={14} /> : <PauseCircle size={14} />}
                            <span>{isPaused ? 'Bật lại' : 'Tạm dừng'}</span>
                          </button>

                          <button
                            type="button"
                            className="admin-voucher-icon-btn"
                            onClick={() => openEditModal(v)}
                            title="Chỉnh sửa"
                          >
                            <Edit3 size={13} />
                            <span>Sửa</span>
                          </button>

                          <button
                            type="button"
                            className="admin-voucher-icon-btn danger"
                            onClick={() => void handleDelete(v)}
                            title={used > 0 ? 'Lưu trữ / Ngừng hoạt động' : 'Xóa vĩnh viễn'}
                          >
                            <Trash2 size={13} />
                            <span>{used > 0 ? 'Lưu trữ' : 'Xóa'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div
          className="admin-voucher-modal-backdrop"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            className="admin-voucher-modal"
            role="dialog"
            aria-modal="true"
            aria-label={editingVoucher ? 'Chỉnh sửa Voucher' : 'Tạo Voucher toàn sàn'}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="admin-voucher-modal-header">
              <div>
                <h3>
                  {editingVoucher
                    ? `Chỉnh sửa Voucher ${editingVoucher.code}`
                    : 'Tạo Voucher toàn sàn mới'}
                </h3>
                <p>
                  {editingVoucher?.providerId
                    ? `Mã thuộc đối tác: ${editingVoucher.providerName || 'Cửa hàng đối tác'}`
                    : 'Áp dụng trên toàn nền tảng TàGo (ngân sách trợ giá từ sàn).'}
                </p>
              </div>
              <button
                type="button"
                className="admin-voucher-modal-close"
                onClick={() => setIsModalOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmit} style={{ display: 'contents' }}>
              <div className="admin-voucher-modal-body">
                {/* 1. Basic info */}
                <div className="admin-voucher-section">
                  <h4 className="admin-voucher-section-title">1. Thông tin cơ bản</h4>
                  <div className="admin-voucher-grid-2">
                    <div className="admin-voucher-field">
                      <label>Mã Voucher *</label>
                      <div className="admin-voucher-code-input">
                        <input
                          type="text"
                          placeholder="VD: TAGO25"
                          required
                          value={form.code}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
                            }))
                          }
                        />
                        {!editingVoucher && (
                          <button
                            type="button"
                            className="admin-voucher-btn-secondary"
                            onClick={handleGenerateCode}
                          >
                            <Sparkles size={14} />
                            <span>Ngẫu nhiên</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="admin-voucher-field">
                      <label>Trạng thái</label>
                      <select
                        value={form.status}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            status: e.target.value as 'ACTIVE' | 'INACTIVE',
                          }))
                        }
                      >
                        <option value="ACTIVE">Đang hoạt động (ACTIVE)</option>
                        <option value="INACTIVE">Tạm dừng (INACTIVE)</option>
                      </select>
                    </div>
                  </div>

                  <div className="admin-voucher-field">
                    <label>Tên chương trình *</label>
                    <input
                      type="text"
                      placeholder="VD: Lễ hội Áo dài Huế - Giảm 20% toàn sàn"
                      required
                      value={form.name}
                      onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    />
                  </div>

                  <div className="admin-voucher-field">
                    <label>Mô tả hiển thị cho khách hàng</label>
                    <textarea
                      rows={2}
                      placeholder="VD: Giảm 20% tối đa 100.000đ cho mọi dịch vụ từ 300.000đ"
                      value={form.description}
                      onChange={(e) =>
                        setForm((prev) => ({ ...prev, description: e.target.value }))
                      }
                    />
                  </div>
                </div>

                {/* 2. Discount & limits */}
                <div className="admin-voucher-section">
                  <h4 className="admin-voucher-section-title">2. Mức giảm &amp; Giới hạn ngân sách</h4>
                  <div className="admin-voucher-grid-2">
                    <div className="admin-voucher-field">
                      <label>Loại giảm giá *</label>
                      <select
                        value={form.discountType}
                        onChange={(e) =>
                          setForm((prev) => ({
                            ...prev,
                            discountType: e.target.value as 'PERCENTAGE' | 'FIXED_AMOUNT',
                          }))
                        }
                      >
                        <option value="PERCENTAGE">Giảm theo Phần trăm (%)</option>
                        <option value="FIXED_AMOUNT">Giảm số tiền cố định (đ)</option>
                      </select>
                    </div>

                    <div className="admin-voucher-field">
                      <label>
                        {form.discountType === 'PERCENTAGE'
                          ? 'Phần trăm giảm (1 - 100%) *'
                          : 'Số tiền giảm (VNĐ) *'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={form.discountType === 'PERCENTAGE' ? 100 : undefined}
                        required
                        value={form.discountValue}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, discountValue: e.target.value }))
                        }
                      />
                    </div>

                    {form.discountType === 'PERCENTAGE' && (
                      <div className="admin-voucher-field">
                        <label>Mức giảm tối đa (VNĐ)</label>
                        <input
                          type="number"
                          min={1000}
                          placeholder="VD: 100000 (để trống nếu không giới hạn)"
                          value={form.maxDiscountAmount}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, maxDiscountAmount: e.target.value }))
                          }
                        />
                      </div>
                    )}

                    <div className="admin-voucher-field">
                      <label>Đơn hàng tối thiểu (VNĐ)</label>
                      <input
                        type="number"
                        min={0}
                        value={form.minOrderValue}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, minOrderValue: e.target.value }))
                        }
                      />
                    </div>

                    <div className="admin-voucher-field">
                      <label>Tổng lượt sử dụng tối đa</label>
                      <input
                        type="number"
                        min={1}
                        placeholder="Để trống = không giới hạn"
                        value={form.usageLimit}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, usageLimit: e.target.value }))
                        }
                      />
                    </div>

                    <div className="admin-voucher-field">
                      <label>Giới hạn lượt / mỗi khách hàng</label>
                      <input
                        type="number"
                        min={1}
                        placeholder="VD: 1 (để trống = không giới hạn)"
                        value={form.usageLimitPerUser}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, usageLimitPerUser: e.target.value }))
                        }
                      />
                    </div>
                  </div>
                </div>

                {/* 3. Schedule & Targeting */}
                <div className="admin-voucher-section">
                  <h4 className="admin-voucher-section-title">3. Thời hạn &amp; Đối tượng áp dụng</h4>
                  <div className="admin-voucher-grid-2">
                    <div className="admin-voucher-field">
                      <label>Ngày bắt đầu *</label>
                      <input
                        type="date"
                        required
                        value={form.startDate}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, startDate: e.target.value }))
                        }
                      />
                    </div>
                    <div className="admin-voucher-field">
                      <label>Ngày kết thúc *</label>
                      <input
                        type="date"
                        required
                        value={form.endDate}
                        onChange={(e) =>
                          setForm((prev) => ({ ...prev, endDate: e.target.value }))
                        }
                      />
                    </div>
                  </div>

                  <div className="admin-voucher-quick-dates">
                    <button type="button" onClick={() => handleQuickDays(7)}>
                      +7 ngày
                    </button>
                    <button type="button" onClick={() => handleQuickDays(30)}>
                      +30 ngày
                    </button>
                    <button type="button" onClick={() => handleQuickDays(90)}>
                      +90 ngày
                    </button>
                    <button type="button" onClick={() => handleQuickDays(365)}>
                      +1 năm
                    </button>
                  </div>

                  <div className="admin-voucher-field">
                    <label>Đối tượng khách hàng</label>
                    <select
                      value={form.audience}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          audience: e.target.value as 'ALL' | 'NEW_CUSTOMER',
                        }))
                      }
                    >
                      <option value="ALL">Tất cả khách hàng</option>
                      <option value="NEW_CUSTOMER">Chỉ khách hàng mới (đơn đầu tiên)</option>
                    </select>
                  </div>

                  {MEMBERSHIP_TIER_ENABLED && (
                    <div className="admin-voucher-field">
                      <label>Hạng thành viên áp dụng</label>
                      <small>Không chọn mục nào = áp dụng cho mọi hạng thành viên.</small>
                      <div className="admin-voucher-chip-group">
                        {TIER_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            className={`admin-voucher-toggle-chip ${form.requiredTiers.includes(opt.value) ? 'selected' : ''}`}
                            onClick={() => toggleMultiField('requiredTiers', opt.value)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="admin-voucher-field">
                    <label>Loại dịch vụ áp dụng</label>
                    <small>Không chọn mục nào = áp dụng cho tất cả dịch vụ trên sàn.</small>
                    <div className="admin-voucher-chip-group">
                      {BOOKING_TYPE_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`admin-voucher-toggle-chip ${form.applicableBookingTypes.includes(opt.value) ? 'selected' : ''}`}
                          onClick={() => toggleMultiField('applicableBookingTypes', opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="admin-voucher-modal-footer">
                <button
                  type="button"
                  className="admin-voucher-btn-secondary"
                  onClick={() => setIsModalOpen(false)}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="admin-voucher-btn-primary"
                  disabled={submitting}
                >
                  {submitting
                    ? 'Đang lưu...'
                    : editingVoucher
                      ? 'Lưu thay đổi'
                      : 'Tạo Voucher toàn sàn'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
