import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  User,
  UserPlus,
  CheckCircle,
  AlertCircle,
  Lock,
  Search,
  Download,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Mail,
  Phone,
  Check,
  ShieldAlert,
  FileText,
  AlertTriangle,
  PauseCircle,
  LockKeyhole,
  BadgeCheck,
  CalendarDays,
  Clock3,
  CheckCircle2,
  XCircle,
  ShoppingBag,
  RotateCcw,
  ShieldCheck,
  Globe,
  MapPin,
  Activity,
  CreditCard,
  Copy,
  Shield,
  MoveHorizontal,
} from 'lucide-react';
import Swal from 'sweetalert2';
import { adminDirectoryApi } from '../../../features/admin-directory/api/adminDirectoryApi';
import { adminStatsApi, type CustomerDetailResponse } from '../../../features/admin-dashboard/api/adminStatsApi';
import { useToast } from '../../../components/feedback/Toast';
import { includesVietnamese } from '../../../utils/vietnameseUtils';
import {
  getBookingStatusLabel,
  getDisputeStatusMeta,
  getRefundStatusMeta,
  getUserStatusMeta,
} from '../../../utils/bookingStatus';
import { sanitizeRealAvatarUrl } from '../../../shared/media/mediaUrl';
import './customerManagementFigma.css';

function formatDateTimeVi(iso?: string | null): string {
  if (!iso) return 'Chưa ghi nhận';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Chưa ghi nhận';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function computeCustomerRiskLevel(params: {
  status?: string;
  isRestricted?: boolean;
  bookings: number;
  cancellations: number;
  disputes: number;
}): 'LOW' | 'MEDIUM' | 'HIGH' {
  const status = (params.status || '').toUpperCase();
  if (
    params.isRestricted ||
    status === 'BANNED' ||
    status === 'SUSPENDED' ||
    params.disputes >= 3
  ) {
    return 'HIGH';
  }
  if (
    params.disputes >= 1 ||
    (params.cancellations >= 3 &&
      params.bookings > 0 &&
      params.cancellations / params.bookings >= 0.5)
  ) {
    return 'MEDIUM';
  }
  return 'LOW';
}

function deriveCustomerWarning(params: {
  isRestricted?: boolean;
  restrictedReason?: string | null;
  disputes: number;
  cancellations: number;
  bookings: number;
}): {
  warningType: 'NONE' | 'RESTRICTED' | 'HIGH_DISPUTE' | 'DISPUTE' | 'HIGH_CANCEL';
  warningLabel: string;
  warningTone: 'none' | 'amber' | 'red';
  warningTooltip: string;
} {
  if (params.isRestricted) {
    return {
      warningType: 'RESTRICTED',
      warningLabel: 'Hạn chế đặt đơn',
      warningTone: 'amber',
      warningTooltip:
        params.restrictedReason ||
        'Tài khoản bị hạn chế tạo đơn mới do trả đồ trễ hạn quá 2 giờ',
    };
  }
  if (params.disputes >= 3) {
    return {
      warningType: 'HIGH_DISPUTE',
      warningLabel: `${params.disputes} tranh chấp`,
      warningTone: 'red',
      warningTooltip: `Tài khoản phát sinh ${params.disputes} vụ tranh chấp`,
    };
  }
  if (params.disputes >= 1) {
    return {
      warningType: 'DISPUTE',
      warningLabel: `${params.disputes} tranh chấp`,
      warningTone: 'amber',
      warningTooltip: `Tài khoản phát sinh ${params.disputes} vụ tranh chấp`,
    };
  }
  if (
    params.cancellations >= 3 &&
    params.bookings > 0 &&
    params.cancellations / params.bookings >= 0.5
  ) {
    return {
      warningType: 'HIGH_CANCEL',
      warningLabel: `Hủy ${params.cancellations}/${params.bookings} đơn`,
      warningTone: 'amber',
      warningTooltip: `Tỷ lệ hủy đơn cao (${Math.round((params.cancellations / params.bookings) * 100)}%)`,
    };
  }
  return {
    warningType: 'NONE',
    warningLabel: 'Không có',
    warningTone: 'none',
    warningTooltip: '',
  };
}

function parseCustomerDateMs(
  createdAtIso?: string | null,
  dmyDate?: string,
): number | null {
  if (createdAtIso) {
    const parsedIso = new Date(createdAtIso);
    if (!Number.isNaN(parsedIso.getTime())) return parsedIso.getTime();
  }
  if (dmyDate) {
    const match = dmyDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (match) {
      const d = new Date(
        Number(match[3]),
        Number(match[2]) - 1,
        Number(match[1]),
      );
      if (!Number.isNaN(d.getTime())) return d.getTime();
    }
    const parsed = new Date(dmyDate);
    if (!Number.isNaN(parsed.getTime())) return parsed.getTime();
  }
  return null;
}

export interface CustomerDetailItem {
  id: string;
  customerCode: string;
  fullName: string;
  avatar: string;
  email: string;
  phone: string;
  hasPhone: boolean;
  emailVerified: boolean;
  phoneVerified: boolean;
  date: string;
  createdAtIso: string | null;
  lastLoginAt: string | null;
  lastActive: string;
  bookings: number;
  completedBookings: number;
  cancellations: number;
  refunds: number;
  disputes: number;
  status: 'ACTIVE' | 'NEEDS_CHECK' | 'SUSPENDED';
  statusLabel: string;
  isRestricted?: boolean;
  restrictedReason?: string | null;
  restrictedAt?: string | null;
  warningType: 'NONE' | 'RESTRICTED' | 'HIGH_DISPUTE' | 'DISPUTE' | 'HIGH_CANCEL';
  warningLabel: string;
  warningTone: 'none' | 'amber' | 'red';
  warningTooltip: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  registrationSource: string;
  address: string;
  spent: number;
}

export function CustomerManagementPanel() {
  const toast = useToast();

  const [customerList, setCustomerList] = useState<CustomerDetailItem[]>([]);
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({});
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerDetailItem | null>(null);
  const [customerDetail, setCustomerDetail] = useState<CustomerDetailResponse | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState<boolean>(false);
  const [activePanelTab, setActivePanelTab] = useState<'overview' | 'booking' | 'refund' | 'dispute' | 'log'>('overview');
  const [isExpandedMore, setIsExpandedMore] = useState<boolean>(false);
  const [copiedCode, setCopiedCode] = useState<boolean>(false);

  useEffect(() => {
    if (!selectedCustomer?.id) {
      setCustomerDetail(null);
      return;
    }
    let isMounted = true;
    setIsLoadingDetail(true);
    adminStatsApi
      .getCustomerDetail(selectedCustomer.id)
      .then((res) => {
        if (isMounted && res) {
          setCustomerDetail(res);
          setSelectedCustomer((prev) => {
            if (!prev || prev.id !== selectedCustomer.id) return prev;
            const nextCancellations = res.stats.cancelledBookings ?? prev.cancellations;
            const nextDisputes = res.stats.totalDisputes;
            const nextBookings = res.stats.totalBookings;
            const nextWarning = deriveCustomerWarning({
              isRestricted: res.user?.isRestricted ?? prev.isRestricted,
              restrictedReason: res.user?.restrictedReason ?? prev.restrictedReason,
              disputes: nextDisputes,
              cancellations: nextCancellations,
              bookings: nextBookings,
            });
            return {
              ...prev,
              bookings: nextBookings,
              completedBookings: res.stats.completedBookings,
              cancellations: nextCancellations,
              refunds: res.stats.totalRefunds,
              disputes: nextDisputes,
              riskLevel:
                res.stats.riskLevel ??
                computeCustomerRiskLevel({
                  status: prev.status,
                  isRestricted: res.user?.isRestricted ?? prev.isRestricted,
                  bookings: nextBookings,
                  cancellations: nextCancellations,
                  disputes: nextDisputes,
                }),
              spent: res.stats.totalSpent,
              emailVerified:
                typeof res.user?.emailVerified === 'boolean'
                  ? res.user.emailVerified
                  : prev.emailVerified,
              phoneVerified:
                typeof res.user?.phoneVerified === 'boolean'
                  ? res.user.phoneVerified
                  : prev.phoneVerified,
              lastLoginAt:
                res.user && 'lastLoginAt' in res.user
                  ? (res.user.lastLoginAt ?? null)
                  : prev.lastLoginAt,
              lastActive:
                res.user && 'lastLoginAt' in res.user
                  ? formatDateTimeVi(res.user.lastLoginAt)
                  : prev.lastActive,
              registrationSource: res.user?.registrationSource || prev.registrationSource,
              address:
                res.user?.address && res.user.address.trim()
                  ? res.user.address.trim()
                  : prev.address,
              ...nextWarning,
            };
          });
        }
      })
      .catch((err) => {
        console.error('Lỗi khi tải chi tiết khách hàng:', err);
      })
      .finally(() => {
        if (isMounted) setIsLoadingDetail(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedCustomer?.id]);

  const handleCopyCustomerCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(true);
    toast.show(`Đã sao chép mã khách hàng: ${code}`, 'success');
    setTimeout(() => setCopiedCode(false), 2000);
  };

  // Table horizontal drag-to-scroll logic
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [scrollProgress, setScrollProgress] = useState<{ canLeft: boolean; canRight: boolean }>({
    canLeft: false,
    canRight: false,
  });
  const dragInfo = useRef({
    startX: 0,
    scrollLeft: 0,
    isDown: false,
    hasMoved: false,
  });

  const checkTableScroll = useCallback(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    const canLeft = el.scrollLeft > 5;
    const canRight = el.scrollLeft < el.scrollWidth - el.clientWidth - 5;
    setScrollProgress({ canLeft, canRight });
  }, []);

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('input, button, a, select, option')) {
      return;
    }
    const container = tableScrollRef.current;
    if (!container) return;

    dragInfo.current = {
      startX: e.pageX - container.offsetLeft,
      scrollLeft: container.scrollLeft,
      isDown: true,
      hasMoved: false,
    };
    setIsDragging(true);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragInfo.current.isDown) return;
    const container = tableScrollRef.current;
    if (!container) return;

    e.preventDefault();
    const x = e.pageX - container.offsetLeft;
    const walk = (x - dragInfo.current.startX) * 1.5;
    if (Math.abs(walk) > 4) {
      dragInfo.current.hasMoved = true;
    }
    container.scrollLeft = dragInfo.current.scrollLeft - walk;
  };

  const handleMouseUpOrLeave = () => {
    dragInfo.current.isDown = false;
    setIsDragging(false);
  };

  // KPI Metrics state directly from backend
  const [metrics, setMetrics] = useState({
    totalCustomers: 0,
    newThisMonth: 0,
    activeCustomers: 0,
    needsCheck: 0,
    bannedCustomers: 0,
    disputesOrRefunds: 0,
  });

  // Search and filters
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [verifiedFilter, setVerifiedFilter] = useState<string>('ALL');
  const [riskFilter, setRiskFilter] = useState<string>('ALL');
  const [dateRangeFilter, setDateRangeFilter] = useState<'ALL' | '7D' | '30D' | 'THIS_MONTH'>('ALL');

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Checkbox selections
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Load from real backend API
  const fetchBackendData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [resCust, resStats] = await Promise.allSettled([
        adminDirectoryApi.customers(1, 100, debouncedSearchQuery),
        adminStatsApi.get('month'),
      ]);

      let loadedCustomers: CustomerDetailItem[] = [];

      if (resCust.status === 'fulfilled' && resCust.value?.items) {
        loadedCustomers = resCust.value.items.map((c, idx) => {
          const codeIndex = String(idx + 1).padStart(4, '0');
          const rawUserStatus = (c.status || 'ACTIVE').toUpperCase();
          const userStatusMeta = getUserStatusMeta(rawUserStatus);
          const safeAvatar = sanitizeRealAvatarUrl(c.avatar);
          const normalizedStatus =
            rawUserStatus === 'BANNED' || rawUserStatus === 'SUSPENDED'
              ? 'SUSPENDED'
              : 'ACTIVE';
          const totalBookings = c.bookings || 0;
          const cancellations = c.cancelledBookings ?? 0;
          const disputes = c.disputes ?? 0;
          const isRestricted = Boolean(c.isRestricted);
          const phoneValue = c.phone?.trim() || '';
          const hasPhone = Boolean(phoneValue && phoneValue !== 'Chưa cập nhật');
          const emailVerified =
            typeof c.emailVerified === 'boolean'
              ? c.emailVerified
              : Boolean((c as { isVerified?: boolean }).isVerified);
          const phoneVerified = Boolean(c.phoneVerified);
          const lastLoginAt = c.lastLoginAt ?? null;
          const warningMeta = deriveCustomerWarning({
            isRestricted,
            restrictedReason: c.restrictedReason || null,
            disputes,
            cancellations,
            bookings: totalBookings,
          });
          const riskLevel =
            c.riskLevel ??
            computeCustomerRiskLevel({
              status: normalizedStatus,
              isRestricted,
              bookings: totalBookings,
              cancellations,
              disputes,
            });

          return {
            id: c.id,
            customerCode: `#KH${c.id ? c.id.slice(-6).toUpperCase() : codeIndex}`,
            fullName: c.fullName || 'Khách hàng',
            avatar: safeAvatar,
            email: c.email || 'Chưa có email',
            phone: hasPhone ? phoneValue : 'Chưa cập nhật',
            hasPhone,
            emailVerified,
            phoneVerified,
            date: c.date || 'Chưa rõ',
            createdAtIso: c.createdAt ?? null,
            lastLoginAt,
            lastActive: formatDateTimeVi(lastLoginAt),
            bookings: totalBookings,
            completedBookings: c.completedBookings ?? 0,
            cancellations,
            refunds: 0,
            disputes,
            status: normalizedStatus,
            statusLabel: userStatusMeta.label,
            isRestricted,
            restrictedReason: c.restrictedReason || null,
            restrictedAt: c.restrictedAt || null,
            ...warningMeta,
            riskLevel,
            registrationSource: c.registrationSource || 'Chưa xác định',
            address: c.address && c.address.trim() ? c.address.trim() : 'Chưa cập nhật',
            spent: c.spent || 0,
          };
        });
        setCustomerList(loadedCustomers);
      }

      const statsData = resStats.status === 'fulfilled' ? resStats.value : null;
      const totalCount = statsData?.customers?.total ?? loadedCustomers.length;
      const activeCount = statsData?.customers?.active ?? loadedCustomers.filter((c) => c.status === 'ACTIVE').length;
      const bannedCount = (statsData?.customers as any)?.banned ?? loadedCustomers.filter((c) => c.status === 'SUSPENDED').length;
      // The three counts below come from the stats API, over ALL customers. Counting them on the loaded
      // list was wrong: that list is capped at 100 rows and narrowed by the search box, so the cards
      // changed while the admin typed. Older backends without these fields fall back to the list.
      const customerStats = (statsData?.customers ?? {}) as {
        restricted?: number;
        newThisMonth?: number;
        withOpenIssues?: number;
      };
      const now = new Date();
      const isThisMonth = (raw?: string) => {
        if (!raw) return false;
        const dmy = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (dmy) return Number(dmy[2]) === now.getMonth() + 1 && Number(dmy[3]) === now.getFullYear();
        const d = new Date(raw);
        return !Number.isNaN(d.getTime()) && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      };
      // "Cần kiểm tra": customers under a restriction (banned/suspended ones have their own card).
      const needsCheckCount =
        customerStats.restricted ?? loadedCustomers.filter((c) => c.isRestricted && c.status !== 'SUSPENDED').length;
      const newThisMonthCount = customerStats.newThisMonth ?? loadedCustomers.filter((c) => isThisMonth(c.date)).length;
      // "Có tranh chấp / hoàn tiền": distinct customers with an open dispute or a refund still waiting
      // (not the number of cases: one customer with two cases counts once).
      const openDisp =
        customerStats.withOpenIssues ??
        (statsData?.operational?.openDisputes ?? 0) + ((statsData as any)?.kpis?.pendingRefunds?.value ?? 0);

      setMetrics({
        totalCustomers: totalCount,
        newThisMonth: newThisMonthCount,
        activeCustomers: activeCount,
        needsCheck: needsCheckCount,
        bannedCustomers: bannedCount,
        disputesOrRefunds: openDisp,
      });
    } catch (err) {
      console.error('Lỗi khi tải dữ liệu khách hàng:', err);
    } finally {
      setIsLoading(false);
    }
  }, [debouncedSearchQuery]);

  useEffect(() => {
    fetchBackendData();
  }, [fetchBackendData]);

  useEffect(() => {
    const el = tableScrollRef.current;
    if (!el) return;
    checkTableScroll();
    el.addEventListener('scroll', checkTableScroll, { passive: true });
    window.addEventListener('resize', checkTableScroll);
    return () => {
      el.removeEventListener('scroll', checkTableScroll);
      window.removeEventListener('resize', checkTableScroll);
    };
  }, [checkTableScroll, customerList, selectedCustomer]);

  // Client filtering
  const filteredCustomers = useMemo(() => {
    const now = new Date();
    const nowMs = now.getTime();
    const sevenDaysAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
    const thirtyDaysAgo = nowMs - 30 * 24 * 60 * 60 * 1000;

    return customerList.filter((item) => {
      if (searchQuery.trim()) {
        const matchName = includesVietnamese(item.fullName, searchQuery);
        const matchEmail = includesVietnamese(item.email, searchQuery);
        const matchPhone = includesVietnamese(item.phone, searchQuery);
        const matchCode = includesVietnamese(item.customerCode, searchQuery);
        if (!matchName && !matchEmail && !matchPhone && !matchCode) return false;
      }

      if (statusFilter !== 'ALL') {
        if (statusFilter === 'NEEDS_CHECK') {
          if (!item.isRestricted || item.status === 'SUSPENDED') return false;
        } else if (statusFilter !== item.status) {
          return false;
        }
      }

      if (verifiedFilter !== 'ALL') {
        if (verifiedFilter === 'VERIFIED' && !item.emailVerified) return false;
        if (verifiedFilter === 'UNVERIFIED' && item.emailVerified) return false;
      }

      if (riskFilter !== 'ALL') {
        if (riskFilter !== item.riskLevel) return false;
      }

      if (dateRangeFilter !== 'ALL') {
        const createdMs = parseCustomerDateMs(item.createdAtIso, item.date);
        if (createdMs === null) return false;
        if (dateRangeFilter === '7D' && createdMs < sevenDaysAgo) return false;
        if (dateRangeFilter === '30D' && createdMs < thirtyDaysAgo) return false;
        if (dateRangeFilter === 'THIS_MONTH') {
          const d = new Date(createdMs);
          if (
            d.getMonth() !== now.getMonth() ||
            d.getFullYear() !== now.getFullYear()
          ) {
            return false;
          }
        }
      }

      return true;
    });
  }, [
    customerList,
    searchQuery,
    statusFilter,
    verifiedFilter,
    riskFilter,
    dateRangeFilter,
  ]);

  // Pagination & display control
  const [perPage, setPerPage] = useState<number | 'all'>('all');
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Reset page when filters or perPage change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, verifiedFilter, riskFilter, dateRangeFilter, perPage]);

  const totalItems = filteredCustomers.length;
  const pageSizeNumber = perPage === 'all' ? (totalItems || 1) : perPage;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSizeNumber));

  const paginatedCustomers = useMemo(() => {
    if (perPage === 'all') return filteredCustomers;
    const startIndex = (currentPage - 1) * perPage;
    return filteredCustomers.slice(startIndex, startIndex + perPage);
  }, [filteredCustomers, currentPage, perPage]);

  // Checkbox handlers for visible items
  const allSelected = paginatedCustomers.length > 0 && paginatedCustomers.every((c) => selectedIds.has(c.id));

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
    } else {
      const next = new Set(selectedIds);
      paginatedCustomers.forEach((c) => next.add(c.id));
      setSelectedIds(next);
    }
  };

  const toggleSelectOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setSelectedIds(next);
  };

  // Actions
  const handleLockAccount = async (customer: CustomerDetailItem) => {
    const result = await Swal.fire({
      title: 'Xác nhận khóa tài khoản?',
      text: `Khách hàng ${customer.fullName} sẽ bị vô hiệu hóa quyền đặt lịch và giao dịch.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#881337',
      cancelButtonColor: '#6B7280',
      confirmButtonText: 'Khóa tài khoản',
      cancelButtonText: 'Hủy bỏ',
    });

    if (result.isConfirmed) {
      try {
        await adminDirectoryApi.banCustomer(customer.id);
        toast.show(`Đã khóa tài khoản ${customer.fullName}`, 'success');
        setCustomerList((prev) =>
          prev.map((c) =>
            c.id === customer.id
              ? { ...c, status: 'SUSPENDED', statusLabel: 'Tạm ngưng', riskLevel: 'HIGH' }
              : c,
          ),
        );
        if (selectedCustomer?.id === customer.id) {
          setSelectedCustomer((prev) =>
            prev ? { ...prev, status: 'SUSPENDED', statusLabel: 'Tạm ngưng', riskLevel: 'HIGH' } : null,
          );
        }
      } catch (err: any) {
        toast.show(err?.message || 'Không thể khóa tài khoản, vui lòng thử lại', 'error');
      }
    }
  };

  const handleUnlockAccount = async (customer: CustomerDetailItem) => {
    const result = await Swal.fire({
      title: 'Mở khóa tài khoản?',
      text: `Khách hàng ${customer.fullName} sẽ có thể tiếp tục đăng nhập và đặt lịch trên hệ thống.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#059669',
      cancelButtonColor: '#6B7280',
      confirmButtonText: 'Mở khóa',
      cancelButtonText: 'Hủy bỏ',
    });

    if (result.isConfirmed) {
      try {
        await adminDirectoryApi.unbanCustomer(customer.id);
        toast.show(`Đã mở khóa tài khoản ${customer.fullName}`, 'success');
        const applyUnlock = (c: CustomerDetailItem): CustomerDetailItem => ({
          ...c,
          status: 'ACTIVE',
          statusLabel: 'Hoạt động',
          riskLevel: computeCustomerRiskLevel({
            status: 'ACTIVE',
            isRestricted: c.isRestricted,
            bookings: c.bookings,
            cancellations: c.cancellations,
            disputes: c.disputes,
          }),
        });
        setCustomerList((prev) => prev.map((c) => (c.id === customer.id ? applyUnlock(c) : c)));
        if (selectedCustomer?.id === customer.id) {
          setSelectedCustomer((prev) => (prev ? applyUnlock(prev) : null));
        }
      } catch {
        toast.show('Không thể mở khóa tài khoản, vui lòng thử lại', 'error');
      }
    }
  };

  const handleUnrestrictAccount = async (customer: CustomerDetailItem) => {
    const result = await Swal.fire({
      title: 'Gỡ hạn chế đặt đơn?',
      text: `Khách hàng ${customer.fullName} sẽ được khôi phục quyền tạo đơn thuê mới trên sàn TàGo.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#059669',
      cancelButtonColor: '#6B7280',
      confirmButtonText: 'Gỡ hạn chế',
      cancelButtonText: 'Hủy bỏ',
    });

    if (result.isConfirmed) {
      try {
        await adminDirectoryApi.unrestrictCustomer(customer.id);
        toast.show(`Đã gỡ hạn chế đặt đơn cho ${customer.fullName}`, 'success');
        const applyUnrestrict = (c: CustomerDetailItem): CustomerDetailItem => {
          const nextWarning = deriveCustomerWarning({
            isRestricted: false,
            restrictedReason: null,
            disputes: c.disputes,
            cancellations: c.cancellations,
            bookings: c.bookings,
          });
          return {
            ...c,
            isRestricted: false,
            restrictedReason: null,
            restrictedAt: null,
            ...nextWarning,
            riskLevel: computeCustomerRiskLevel({
              status: c.status,
              isRestricted: false,
              bookings: c.bookings,
              cancellations: c.cancellations,
              disputes: c.disputes,
            }),
          };
        };
        setCustomerList((prev) => prev.map((c) => (c.id === customer.id ? applyUnrestrict(c) : c)));
        if (selectedCustomer?.id === customer.id) {
          setSelectedCustomer((prev) => (prev ? applyUnrestrict(prev) : null));
        }
      } catch {
        toast.show('Không thể gỡ hạn chế tài khoản, vui lòng thử lại', 'error');
      }
    }
  };

  const handleSuspendAccount = async (customer: CustomerDetailItem) => {
    const result = await Swal.fire({
      title: 'Tạm ngưng tài khoản?',
      text: `Tài khoản ${customer.fullName} sẽ bị tạm ngưng xử lý giao dịch.`,
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#D97706',
      cancelButtonColor: '#6B7280',
      confirmButtonText: 'Tạm ngưng',
      cancelButtonText: 'Hủy bỏ',
    });

    if (result.isConfirmed) {
      try {
        await adminDirectoryApi.banCustomer(customer.id);
        toast.show(`Đã tạm ngưng tài khoản ${customer.fullName}`, 'info');
        setCustomerList((prev) =>
          prev.map((c) =>
            c.id === customer.id
              ? { ...c, status: 'SUSPENDED', statusLabel: 'Tạm ngưng', riskLevel: 'HIGH' }
              : c,
          ),
        );
        if (selectedCustomer?.id === customer.id) {
          setSelectedCustomer((prev) =>
            prev ? { ...prev, status: 'SUSPENDED', statusLabel: 'Tạm ngưng', riskLevel: 'HIGH' } : null,
          );
        }
      } catch {
        toast.show('Không thể tạm ngưng tài khoản', 'error');
      }
    }
  };

  const handleExportData = () => {
    if (filteredCustomers.length === 0) {
      toast.show('Không có dữ liệu khách hàng để xuất', 'warning');
      return;
    }
    const headers = ['Mã KH', 'Họ tên', 'Email', 'SĐT', 'Ngày tham gia', 'Booking', 'Hủy đơn', 'Hoàn thành', 'Tranh chấp', 'Xác thực Email', 'Trạng thái'];
    const rows = filteredCustomers.map((c) => [
      c.customerCode,
      `"${c.fullName.replace(/"/g, '""')}"`,
      c.email,
      c.phone,
      c.date,
      c.bookings,
      c.cancellations,
      c.completedBookings,
      c.disputes,
      c.emailVerified ? 'Đã xác thực Email' : 'Chưa xác thực',
      c.statusLabel,
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,\uFEFF' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `danh_sach_khach_hang_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.show('Đã xuất file dữ liệu khách hàng thành công!', 'success');
  };

  return (
    <div className="lume-cust-container">
      {/* 1. Header */}
      <div className="lume-cust-header">
        <h1 className="lume-cust-title">Khách hàng</h1>
        <p className="lume-cust-subtitle">
          Quản lý tài khoản khách hàng, trạng thái hoạt động và các rủi ro phát sinh trên nền tảng.
        </p>
      </div>

      {/* 2. 6 KPI Cards Grid */}
      <div className="lume-cust-kpi-grid-6">
        {/* Card 1: Tổng tài khoản khách hàng */}
        <div className="lume-cust-kpi-card">
          <div className="lume-cust-kpi-top">
            <div className="lume-cust-kpi-icon-wrap pink">
              <User size={15} />
            </div>
            <span className="lume-cust-kpi-label">Tổng tài khoản khách hàng</span>
          </div>
          <div className="lume-cust-kpi-value">{metrics.totalCustomers.toLocaleString('vi-VN')}</div>
          <div className="lume-cust-kpi-trend">
            <span className="lume-cust-kpi-subtext">Tổng tài khoản trên hệ thống</span>
          </div>
        </div>

        {/* Card 2: Khách mới tháng này */}
        <div className="lume-cust-kpi-card">
          <div className="lume-cust-kpi-top">
            <div className="lume-cust-kpi-icon-wrap green">
              <UserPlus size={15} />
            </div>
            <span className="lume-cust-kpi-label">Khách mới tháng này</span>
          </div>
          <div className="lume-cust-kpi-value">{metrics.newThisMonth.toLocaleString('vi-VN')}</div>
          <div className="lume-cust-kpi-trend positive">
            <span className="lume-cust-kpi-subtext">
              {metrics.totalCustomers > 0
                ? `Chiếm ${Math.round((metrics.newThisMonth / metrics.totalCustomers) * 100)}% tổng khách hàng`
                : 'Chưa có đăng ký mới'}
            </span>
          </div>
        </div>

        {/* Card 3: Đang hoạt động */}
        <div className="lume-cust-kpi-card">
          <div className="lume-cust-kpi-top">
            <div className="lume-cust-kpi-icon-wrap green-solid">
              <Check size={14} strokeWidth={3} />
            </div>
            <span className="lume-cust-kpi-label">Đang hoạt động</span>
          </div>
          <div className="lume-cust-kpi-value">{metrics.activeCustomers.toLocaleString('vi-VN')}</div>
          <div className="lume-cust-kpi-trend positive">
            <span className="lume-cust-kpi-subtext">
              {metrics.totalCustomers > 0
                ? `${Math.round((metrics.activeCustomers / metrics.totalCustomers) * 100)}% tổng tài khoản`
                : 'Chưa có dữ liệu'}
            </span>
          </div>
        </div>

        {/* Card 4: Cần kiểm tra */}
        <div className="lume-cust-kpi-card">
          <div className="lume-cust-kpi-top">
            <div className="lume-cust-kpi-icon-wrap red">
              <AlertCircle size={15} />
            </div>
            <span className="lume-cust-kpi-label">Cần kiểm tra</span>
          </div>
          <div className="lume-cust-kpi-value">{metrics.needsCheck.toLocaleString('vi-VN')}</div>
          <div className={`lume-cust-kpi-trend ${metrics.needsCheck > 0 ? 'alert' : ''}`}>
            <span className="lume-cust-kpi-subtext">
              {metrics.needsCheck > 0 ? 'Tài khoản cần rà soát' : 'Không có tài khoản cảnh báo'}
            </span>
          </div>
        </div>

        {/* Card 5: Bị khóa / tạm ngưng */}
        <div className="lume-cust-kpi-card">
          <div className="lume-cust-kpi-top">
            <div className="lume-cust-kpi-icon-wrap red">
              <Lock size={15} />
            </div>
            <span className="lume-cust-kpi-label">Bị khóa / tạm ngưng</span>
          </div>
          <div className="lume-cust-kpi-value">{metrics.bannedCustomers.toLocaleString('vi-VN')}</div>
          <div className={`lume-cust-kpi-trend ${metrics.bannedCustomers > 0 ? 'alert' : ''}`}>
            <span className="lume-cust-kpi-subtext">
              {metrics.totalCustomers > 0 && metrics.bannedCustomers > 0
                ? `${Math.round((metrics.bannedCustomers / metrics.totalCustomers) * 100)}% tổng tài khoản`
                : 'Không có tài khoản bị khóa'}
            </span>
          </div>
        </div>

        {/* Card 6: Có tranh chấp / hoàn tiền */}
        <div className="lume-cust-kpi-card">
          <div className="lume-cust-kpi-top">
            <div className="lume-cust-kpi-icon-wrap red">
              <AlertCircle size={15} />
            </div>
            <span className="lume-cust-kpi-label">Có tranh chấp / hoàn tiền</span>
          </div>
          <div className="lume-cust-kpi-value">{metrics.disputesOrRefunds.toLocaleString('vi-VN')}</div>
          <div className={`lume-cust-kpi-trend ${metrics.disputesOrRefunds > 0 ? 'alert' : ''}`}>
            <span className="lume-cust-kpi-subtext">
              {metrics.disputesOrRefunds > 0 ? 'Cần theo dõi xử lý' : 'Không có vụ việc tồn đọng'}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Split Layout: Main Table Card & Right Side Detail Panel */}
      <div className="lume-cust-split-layout">
        {/* Left Side: Table & Filters */}
        <div className="lume-cust-main-table-card">
          {/* Filters Area */}
          <div className="lume-cust-filter-container">
            {/* Search Input */}
            <div className="lume-cust-search-box">
              <Search size={16} />
              <input
                type="text"
                placeholder="Tìm kiếm theo tên, email, số điện thoại, mã khách hàng..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            {/* Filter Dropdowns + Export Button */}
            <div className="lume-cust-filters-row">
              {/* Dropdown 1: Trạng thái tài khoản */}
              <div className="lume-cust-select-group">
                <label className="lume-cust-select-label">Trạng thái tài khoản</label>
                <select
                  className="lume-cust-select-input"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="ALL">Tất cả</option>
                  <option value="ACTIVE">Hoạt động</option>
                  <option value="NEEDS_CHECK">Cần kiểm tra</option>
                  <option value="SUSPENDED">Tạm ngưng</option>
                </select>
              </div>

              {/* Dropdown 2: Xác thực Email */}
              <div className="lume-cust-select-group">
                <label className="lume-cust-select-label" htmlFor="cust-email-verify-filter">
                  Xác thực Email
                </label>
                <select
                  id="cust-email-verify-filter"
                  className="lume-cust-select-input"
                  value={verifiedFilter}
                  onChange={(e) => setVerifiedFilter(e.target.value)}
                >
                  <option value="ALL">Tất cả</option>
                  <option value="VERIFIED">Đã xác thực Email</option>
                  <option value="UNVERIFIED">Chưa xác thực</option>
                </select>
              </div>

              {/* Dropdown 3: Mức độ rủi ro */}
              <div className="lume-cust-select-group">
                <label className="lume-cust-select-label" htmlFor="cust-risk-filter">
                  Mức độ rủi ro
                </label>
                <select
                  id="cust-risk-filter"
                  className="lume-cust-select-input"
                  value={riskFilter}
                  onChange={(e) => setRiskFilter(e.target.value)}
                >
                  <option value="ALL">Tất cả</option>
                  <option value="LOW">Thấp</option>
                  <option value="MEDIUM">Trung bình</option>
                  <option value="HIGH">Cao</option>
                </select>
              </div>

              {/* Dropdown 4: Khoảng thời gian đăng ký */}
              <div className="lume-cust-select-group">
                <label className="lume-cust-select-label" htmlFor="cust-date-range-filter">
                  Khoảng thời gian đăng ký
                </label>
                <select
                  id="cust-date-range-filter"
                  className="lume-cust-select-input"
                  value={dateRangeFilter}
                  onChange={(e) =>
                    setDateRangeFilter(
                      e.target.value as 'ALL' | '7D' | '30D' | 'THIS_MONTH',
                    )
                  }
                >
                  <option value="ALL">Tất cả thời gian</option>
                  <option value="7D">7 ngày qua</option>
                  <option value="30D">30 ngày qua</option>
                  <option value="THIS_MONTH">Tháng này</option>
                </select>
              </div>

              {/* Button 5: Xuất dữ liệu */}
              <button
                type="button"
                className="lume-cust-export-btn"
                onClick={handleExportData}
              >
                <Download size={14} />
                <span>Xuất dữ liệu</span>
              </button>
            </div>
          </div>

          {/* Table Card */}
          <div className="lume-cust-table-card">
            {/* Scroll Navigation Bar when table overflows horizontally */}
            {(scrollProgress.canLeft || scrollProgress.canRight) && (
              <div className="lume-cust-table-top-bar">
                <div className="lume-cust-drag-hint">
                  <MoveHorizontal size={13} />
                  <span>Kéo chuột trên bảng hoặc dùng nút để cuộn ngang</span>
                </div>
                <div className="lume-cust-top-scroll-nav">
                  <button
                    type="button"
                    className="lume-cust-top-scroll-btn"
                    disabled={!scrollProgress.canLeft}
                    onClick={() => tableScrollRef.current?.scrollBy({ left: -260, behavior: 'smooth' })}
                    title="Cuộn bảng sang trái"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="lume-cust-top-scroll-btn"
                    disabled={!scrollProgress.canRight}
                    onClick={() => tableScrollRef.current?.scrollBy({ left: 260, behavior: 'smooth' })}
                    title="Cuộn bảng sang phải"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            )}

            <div
              ref={tableScrollRef}
              className={`lume-cust-table-wrap ${isDragging ? 'is-dragging' : ''}`}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUpOrLeave}
              onMouseLeave={handleMouseUpOrLeave}
            >
              <table className="lume-cust-table">
                <thead>
                  <tr>
                    <th style={{ width: 34, textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        className="lume-cust-cb"
                        checked={allSelected}
                        onChange={toggleSelectAll}
                      />
                    </th>
                    <th>Khách hàng</th>
                    <th>Liên hệ</th>
                    <th>Ngày tham gia</th>
                    <th style={{ textAlign: 'center' }}>Booking</th>
                    <th style={{ textAlign: 'center' }}>Hủy đơn</th>
                    <th style={{ textAlign: 'center' }}>Hoàn thành</th>
                    <th style={{ textAlign: 'center' }}>Tranh chấp</th>
                    <th>Xác thực Email</th>
                    <th>Trạng thái</th>
                    <th>Cảnh báo</th>
                    <th style={{ textAlign: 'center' }}>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={12} style={{ textAlign: 'center', padding: '36px 0', color: '#6B7280' }}>
                        Đang tải danh sách khách hàng từ hệ thống...
                      </td>
                    </tr>
                  ) : paginatedCustomers.length === 0 ? (
                    <tr>
                      <td colSpan={12} style={{ textAlign: 'center', padding: '36px 0', color: '#6B7280' }}>
                        {searchQuery.trim()
                          ? 'Không tìm thấy khách hàng nào phù hợp với từ khóa tìm kiếm.'
                          : 'Không có dữ liệu khách hàng nào trong hệ thống.'}
                      </td>
                    </tr>
                  ) : (
                    paginatedCustomers.map((cust) => {
                      const isSelected = selectedCustomer?.id === cust.id;
                      const isChecked = selectedIds.has(cust.id);

                      return (
                        <tr
                          key={cust.id}
                          className={isSelected ? 'is-selected' : ''}
                          onClick={() => {
                            if (dragInfo.current.hasMoved) {
                              dragInfo.current.hasMoved = false;
                              return;
                            }
                            setSelectedCustomer((prev) => (prev?.id === cust.id ? null : cust));
                          }}
                        >
                        {/* Checkbox */}
                        <td
                          style={{ textAlign: 'center' }}
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                        >
                          <input
                            type="checkbox"
                            className="lume-cust-cb"
                            checked={isChecked}
                            onChange={() => toggleSelectOne(cust.id)}
                          />
                        </td>

                        {/* Khách hàng */}
                        <td>
                          <div className="lume-cust-user-row">
                            {cust.avatar && !failedAvatars[cust.id] ? (
                              <img
                                src={cust.avatar}
                                alt={cust.fullName}
                                className="lume-cust-avatar-img"
                                onError={() =>
                                  setFailedAvatars((prev) => ({ ...prev, [cust.id]: true }))
                                }
                              />
                            ) : (
                              <div
                                className="lume-cust-avatar-initials"
                                style={{ background: '#F3F4F6' }}
                                aria-hidden="true"
                              />
                            )}
                            <div className="lume-cust-user-text">
                              <span className="lume-cust-full-name">{cust.fullName}</span>
                              <span className="lume-cust-subcode">{cust.customerCode}</span>
                            </div>
                          </div>
                        </td>

                        {/* Liên hệ */}
                        <td>
                          <div className="lume-cust-contact-box">
                            <span className="lume-cust-contact-email">{cust.email}</span>
                            <span className="lume-cust-contact-phone">{cust.phone}</span>
                          </div>
                        </td>

                        {/* Ngày tham gia */}
                        <td style={{ color: '#4B5563' }}>{cust.date}</td>

                        {/* Booking */}
                        <td className="lume-cust-stat-num">{cust.bookings}</td>

                        {/* Hủy đơn */}
                        <td className="lume-cust-stat-num">{cust.cancellations}</td>

                        {/* Hoàn thành */}
                        <td className="lume-cust-stat-num">{cust.completedBookings}</td>

                        {/* Tranh chấp */}
                        <td className="lume-cust-stat-num">{cust.disputes}</td>

                        {/* Xác thực Email */}
                        <td>
                          {cust.emailVerified ? (
                            <span
                              className="lume-cust-pill-verified"
                              title="Email đã xác thực qua OTP hoặc Google OAuth"
                            >
                              <span className="lume-cust-dot-icon" />
                              Đã xác thực Email
                            </span>
                          ) : (
                            <span
                              className="lume-cust-pill-unverified"
                              title="Tài khoản chưa hoàn tất xác thực email"
                            >
                              <span className="lume-cust-dot-icon" />
                              Chưa xác thực
                            </span>
                          )}
                        </td>

                        {/* Trạng thái */}
                        <td>
                          {cust.status === 'ACTIVE' ? (
                            <span className="lume-cust-status-pill active">Hoạt động</span>
                          ) : cust.status === 'NEEDS_CHECK' ? (
                            <span className="lume-cust-status-pill needs_check">Cần kiểm tra</span>
                          ) : (
                            <span className="lume-cust-status-pill suspended">Tạm ngưng</span>
                          )}
                        </td>

                        {/* Cảnh báo */}
                        <td>
                          {cust.warningTone === 'none' ? (
                            <span className="lume-cust-warning-text">Không có</span>
                          ) : cust.warningTone === 'red' ? (
                            <span
                              className="lume-cust-warning-badge red"
                              title={cust.warningTooltip}
                            >
                              <span className="lume-cust-dot-icon" />
                              {cust.warningLabel}
                            </span>
                          ) : (
                            <span
                              className="lume-cust-warning-badge amber"
                              title={cust.warningTooltip}
                            >
                              <AlertTriangle size={12} />
                              {cust.warningLabel}
                            </span>
                          )}
                        </td>

                        {/* Thao tác */}
                        <td
                          style={{ textAlign: 'center' }}
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                        >
                          <button
                            type="button"
                            className="lume-cust-more-btn"
                            title="Thao tác"
                            onClick={() => setSelectedCustomer((prev) => (prev?.id === cust.id ? null : cust))}
                          >
                            •••
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

          {/* Pagination Footer */}
          <div className="lume-cust-pagination-bar">
            <div className="lume-cust-page-summary">
              {perPage === 'all' ? (
                <span>Đang hiển thị <strong>tất cả {totalItems}</strong> khách hàng</span>
              ) : (
                <span>
                  Hiển thị <strong>{totalItems === 0 ? 0 : (currentPage - 1) * (perPage as number) + 1} - {Math.min(currentPage * (perPage as number), totalItems)}</strong> của <strong>{totalItems}</strong> khách hàng
                </span>
              )}
            </div>

            <div className="lume-cust-page-btns">
              {perPage !== 'all' && totalPages > 1 && (
                <>
                  <button
                    type="button"
                    className="lume-cust-pbtn"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    title="Trang trước"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  {Array.from({ length: Math.min(totalPages, 5) }, (_, idx) => idx + 1).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`lume-cust-pbtn ${currentPage === p ? 'active' : ''}`}
                      onClick={() => setCurrentPage(p)}
                    >
                      {p}
                    </button>
                  ))}
                  {totalPages > 5 && (
                    <>
                      <span style={{ padding: '0 4px', color: '#9CA3AF' }}>...</span>
                      <button
                        type="button"
                        className={`lume-cust-pbtn ${currentPage === totalPages ? 'active' : ''}`}
                        onClick={() => setCurrentPage(totalPages)}
                      >
                        {totalPages}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="lume-cust-pbtn"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    title="Trang sau"
                  >
                    <ChevronRight size={14} />
                  </button>
                </>
              )}

              <select
                className="lume-cust-per-page"
                value={perPage}
                onChange={(e) => {
                  const val = e.target.value;
                  setPerPage(val === 'all' ? 'all' : Number(val));
                }}
              >
                <option value="all">Hiển thị hết (Tất cả)</option>
                <option value={8}>8 / trang</option>
                <option value={15}>15 / trang</option>
                <option value={30}>30 / trang</option>
              </select>
            </div>
          </div>
        </div>

        {/* Right Side: Thông tin khách hàng (Docked Panel) */}
        {selectedCustomer && (
          <div className="lume-cust-detail-panel">
            {/* Header */}
            <div className="lume-cust-panel-header">
              <div className="lume-cust-panel-title-wrap">
                <h3 className="lume-cust-panel-title">Thông tin khách hàng</h3>
                <span className="lume-cust-panel-badge-id">{selectedCustomer.customerCode}</span>
              </div>
              <button
                type="button"
                className="lume-cust-panel-close"
                onClick={() => setSelectedCustomer(null)}
                title="Đóng bảng chi tiết"
              >
                <X size={16} />
              </button>
            </div>

            {/* Profile Card */}
            <div className="lume-cust-panel-profile">
              <div className="lume-cust-avatar-wrapper">
                {selectedCustomer.avatar && !failedAvatars[selectedCustomer.id] ? (
                  <img
                    src={selectedCustomer.avatar}
                    alt={selectedCustomer.fullName}
                    className="lume-cust-panel-avatar"
                    onError={() =>
                      setFailedAvatars((prev) => ({
                        ...prev,
                        [selectedCustomer.id]: true,
                      }))
                    }
                  />
                ) : (
                  <div
                    className="lume-cust-avatar-initials"
                    style={{ width: 50, height: 50, background: '#F3F4F6' }}
                    aria-hidden="true"
                  />
                )}
                <div
                  className={`lume-cust-status-dot-indicator ${
                    selectedCustomer.status === 'ACTIVE'
                      ? 'active'
                      : selectedCustomer.status === 'NEEDS_CHECK'
                      ? 'needs_check'
                      : 'suspended'
                  }`}
                  title={selectedCustomer.statusLabel}
                />
              </div>

              <div className="lume-cust-panel-meta">
                <div className="lume-cust-panel-name-row">
                  <h4 className="lume-cust-panel-name" title={selectedCustomer.fullName}>
                    {selectedCustomer.fullName}
                  </h4>
                </div>
                <div className="lume-cust-panel-code-row">
                  <span className="lume-cust-panel-code">{selectedCustomer.customerCode}</span>
                  <button
                    type="button"
                    className="lume-cust-copy-btn"
                    onClick={() => handleCopyCustomerCode(selectedCustomer.customerCode)}
                    title="Sao chép mã khách hàng"
                  >
                    {copiedCode ? <Check size={12} color="#059669" /> : <Copy size={12} />}
                  </button>
                </div>
                <div className="lume-cust-panel-tags-row">
                  {selectedCustomer.emailVerified ? (
                    <span
                      className="lume-cust-pill-verified-modern"
                      title="Xác thực qua OTP Email hoặc Google OAuth"
                    >
                      <BadgeCheck size={12} />
                      Đã xác thực Email
                    </span>
                  ) : (
                    <span
                      className="lume-cust-pill-unverified-modern"
                      title="Tài khoản chưa hoàn tất xác thực email"
                    >
                      <Clock3 size={12} />
                      Chưa xác thực Email
                    </span>
                  )}
                  <span
                    className={`lume-cust-status-pill ${
                      selectedCustomer.status === 'ACTIVE'
                        ? 'active'
                        : selectedCustomer.status === 'NEEDS_CHECK'
                        ? 'needs_check'
                        : 'suspended'
                    }`}
                    style={{ fontSize: 10, padding: '2px 7px' }}
                  >
                    {selectedCustomer.statusLabel}
                  </span>
                </div>
              </div>
            </div>

            {/* Restricted Banner (Overdue T+2h) */}
            {selectedCustomer.isRestricted && (
              <div
                style={{
                  margin: '10px 0 4px',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  backgroundColor: '#FFFBEB',
                  border: '1px solid #FCD34D',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#B45309', fontWeight: 700, fontSize: '12.5px' }}>
                  <AlertTriangle size={14} />
                  <span>Đang bị hạn chế quyền đặt đơn mới</span>
                </div>
                <div style={{ fontSize: '11.5px', color: '#78350F', lineHeight: 1.45 }}>
                  {selectedCustomer.restrictedReason || 'Khách hàng trễ hạn trả trang phục quá 2 giờ.'}
                </div>
                <button
                  type="button"
                  onClick={() => void handleUnrestrictAccount(selectedCustomer)}
                  style={{
                    alignSelf: 'flex-start',
                    backgroundColor: '#059669',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: '7px',
                    padding: '6px 12px',
                    fontSize: '11.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                  }}
                >
                  <CheckCircle size={13} />
                  <span>Gỡ hạn chế đặt đơn</span>
                </button>
              </div>
            )}

            {/* Contact Information */}
            <div className="lume-cust-panel-contacts">
              <div className="lume-cust-contact-line">
                <div className="lume-cust-contact-line-left">
                  <div className="lume-cust-contact-icon-wrap">
                    <Mail size={12} />
                  </div>
                  <span className="lume-cust-contact-text">{selectedCustomer.email}</span>
                </div>
                {selectedCustomer.emailVerified ? (
                  <span
                    className="lume-cust-pill-verified-modern"
                    title="Xác thực qua OTP Email hoặc Google OAuth"
                  >
                    <BadgeCheck size={11} />
                    Đã xác thực
                  </span>
                ) : (
                  <span
                    className="lume-cust-pill-unverified-modern"
                    title="Chưa xác thực Email"
                  >
                    <Clock3 size={11} />
                    Chưa xác thực
                  </span>
                )}
              </div>

              <div className="lume-cust-contact-line">
                <div className="lume-cust-contact-line-left">
                  <div className="lume-cust-contact-icon-wrap">
                    <Phone size={12} />
                  </div>
                  <span className="lume-cust-contact-text">{selectedCustomer.phone}</span>
                </div>
                {selectedCustomer.phoneVerified ? (
                  <span
                    className="lume-cust-pill-verified-modern"
                    title="Đã xác thực qua SMS OTP"
                  >
                    <BadgeCheck size={11} />
                    Xác thực SMS
                  </span>
                ) : selectedCustomer.hasPhone ? (
                  <span
                    className="lume-cust-pill-neutral-modern"
                    title="SĐT đã chuẩn hóa & kiểm tra duy nhất để liên hệ giao nhận; chưa bật xác thực SMS OTP"
                  >
                    Liên hệ
                  </span>
                ) : null}
              </div>

              <div className="lume-cust-contact-line">
                <div className="lume-cust-contact-line-left">
                  <div className="lume-cust-contact-icon-wrap">
                    <CalendarDays size={12} />
                  </div>
                  <span className="lume-cust-contact-label">Ngày tham gia</span>
                </div>
                <strong>{selectedCustomer.date}</strong>
              </div>

              <div className="lume-cust-contact-line">
                <div className="lume-cust-contact-line-left">
                  <div className="lume-cust-contact-icon-wrap">
                    <Clock3 size={12} />
                  </div>
                  <span className="lume-cust-contact-label">Hoạt động gần nhất</span>
                </div>
                <strong>{selectedCustomer.lastActive}</strong>
              </div>

              <div className="lume-cust-contact-line">
                <div className="lume-cust-contact-line-left">
                  <div className="lume-cust-contact-icon-wrap">
                    <CreditCard size={12} />
                  </div>
                  <span className="lume-cust-contact-label">Tổng chi tiêu</span>
                </div>
                <strong style={{ color: '#881337' }}>
                  {selectedCustomer.spent ? `${selectedCustomer.spent.toLocaleString('vi-VN')} đ` : '0 đ'}
                </strong>
              </div>
            </div>

            {/* Navigation Tabs */}
            <div className="lume-cust-panel-tabs">
              <button
                type="button"
                className={`lume-cust-panel-tab ${activePanelTab === 'overview' ? 'active' : ''}`}
                onClick={() => setActivePanelTab('overview')}
              >
                Tổng quan
              </button>
              <button
                type="button"
                className={`lume-cust-panel-tab ${activePanelTab === 'booking' ? 'active' : ''}`}
                onClick={() => setActivePanelTab('booking')}
              >
                Booking
                <span className="lume-cust-tab-count">
                  {customerDetail ? customerDetail.stats.totalBookings : selectedCustomer.bookings}
                </span>
              </button>
              <button
                type="button"
                className={`lume-cust-panel-tab ${activePanelTab === 'refund' ? 'active' : ''}`}
                onClick={() => setActivePanelTab('refund')}
              >
                Hoàn tiền
                <span className="lume-cust-tab-count">
                  {customerDetail ? customerDetail.stats.totalRefunds : selectedCustomer.refunds}
                </span>
              </button>
              <button
                type="button"
                className={`lume-cust-panel-tab ${activePanelTab === 'dispute' ? 'active' : ''}`}
                onClick={() => setActivePanelTab('dispute')}
              >
                Tranh chấp
                <span className="lume-cust-tab-count">
                  {customerDetail ? customerDetail.stats.totalDisputes : selectedCustomer.disputes}
                </span>
              </button>
              <button
                type="button"
                className={`lume-cust-panel-tab ${activePanelTab === 'log' ? 'active' : ''}`}
                onClick={() => setActivePanelTab('log')}
              >
                Nhật ký
              </button>
            </div>

            {/* Tab 1: Tổng quan */}
            {activePanelTab === 'overview' && (
              <>
                {/* 5 Mini Stat Boxes with Modern Tinted Icon Wrappers */}
                <div className="lume-cust-panel-stats-grid">
                  {/* Box 1: Tổng booking */}
                  <div className="lume-cust-panel-stat-box">
                    <div className="lume-cust-panel-stat-header">
                      <div className="lume-cust-stat-icon-wrap pink">
                        <CalendarDays size={14} />
                      </div>
                      <span className="lume-cust-panel-stat-title">Tổng booking</span>
                    </div>
                    <div className="lume-cust-panel-stat-val">
                      {customerDetail ? customerDetail.stats.totalBookings : selectedCustomer.bookings}
                    </div>
                  </div>

                  {/* Box 2: Đã hoàn thành */}
                  <div className="lume-cust-panel-stat-box">
                    <div className="lume-cust-panel-stat-header">
                      <div className="lume-cust-stat-icon-wrap green">
                        <CheckCircle2 size={14} />
                      </div>
                      <span className="lume-cust-panel-stat-title">Đã hoàn thành</span>
                    </div>
                    <div className="lume-cust-panel-stat-val">
                      {customerDetail ? customerDetail.stats.completedBookings : selectedCustomer.completedBookings}
                    </div>
                  </div>

                  {/* Box 3: Đã hủy */}
                  <div className="lume-cust-panel-stat-box">
                    <div className="lume-cust-panel-stat-header">
                      <div className="lume-cust-stat-icon-wrap red">
                        <XCircle size={14} />
                      </div>
                      <span className="lume-cust-panel-stat-title">Đã hủy đơn</span>
                    </div>
                    <div className="lume-cust-panel-stat-val">
                      {customerDetail?.stats.cancelledBookings ?? selectedCustomer.cancellations}
                    </div>
                  </div>

                  {/* Box 4: Hoàn tiền */}
                  <div className="lume-cust-panel-stat-box">
                    <div className="lume-cust-panel-stat-header">
                      <div className="lume-cust-stat-icon-wrap amber">
                        <RotateCcw size={14} />
                      </div>
                      <span className="lume-cust-panel-stat-title">Hoàn tiền</span>
                    </div>
                    <div className="lume-cust-panel-stat-val">
                      {customerDetail ? customerDetail.stats.totalRefunds : selectedCustomer.refunds}
                    </div>
                  </div>

                  {/* Box 5: Tranh chấp */}
                  <div className="lume-cust-panel-stat-box" style={{ gridColumn: 'span 2' }}>
                    <div className="lume-cust-panel-stat-header">
                      <div className="lume-cust-stat-icon-wrap wine">
                        <ShieldAlert size={14} />
                      </div>
                      <span className="lume-cust-panel-stat-title">Tranh chấp & Khiếu nại</span>
                    </div>
                    <div className="lume-cust-panel-stat-val">
                      {customerDetail ? customerDetail.stats.totalDisputes : selectedCustomer.disputes}
                    </div>
                  </div>
                </div>

                {/* Additional Information with Modern Icons */}
                <div className="lume-cust-panel-additional">
                  <h5 className="lume-cust-additional-title">Thông tin bổ sung</h5>

                  <div className="lume-cust-additional-row">
                    <div className="lume-cust-additional-row-left">
                      <Globe size={13} color="#881337" />
                      <span>Nguồn đăng ký</span>
                    </div>
                    <strong>{selectedCustomer.registrationSource}</strong>
                  </div>

                  <div className="lume-cust-additional-row">
                    <div className="lume-cust-additional-row-left">
                      <MapPin size={13} color="#881337" />
                      <span>Địa chỉ</span>
                    </div>
                    <strong>{selectedCustomer.address}</strong>
                  </div>

                  {/* Expanded system details */}
                  {isExpandedMore && (
                    <>
                      <div className="lume-cust-additional-row" style={{ paddingTop: 4, borderTop: '1px dashed #E5E7EB' }}>
                        <div className="lume-cust-additional-row-left">
                          <User size={13} color="#881337" />
                          <span>Mã hệ thống (ID)</span>
                        </div>
                        <strong style={{ fontSize: 10.5, fontFamily: 'monospace' }}>{selectedCustomer.id}</strong>
                      </div>

                      <div className="lume-cust-additional-row">
                        <div className="lume-cust-additional-row-left">
                          <Shield size={13} color="#881337" />
                          <span>Mức độ rủi ro</span>
                        </div>
                        <strong
                          title="Cao: bị khóa/hạn chế hoặc ≥ 3 tranh chấp; Trung bình: 1–2 tranh chấp hoặc hủy ≥ 50% (từ 3 đơn); Thấp: còn lại"
                          style={{ color: selectedCustomer.riskLevel === 'HIGH' ? '#DC2626' : selectedCustomer.riskLevel === 'MEDIUM' ? '#D97706' : '#059669' }}
                        >
                          {selectedCustomer.riskLevel === 'LOW' ? 'Thấp (An toàn)' : selectedCustomer.riskLevel === 'MEDIUM' ? 'Trung bình' : 'Cao'}
                        </strong>
                      </div>

                      <div className="lume-cust-additional-row">
                        <div className="lume-cust-additional-row-left">
                          <Activity size={13} color="#881337" />
                          <span>Trạng thái tài khoản</span>
                        </div>
                        <strong>{selectedCustomer.statusLabel}</strong>
                      </div>

                      <div className="lume-cust-additional-row">
                        <div className="lume-cust-additional-row-left">
                          <CreditCard size={13} color="#881337" />
                          <span>Tổng chi tiêu tích lũy</span>
                        </div>
                        <strong style={{ color: '#881337' }}>
                          {(customerDetail ? customerDetail.stats.totalSpent : selectedCustomer.spent).toLocaleString('vi-VN')} đ
                        </strong>
                      </div>
                    </>
                  )}

                  <button
                    type="button"
                    className="lume-cust-see-more-btn"
                    onClick={() => setIsExpandedMore((prev) => !prev)}
                  >
                    <span>{isExpandedMore ? 'Thu gọn bớt' : 'Xem thêm chi tiết'}</span>
                    <ChevronDown
                      size={13}
                      style={{
                        transform: isExpandedMore ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 0.2s',
                      }}
                    />
                  </button>
                </div>
              </>
            )}

            {/* Tab 2: Booking */}
            {activePanelTab === 'booking' && (
              <div className="lume-cust-tab-list">
                {isLoadingDetail ? (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: '#6B7280', fontSize: 12 }}>
                    Đang tải dữ liệu đơn thuê thực tế...
                  </div>
                ) : customerDetail && customerDetail.bookings.length > 0 ? (
                  customerDetail.bookings.map((b) => (
                    <div key={b.id} className="lume-cust-tab-card">
                      <div className="lume-cust-tab-card-header">
                        <span className="lume-cust-tab-card-title">
                          Đơn thuê {b.bookingCode}
                        </span>
                        <span className={`lume-cust-pill-${b.status === 'COMPLETED' ? 'verified' : 'unverified'}-modern`}>
                          {getBookingStatusLabel(b.status)}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: '#6B7280', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Ngày tạo: {b.createdAt ? new Date(b.createdAt).toLocaleDateString('vi-VN') : selectedCustomer.date}</span>
                        <strong style={{ color: '#111827' }}>
                          {(b.totalAmount || 0).toLocaleString('vi-VN')} đ
                        </strong>
                      </div>
                      {b.items && b.items.length > 0 && (
                        <div style={{ marginTop: 4, fontSize: 10.5, color: '#4B5563' }}>
                          {b.items.map((item: any) => item.productName || item.title).filter(Boolean).join(', ')}
                        </div>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="lume-cust-tab-empty">
                    <div className="lume-cust-empty-icon">
                      <ShoppingBag size={22} />
                    </div>
                    <p className="lume-cust-empty-title">Chưa có đơn booking nào</p>
                    <p className="lume-cust-empty-sub">Khách hàng này chưa thực hiện giao dịch đặt thuê trang phục nào trên hệ thống.</p>
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Hoàn tiền */}
            {activePanelTab === 'refund' && (
              <div className="lume-cust-tab-list">
                {isLoadingDetail ? (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: '#6B7280', fontSize: 12 }}>
                    Đang tải yêu cầu hoàn tiền...
                  </div>
                ) : customerDetail && customerDetail.refunds.length > 0 ? (
                  customerDetail.refunds.map((r) => (
                    <div key={r.id} className="lume-cust-tab-card">
                      <div className="lume-cust-tab-card-header">
                        <span className="lume-cust-tab-card-title">Yêu cầu hoàn cọc {r.refundCode}</span>
                        <span className="lume-cust-pill-unverified-modern">
                          {getRefundStatusMeta(r.status === 'SUCCESS' ? 'COMPLETED' : r.status).label}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, color: '#6B7280', display: 'flex', justifyContent: 'space-between' }}>
                        <span>Thời gian: {r.createdAt ? new Date(r.createdAt).toLocaleDateString('vi-VN') : selectedCustomer.lastActive}</span>
                        <strong style={{ color: '#D97706' }}>{(r.amount || 0).toLocaleString('vi-VN')} đ</strong>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="lume-cust-tab-empty">
                    <div className="lume-cust-empty-icon">
                      <RotateCcw size={22} />
                    </div>
                    <p className="lume-cust-empty-title">Không có yêu cầu hoàn tiền</p>
                    <p className="lume-cust-empty-sub">Khách hàng chưa có bất kỳ khiếu nại hay yêu cầu hoàn cọc nào phát sinh.</p>
                  </div>
                )}
              </div>
            )}

            {/* Tab 4: Tranh chấp */}
            {activePanelTab === 'dispute' && (
              <div className="lume-cust-tab-list">
                {isLoadingDetail ? (
                  <div style={{ textAlign: 'center', padding: '24px 0', color: '#6B7280', fontSize: 12 }}>
                    Đang tải khiếu nại & tranh chấp...
                  </div>
                ) : customerDetail && customerDetail.disputes.length > 0 ? (
                  customerDetail.disputes.map((d) => (
                    <div key={d.id} className="lume-cust-tab-card">
                      <div className="lume-cust-tab-card-header">
                        <span className="lume-cust-tab-card-title">{d.title} ({d.disputeCode})</span>
                        <span className="lume-cust-status-pill suspended">
                          {getDisputeStatusMeta(d.status).label}
                        </span>
                      </div>
                      <p style={{ margin: '4px 0 0 0', fontSize: 11, color: '#4B5563' }}>
                        Ngày tạo: {d.createdAt ? new Date(d.createdAt).toLocaleDateString('vi-VN') : 'Gần đây'}
                      </p>
                    </div>
                  ))
                ) : (
                  <div className="lume-cust-tab-empty">
                    <div className="lume-cust-empty-icon" style={{ background: '#ECFDF5', color: '#059669' }}>
                      <ShieldCheck size={22} />
                    </div>
                    <p className="lume-cust-empty-title">Lịch sử giao dịch uy tín</p>
                    <p className="lume-cust-empty-sub">Không ghi nhận tranh chấp hay hành vi vi phạm nào từ tài khoản khách hàng này.</p>
                  </div>
                )}
              </div>
            )}

            {/* Tab 5: Nhật ký */}
            {activePanelTab === 'log' && (
              <div className="lume-cust-timeline">
                <div className="lume-cust-timeline-item">
                  <div className="lume-cust-timeline-dot" />
                  <div className="lume-cust-timeline-content">
                    <span className="lume-cust-timeline-title">Đăng nhập gần nhất</span>
                    <span className="lume-cust-timeline-time">{selectedCustomer.lastActive}</span>
                  </div>
                </div>

                <div className="lume-cust-timeline-item">
                  <div
                    className="lume-cust-timeline-dot"
                    style={{
                      background: selectedCustomer.emailVerified ? '#059669' : '#D97706',
                      boxShadow: selectedCustomer.emailVerified
                        ? '0 0 0 3px rgba(5, 150, 105, 0.15)'
                        : '0 0 0 3px rgba(217, 119, 6, 0.15)',
                    }}
                  />
                  <div className="lume-cust-timeline-content">
                    <span className="lume-cust-timeline-title">Xác thực Email tài khoản</span>
                    <span className="lume-cust-timeline-time">
                      {selectedCustomer.emailVerified
                        ? 'Email đã xác thực qua OTP / Google OAuth'
                        : 'Tài khoản chưa hoàn tất xác thực email'}
                    </span>
                  </div>
                </div>

                <div className="lume-cust-timeline-item">
                  <div
                    className="lume-cust-timeline-dot"
                    style={{ background: '#4B5563', boxShadow: '0 0 0 3px rgba(75, 85, 99, 0.15)' }}
                  />
                  <div className="lume-cust-timeline-content">
                    <span className="lume-cust-timeline-title">Đăng ký tài khoản</span>
                    <span className="lume-cust-timeline-time">
                      {selectedCustomer.date} • {selectedCustomer.registrationSource}
                    </span>
                  </div>
                </div>

                {selectedCustomer.isRestricted && (
                  <div className="lume-cust-timeline-item">
                    <div
                      className="lume-cust-timeline-dot"
                      style={{ background: '#D97706', boxShadow: '0 0 0 3px rgba(217, 119, 6, 0.15)' }}
                    />
                    <div className="lume-cust-timeline-content">
                      <span className="lume-cust-timeline-title">Hạn chế quyền đặt đơn</span>
                      <span className="lume-cust-timeline-time">
                        {selectedCustomer.restrictedAt
                          ? formatDateTimeVi(selectedCustomer.restrictedAt)
                          : 'Đang áp dụng'}{' '}
                        • {selectedCustomer.restrictedReason || 'Trả đồ trễ hạn quá 2 giờ'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Bottom 4 Action Buttons */}
            <div className="lume-cust-panel-actions-grid">
              <button
                type="button"
                className="lume-cust-panel-btn pink"
                onClick={() => {
                  setActivePanelTab('booking');
                  toast.show(`Hiển thị lịch sử booking của ${selectedCustomer.fullName}`, 'info');
                }}
              >
                <FileText size={13} />
                <span>Xem booking</span>
              </button>

              <button
                type="button"
                className="lume-cust-panel-btn pink-warn"
                onClick={() => {
                  setActivePanelTab('dispute');
                  toast.show(`Hiển thị thông tin tranh chấp của ${selectedCustomer.fullName}`, 'info');
                }}
              >
                <AlertTriangle size={13} />
                <span>Xem tranh chấp</span>
              </button>

              <button
                type="button"
                className="lume-cust-panel-btn outline-warn"
                onClick={() => handleSuspendAccount(selectedCustomer)}
              >
                <PauseCircle size={13} />
                <span>Tạm ngưng</span>
              </button>

              {selectedCustomer.status === 'SUSPENDED' ? (
                <button
                  type="button"
                  className="lume-cust-panel-btn"
                  style={{ background: '#059669', color: '#FFFFFF', border: 'none' }}
                  onClick={() => handleUnlockAccount(selectedCustomer)}
                >
                  <CheckCircle size={13} />
                  <span>Mở khóa</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="lume-cust-panel-btn solid-red"
                  onClick={() => handleLockAccount(selectedCustomer)}
                >
                  <LockKeyhole size={13} />
                  <span>Khóa tài khoản</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
