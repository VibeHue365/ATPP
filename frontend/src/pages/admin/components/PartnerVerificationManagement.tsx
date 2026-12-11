import React, { useState, useEffect, useCallback } from 'react';
import {
  Search,
  RotateCcw,
  FileDown,
  Settings2,
  ChevronLeft,
  ChevronRight,
  Eye,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  FileText,
  Building,
  X,
  Edit3,
  Camera,
  Shirt,
  Maximize2,
  Minimize2,
  Send,
  TrendingUp,
  SlidersHorizontal,
  ExternalLink,
} from 'lucide-react';
import Swal from 'sweetalert2';
import { AdminReloadButton } from './AdminReloadButton';
import {
  adminVerificationApi,
  type AdminVerificationMetrics,
} from '../../../features/admin-verifications/api/adminVerificationApi';
import { documentLabels, ocrValue } from '../../../features/admin-verifications/types';
import type { ProviderDocumentType } from '../../../features/provider-verifications/types';
import { API_BASE_URL } from '../../../config/env';
import { tokenStorage } from '../../../services/tokenStorage';
import { VERIFICATION_STATUS_META } from '../../../utils/bookingStatus';
import { IdentityCardSecureViewer } from '../../../components/identity/IdentityCardSecureViewer';
import { sanitizeRealAvatarUrl } from '../../../shared/media/mediaUrl';
import './partnerVerificationFigma.css';

type TabStatus = 'ALL' | 'SUBMITTED' | 'UNDER_REVIEW' | 'NEEDS_CHANGES' | 'APPROVED' | 'REJECTED';

const STATUS_LABELS: Record<string, string> = {
  ALL: 'Tất cả',
  SUBMITTED: VERIFICATION_STATUS_META.SUBMITTED.label,
  UNDER_REVIEW: VERIFICATION_STATUS_META.UNDER_REVIEW.label,
  NEEDS_CHANGES: VERIFICATION_STATUS_META.NEEDS_CHANGES.label,
  APPROVED: VERIFICATION_STATUS_META.APPROVED.label,
  REJECTED: VERIFICATION_STATUS_META.REJECTED.label,
  DRAFT: VERIFICATION_STATUS_META.DRAFT.label,
};

const REJECT_PRESET_REASONS = [
  'Thiếu Giấy phép kinh doanh hợp lệ',
  'Ảnh chụp CCCD bị mờ, lóa sáng hoặc mất góc',
  'Thông tin hồ sơ không trùng khớp dữ liệu OCR',
  'Cơ sở vật chất không đáp ứng tiêu chuẩn nền tảng',
  'Vi phạm quy định chính sách đối tác TàGo',
];

const CHANGE_TARGET_OPTIONS = [
  { id: 'IDENTITY_CARD_FRONT', label: 'CCCD mặt trước', newOnly: true },
  { id: 'IDENTITY_CARD_BACK', label: 'CCCD mặt sau', newOnly: true },
  { id: 'SHOP_PHOTO_PROOF', label: 'Ảnh cửa hàng / Showroom', newOnly: false },
  { id: 'STUDIO_PORTFOLIO_PROOF', label: 'Hồ sơ năng lực / Portfolio', newOnly: false },
  { id: 'BUSINESS_PROFILE', label: 'Thông tin hồ sơ kinh doanh', newOnly: false },
  { id: 'PORTFOLIO', label: 'Nội dung năng lực / dịch vụ', newOnly: false },
  { id: 'OTHER', label: 'Yêu cầu bổ sung khác', newOnly: false },
];

const OCR_WARNING_LABELS: Record<string, string> = {
  OWNER_NAME_MISMATCH: 'Họ tên trên giấy tờ KHÔNG trùng khớp với tên chủ sở hữu/đại diện đối tác đã nhập.',
  OWNER_NAME_NOT_FOUND_IN_OCR_TEXT: 'Không tìm thấy họ tên đối tác trong văn bản trích xuất từ ảnh.',
  OWNER_NAME_UNCERTAIN: 'Họ tên trích xuất có sai lệch nhẹ so với hồ sơ, cần Admin kiểm tra lại.',
  OCR_ID_NUMBER_NOT_FOUND: 'Chưa nhận diện được số CCCD/giấy tờ định danh trên ảnh.',
  ID_NUMBER_INCONSISTENT: 'Cấu trúc số định danh nhận diện chưa hợp lệ.',
  OCR_LOW_CONFIDENCE: 'Độ tin cậy nhận diện chữ viết ở mức thấp.',
  OCR_TEXT_EMPTY: 'Không đọc được văn bản nào từ hình ảnh.',
  IMAGE_BLURRY: 'Ảnh bị mờ nét, khó đọc chữ.',
  IMAGE_TOO_DARK: 'Ảnh quá tối, thiếu ánh sáng.',
  IMAGE_TOO_BRIGHT: 'Ảnh quá sáng hoặc bị chói lóa.',
  IMAGE_LOW_CONTRAST: 'Ảnh có độ tương phản thấp.',
  PDF_OCR_REQUIRES_MANUAL_REVIEW: 'Tài liệu định dạng PDF — cần Admin mở file kiểm tra thủ công.',
  OCR_ENGINE_UNAVAILABLE: 'Dịch vụ OCR tạm thời không khả dụng khi xử lý tài liệu này.',
  OCR_HEARTBEAT_TIMEOUT: 'Quá trình xử lý OCR vượt quá thời gian cho phép.',
};

function normalizeVietnameseName(value?: string | null): string {
  if (!value) return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]/g, '');
}

function areNamesConsistent(ocrName?: string | null, enteredName?: string | null): boolean {
  const a = normalizeVietnameseName(ocrName);
  const b = normalizeVietnameseName(enteredName);
  if (!a || !b) return false;
  if (a === b) return true;
  // Simple edit distance check for 1-2 character OCR typos on realistic names
  const m = a.length;
  const n = b.length;
  if (Math.min(m, n) < 4) return false;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  const similarity = 1 - dp[m][n] / Math.max(m, n, 1);
  return similarity >= 0.8;
}

const OCR_APPLICABLE_DOC_TYPES = new Set<string>([
  'IDENTITY_CARD_FRONT',
  'IDENTITY_CARD_BACK',
  'PASSPORT',
  'BUSINESS_LICENSE',
  'TAX_REGISTRATION',
  'PROFESSIONAL_CERTIFICATE',
]);

function formatPolicySummary(raw?: string | null, type: 'rental' | 'deposit' = 'rental'): string {
  if (!raw) return 'Chưa cập nhật';
  try {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed);
      if (type === 'rental') {
        const days = parsed.limitDays ? `${parsed.limitDays} ngày` : '3 ngày';
        const fee =
          typeof parsed.delayFeePerDay === 'number'
            ? `Phí trễ ${parsed.delayFeePerDay.toLocaleString('vi-VN')}đ/ngày`
            : '';
        return [days, fee, parsed.description].filter(Boolean).join(' • ');
      }
      const depositLabels: Record<string, string> = {
        CASH: 'Tiền mặt / Chuyển khoản',
        COLLATERAL: 'Giữ giấy tờ tùy thân',
        BOTH: 'Tiền mặt hoặc giấy tờ tùy thân',
        NONE: 'Không yêu cầu đặt cọc',
      };
      const kind = depositLabels[parsed.depositType] || parsed.depositType || '';
      const val =
        parsed.depositType !== 'NONE' &&
        parsed.depositType !== 'COLLATERAL' &&
        typeof parsed.depositValue === 'number'
          ? `${parsed.depositValue.toLocaleString('vi-VN')}đ`
          : '';
      return [kind, val, parsed.description].filter(Boolean).join(' • ');
    }
  } catch {
    // Fallback to raw string
  }
  return raw;
}

export function PartnerVerificationManagement() {
  // Main Data States
  const [items, setItems] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(8);
  const [totalPages, setTotalPages] = useState(1);
  const [isLoading, setIsLoading] = useState(false);
  const [metrics, setMetrics] = useState<AdminVerificationMetrics>({
    total: 0,
    submitted: 0,
    underReview: 0,
    needsChanges: 0,
    approved: 0,
    rejected: 0,
  });

  // Filters State
  const [activeTab, setActiveTab] = useState<TabStatus>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [capabilityFilter, setCapabilityFilter] = useState('ALL');
  const [provinceFilter, setProvinceFilter] = useState('ALL');
  const [verificationTypeFilter, setVerificationTypeFilter] = useState('ALL');

  // Avatar error tracking
  const [avatarErrors, setAvatarErrors] = useState<Record<string, boolean>>({});

  const handleAvatarError = (key: string) => {
    setAvatarErrors((prev) => ({ ...prev, [key]: true }));
  };

  // Multi-Selection State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkProcessing, setBulkProcessing] = useState(false);

  // Right Inspection Drawer State
  const [activeVerification, setActiveVerification] = useState<any | null>(null);
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [activeSubtab, setActiveSubtab] = useState<'overview' | 'details' | 'documents' | 'history'>('overview');
  const [internalNoteInput, setInternalNoteInput] = useState('');
  const [isSubmittingNote, setIsSubmittingNote] = useState(false);

  // Modals
  const [isRejectModalOpen, setIsRejectModalOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState(REJECT_PRESET_REASONS[0]);
  const [rejectNote, setRejectNote] = useState('');

  const [isRequestChangesModalOpen, setIsRequestChangesModalOpen] = useState(false);
  const [changeTargets, setChangeTargets] = useState<string[]>(['IDENTITY_CARD_BACK']);
  const [requestChangesNote, setRequestChangesNote] = useState('');

  const [lightboxDoc, setLightboxDoc] = useState<{ url: string; title: string } | null>(null);
  const [identityVaultVerificationId, setIdentityVaultVerificationId] = useState<string | null>(null);
  const [docThumbUrls, setDocThumbUrls] = useState<Record<string, string>>({});
  const [runningOcrDocType, setRunningOcrDocType] = useState<ProviderDocumentType | null>(null);

  // Load real private image thumbnails when inspection drawer opens
  // SECURITY: Never eagerly fetch CCCD images or expose blob: URLs for identity cards.
  useEffect(() => {
    const activeId = activeVerification?.verificationId || activeVerification?._id;
    const docs = activeVerification?.documents;
    if (!isDetailOpen || !activeId || !Array.isArray(docs) || docs.length === 0) {
      return;
    }

    let cancelled = false;
    const createdUrls: string[] = [];

    const loadThumbs = async () => {
      const next: Record<string, string> = {};
      const token = tokenStorage.getAccessToken();
      for (const doc of docs) {
        if (
          doc.documentType === 'IDENTITY_CARD_FRONT' ||
          doc.documentType === 'IDENTITY_CARD_BACK'
        ) {
          continue;
        }
        const cur = doc.current || doc.versions?.find((v: any) => v.isCurrent);
        if (!cur || cur.uploadStatus !== 'UPLOADED') continue;
        const isImg =
          cur.mimeType?.startsWith('image/') ||
          /\.(jpg|jpeg|png)$/i.test(cur.originalFileName || '');
        if (!isImg) continue;
        try {
          const response = await fetch(
            `${API_BASE_URL}/admin/provider-verifications/${activeId}/documents/${doc.documentType}/view`,
            { headers: token ? { Authorization: `Bearer ${token}` } : {} },
          );
          if (!response.ok) continue;
          const blob = await response.blob();
          const url = URL.createObjectURL(blob);
          createdUrls.push(url);
          next[`${activeId}:${doc.documentType}`] = url;
        } catch {
          // Ignore thumbnail error
        }
      }
      if (!cancelled) {
        setDocThumbUrls(next);
      }
    };

    void loadThumbs();

    return () => {
      cancelled = true;
      createdUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [isDetailOpen, activeVerification?.verificationId, activeVerification?._id, activeVerification?.documents]);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchTerm);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Fetch data cleanly from backend without infinite loops
  const fetchData = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await adminVerificationApi.list({
        status: activeTab,
        search: debouncedSearch,
        capability: capabilityFilter,
        province: provinceFilter,
        verificationType: verificationTypeFilter,
        page,
        limit,
      });

      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
      if (res.metrics) {
        setMetrics(res.metrics);
      }
    } catch (err: any) {
      console.error('Failed to load partner verifications:', err);
      Swal.fire({
        icon: 'error',
        title: 'Lỗi tải dữ liệu',
        text: err?.message || 'Không thể kết nối đến máy chủ.',
        timer: 2500,
        showConfirmButton: false,
      });
    } finally {
      setIsLoading(false);
    }
  }, [activeTab, debouncedSearch, capabilityFilter, provinceFilter, verificationTypeFilter, page, limit]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Handle Search Input with Enter / Debounce
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      setDebouncedSearch(searchTerm);
      setPage(1);
    }
  };

  const handleResetFilters = () => {
    setActiveTab('ALL');
    setSearchTerm('');
    setDebouncedSearch('');
    setCapabilityFilter('ALL');
    setProvinceFilter('ALL');
    setVerificationTypeFilter('ALL');
    setPage(1);
  };

  const handleViewRealDocument = async (
    verificationId: string,
    documentType: ProviderDocumentType,
    title: string,
  ) => {
    if (
      documentType === 'IDENTITY_CARD_FRONT' ||
      documentType === 'IDENTITY_CARD_BACK'
    ) {
      setIdentityVaultVerificationId(verificationId);
      return;
    }
    try {
      const token = tokenStorage.getAccessToken();
      const response = await fetch(
        `${API_BASE_URL}/admin/provider-verifications/${verificationId}/documents/${documentType}/view`,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} },
      );
      if (!response.ok) {
        throw new Error('Không thể tải tệp minh chứng từ kho lưu trữ.');
      }
      const contentType = response.headers.get('content-type') || '';
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      if (contentType.includes('pdf')) {
        window.open(objectUrl, '_blank');
      } else {
        setLightboxDoc({ url: objectUrl, title });
      }
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Không thể xem tài liệu',
        text: err?.message || 'Tài liệu chưa được tải lên hoặc không thể truy xuất.',
      });
    }
  };

  // Open detail panel immediately without re-triggering table fetch
  const handleOpenDetail = async (item: any, e?: React.MouseEvent) => {
    if (e) {
      e.stopPropagation();
    }
    setActiveVerification(item);
    setIsDetailOpen(true);
    setActiveSubtab('overview');

    try {
      const id = item.verificationId || item._id;
      const fullDetail = await adminVerificationApi.detail(id);
      setActiveVerification((prev: any) => {
        if (!prev) return fullDetail;
        const currentId = prev.verificationId || prev._id;
        if (currentId === id) {
          return { ...prev, ...fullDetail };
        }
        return prev;
      });
    } catch (err) {
      console.error('Error fetching detail:', err);
    }
  };

  const handleCloseDetail = useCallback(() => {
    setIsDetailOpen(false);
    setActiveVerification(null);
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (lightboxDoc) {
        setLightboxDoc(null);
        return;
      }
      if (isRejectModalOpen) {
        setIsRejectModalOpen(false);
        return;
      }
      if (isRequestChangesModalOpen) {
        setIsRequestChangesModalOpen(false);
        return;
      }
      if (isDetailOpen) {
        handleCloseDetail();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [lightboxDoc, isRejectModalOpen, isRequestChangesModalOpen, isDetailOpen, handleCloseDetail]);

  // Sequential item navigation (< 1 / 8 >)
  const currentItemIndex = items.findIndex(
    (i) => (i.verificationId || i._id) === (activeVerification?.verificationId || activeVerification?._id),
  );
  const currentIndexSafe = currentItemIndex >= 0 ? currentItemIndex : 0;

  const handlePrevItem = () => {
    if (currentIndexSafe > 0) {
      handleOpenDetail(items[currentIndexSafe - 1]);
    }
  };

  const handleNextItem = () => {
    if (currentIndexSafe < items.length - 1) {
      handleOpenDetail(items[currentIndexSafe + 1]);
    }
  };

  // Selection Checkboxes
  const handleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.checked) {
      setSelectedIds(items.map((i) => i.verificationId || i._id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleSelectRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const getReviewableSelectedIds = () => {
    const selectedSet = new Set(selectedIds);
    return items
      .filter(
        (item) =>
          selectedSet.has(item.verificationId || item._id) &&
          (item.status === 'SUBMITTED' || item.status === 'UNDER_REVIEW'),
      )
      .map((item) => item.verificationId || item._id);
  };

  const handleBulkApprove = async () => {
    const reviewableIds = getReviewableSelectedIds();
    if (reviewableIds.length === 0) {
      await Swal.fire(
        'Không có hồ sơ chờ duyệt',
        'Chỉ có thể xử lý hàng loạt các hồ sơ đang ở trạng thái Chờ duyệt hoặc Đang đánh giá.',
        'warning',
      );
      return;
    }

    const res = await Swal.fire({
      title: `Phê duyệt ${reviewableIds.length} đối tác?`,
      text: 'Toàn bộ hồ sơ hợp lệ được chọn sẽ được chuyển sang trạng thái ĐÃ PHÊ DUYỆT.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#059669',
      cancelButtonColor: '#665B54',
      confirmButtonText: 'Xác nhận duyệt',
      cancelButtonText: 'Hủy',
    });
    if (!res.isConfirmed) return;

    setBulkProcessing(true);
    try {
      const results = await Promise.allSettled(
        reviewableIds.map((id) =>
          adminVerificationApi.approve(id, { reason: 'Hồ sơ đạt tiêu chuẩn thẩm định.' }),
        ),
      );
      const succeeded = results.filter((r) => r.status === 'fulfilled').length;
      const failed = results.length - succeeded;
      if (failed === 0) {
        await Swal.fire('Thành công', `Đã phê duyệt ${succeeded} hồ sơ đối tác.`, 'success');
      } else if (succeeded > 0) {
        await Swal.fire(
          'Hoàn tất một phần',
          `Đã phê duyệt ${succeeded}/${results.length} hồ sơ (${failed} hồ sơ không thể xử lý).`,
          'warning',
        );
      } else {
        await Swal.fire('Lỗi phê duyệt', 'Không thể phê duyệt các hồ sơ đã chọn.', 'error');
      }
      setSelectedIds([]);
      await fetchData();
    } finally {
      setBulkProcessing(false);
    }
  };

  const handleBulkReject = async () => {
    const reviewableIds = getReviewableSelectedIds();
    if (reviewableIds.length === 0) {
      await Swal.fire(
        'Không có hồ sơ chờ duyệt',
        'Chỉ có thể xử lý hàng loạt các hồ sơ đang ở trạng thái Chờ duyệt hoặc Đang đánh giá.',
        'warning',
      );
      return;
    }

    const res = await Swal.fire({
      title: `Từ chối ${reviewableIds.length} đối tác?`,
      input: 'textarea',
      inputLabel: 'Lý do từ chối bắt buộc',
      inputPlaceholder: 'Nhập lý do từ chối...',
      inputValidator: (value) => (!value?.trim() ? 'Vui lòng nhập lý do từ chối' : undefined),
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#665B54',
      confirmButtonText: 'Xác nhận từ chối',
      cancelButtonText: 'Hủy',
    });
    if (!res.isConfirmed) return;

    const trimmed = String(res.value || '').trim();
    setBulkProcessing(true);
    try {
      const results = await Promise.allSettled(
        reviewableIds.map((id) =>
          adminVerificationApi.reject(id, { reason: trimmed, note: trimmed }),
        ),
      );
      const succeeded = results.filter((r) => r.status === 'fulfilled').length;
      const failed = results.length - succeeded;
      if (failed === 0) {
        await Swal.fire('Đã từ chối', `Đã từ chối ${succeeded} hồ sơ đối tác.`, 'success');
      } else if (succeeded > 0) {
        await Swal.fire(
          'Hoàn tất một phần',
          `Đã từ chối ${succeeded}/${results.length} hồ sơ (${failed} hồ sơ không thể xử lý).`,
          'warning',
        );
      } else {
        await Swal.fire('Lỗi từ chối', 'Không thể từ chối các hồ sơ đã chọn.', 'error');
      }
      setSelectedIds([]);
      await fetchData();
    } finally {
      setBulkProcessing(false);
    }
  };

  // Workflow Actions
  const handleStartReview = async (id: string) => {
    try {
      await adminVerificationApi.startReview(id);
      Swal.fire({
        icon: 'success',
        title: 'Đã bắt đầu thẩm định',
        text: 'Hồ sơ đã được chuyển sang trạng thái ĐANG ĐÁNH GIÁ.',
        timer: 2000,
        showConfirmButton: false,
      });
      fetchData();
      if (activeVerification && (activeVerification.verificationId || activeVerification._id) === id) {
        setActiveVerification((prev: any) => ({ ...prev, status: 'UNDER_REVIEW' }));
      }
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Lỗi thẩm định',
        text: err?.message || 'Không thể cập nhật trạng thái.',
      });
    }
  };

  const handleApprove = async (id: string) => {
    const isUpgrade = activeVerification?.verificationType === 'ADD_CAPABILITY';
    const result = await Swal.fire({
      title: isUpgrade ? 'Phê duyệt mở rộng vai trò?' : 'Phê duyệt hồ sơ đối tác?',
      text: isUpgrade
        ? 'Sau khi phê duyệt, vai trò dịch vụ mới sẽ được kích hoạt ngay cho đối tác hiện tại.'
        : 'Sau khi phê duyệt, tài khoản đối tác sẽ được kích hoạt trên hệ thống TàGo.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#059669',
      cancelButtonColor: '#665B54',
      confirmButtonText: 'Đồng ý phê duyệt',
      cancelButtonText: 'Hủy',
    });

    if (!result.isConfirmed) return;

    try {
      await adminVerificationApi.approve(id, { reason: 'Hồ sơ đạt tiêu chuẩn thẩm định.' });
      Swal.fire({
        icon: 'success',
        title: 'Phê duyệt thành công!',
        text: isUpgrade
          ? 'Vai trò dịch vụ mới đã được kích hoạt cho đối tác.'
          : 'Đối tác đã được kích hoạt năng lực hoạt động.',
        timer: 2000,
        showConfirmButton: false,
      });
      fetchData();
      if (activeVerification && (activeVerification.verificationId || activeVerification._id) === id) {
        setActiveVerification((prev: any) => ({ ...prev, status: 'APPROVED' }));
      }
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Lỗi phê duyệt',
        text: err?.message || 'Không thể phê duyệt hồ sơ.',
      });
    }
  };

  // Open Modals
  const handleOpenRejectModal = () => {
    setIsRejectModalOpen(true);
  };

  const handleConfirmReject = async () => {
    if (!activeVerification) return;
    const id = activeVerification.verificationId || activeVerification._id;
    try {
      await adminVerificationApi.reject(id, {
        reason: rejectReason,
        note: rejectNote || rejectReason,
      });
      setIsRejectModalOpen(false);
      setRejectNote('');
      Swal.fire({
        icon: 'success',
        title: 'Đã từ chối hồ sơ',
        text: 'Thông báo lý do từ chối đã được gửi tới đối tác.',
        timer: 2000,
        showConfirmButton: false,
      });
      fetchData();
      setActiveVerification((prev: any) => ({ ...prev, status: 'REJECTED' }));
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Lỗi từ chối hồ sơ',
        text: err?.message || 'Không thể gửi quyết định.',
      });
    }
  };

  const handleOpenRequestChangesModal = () => {
    const isUpgrade = activeVerification?.verificationType === 'ADD_CAPABILITY';
    if (isUpgrade) {
      const defaultTarget = activeVerification?.requestedCapabilities?.includes('PHOTOGRAPHY')
        ? 'STUDIO_PORTFOLIO_PROOF'
        : 'SHOP_PHOTO_PROOF';
      setChangeTargets([defaultTarget]);
    } else {
      setChangeTargets(['IDENTITY_CARD_BACK']);
    }
    setIsRequestChangesModalOpen(true);
  };

  const handleConfirmRequestChanges = async () => {
    if (!activeVerification) return;
    const id = activeVerification.verificationId || activeVerification._id;
    const reuploadTargets = new Set([
      'IDENTITY_CARD_FRONT',
      'IDENTITY_CARD_BACK',
      'SHOP_PHOTO_PROOF',
      'STUDIO_PORTFOLIO_PROOF',
    ]);
    try {
      await adminVerificationApi.requestChanges(id, {
        reason: requestChangesNote?.trim() || 'Yêu cầu cập nhật, bổ sung hồ sơ minh chứng',
        note: requestChangesNote || 'Vui lòng kiểm tra và gửi lại các giấy tờ theo danh sách yêu cầu.',
        changeRequests: changeTargets.map((target) => ({
          target: target as any,
          action: (reuploadTargets.has(target) ? 'REUPLOAD' : 'UPDATE_PROFILE') as any,
          reasonCode: reuploadTargets.has(target) ? 'INVALID_DOCUMENT' : 'PROFILE_INFO_INCOMPLETE',
          note: requestChangesNote,
        })),
      });
      setIsRequestChangesModalOpen(false);
      setRequestChangesNote('');
      Swal.fire({
        icon: 'success',
        title: 'Đã gửi yêu cầu bổ sung',
        text: 'Đối tác đã nhận được thông báo bổ sung giấy tờ.',
        timer: 2000,
        showConfirmButton: false,
      });
      fetchData();
      setActiveVerification((prev: any) => ({
        ...prev,
        status: 'NEEDS_CHANGES',
        verificationRevision: (prev.verificationRevision || 0) + 1,
      }));
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Lỗi gửi yêu cầu',
        text: err?.message || 'Không thể gửi yêu cầu sửa đổi.',
      });
    }
  };

  // Add Internal Note
  const handleAddInternalNote = async () => {
    if (!activeVerification || !internalNoteInput.trim()) return;
    const id = activeVerification.verificationId || activeVerification._id;
    setIsSubmittingNote(true);
    try {
      const res = await adminVerificationApi.addNote(id, internalNoteInput.trim());
      setInternalNoteInput('');
      if (res && res.internalNotes) {
        setActiveVerification((prev: any) => ({
          ...prev,
          internalNotes: res.internalNotes,
        }));
      }
      Swal.fire({
        icon: 'success',
        title: 'Đã lưu ghi chú',
        timer: 1500,
        showConfirmButton: false,
      });
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Không thể thêm ghi chú',
        text: err?.message || 'Có lỗi xảy ra.',
      });
    } finally {
      setIsSubmittingNote(false);
    }
  };

  // Run OCR on document (supports both instant direct mode and queued V2 mode with live polling)
  const handleRunOcr = async (docType: ProviderDocumentType) => {
    if (!activeVerification || runningOcrDocType) return;
    const id = activeVerification.verificationId || activeVerification._id;
    setRunningOcrDocType(docType);
    try {
      const response = await adminVerificationApi.runOcr(id, docType);
      const isQueuedAsync = Boolean(response && response.accepted === true);

      if (isQueuedAsync) {
        Swal.fire({
          icon: 'info',
          title: 'Đang phân tích OCR...',
          text: 'Hệ thống đang quét lại tài liệu và sẽ tự động cập nhật kết quả sau vài giây.',
          timer: 1800,
          showConfirmButton: false,
        });

        for (let attempt = 0; attempt < 12; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          const fullDetail = await adminVerificationApi.detail(id);
          setActiveVerification((prev: any) =>
            prev && (prev.verificationId || prev._id) === id ? { ...prev, ...fullDetail } : prev,
          );
          const targetDoc = (fullDetail.documents || []).find(
            (d: any) => d.documentType === docType,
          );
          const execStatus = targetDoc?.current?.ocr?.executionStatus;
          if (execStatus && execStatus !== 'NOT_STARTED' && execStatus !== 'PROCESSING') {
            break;
          }
        }
      } else {
        const fullDetail = await adminVerificationApi.detail(id);
        setActiveVerification((prev: any) =>
          prev && (prev.verificationId || prev._id) === id ? { ...prev, ...fullDetail } : prev,
        );
        Swal.fire({
          icon: 'success',
          title: 'Đã hoàn tất đối chiếu OCR',
          timer: 1600,
          showConfirmButton: false,
        });
      }
      fetchData();
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Lỗi xử lý OCR',
        text: err?.message || 'Không thể phân tích tài liệu.',
      });
    } finally {
      setRunningOcrDocType(null);
    }
  };

  // Format Helpers
  const formatDate = (dateStr?: string) => {
    if (!dateStr) return { date: '--/--/----', time: '--:--' };
    const d = new Date(dateStr);
    const date = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return { date, time };
  };

  return (
    <div className="pv-container">
      {/* 1. Header & Breadcrumb */}
      <div className="pv-breadcrumb">
        <span>Kiểm duyệt & Trợ giúp</span>
        <span className="separator">/</span>
        <span className="current">Phê duyệt hồ sơ đối tác</span>
      </div>

      <div className="pv-header">
        <div className="pv-header-left">
          <h1>Phê duyệt hồ sơ đối tác</h1>
          <p>
            Kiểm tra tính hợp lệ và thẩm định năng lực đối tác trước khi kích hoạt trên hệ thống
          </p>
        </div>

        <div className="pv-header-actions">
          <button
            className="pv-action-btn-secondary"
            onClick={() => {
              Swal.fire({
                icon: 'info',
                title: 'Xuất báo cáo thẩm định',
                text: 'Dữ liệu báo cáo tổng hợp đối tác đang được tạo dưới định dạng CSV/Excel...',
                timer: 2000,
                showConfirmButton: false,
              });
            }}
          >
            <FileDown size={16} />
            <span>Xuất báo cáo</span>
          </button>

          <button
            className="pv-action-btn-secondary"
            onClick={() => {
              Swal.fire({
                icon: 'info',
                title: 'Cấu hình tiêu chí thẩm định',
                text: 'Hệ thống áp dụng 5 tiêu chí: Giấy phép kinh doanh, CCCD đối chiếu OCR, Địa chỉ thực tế, Hạn mức ký quỹ Escrow, Cam kết quy chuẩn.',
              });
            }}
          >
            <Settings2 size={16} />
            <span>Cấu hình tiêu chí</span>
          </button>

          <AdminReloadButton onClick={fetchData} />
        </div>
      </div>

      {/* 2. KPI Summary Cards (5 cards) */}
      <div className="pv-kpi-grid">
        {/* Card 1: Tổng hồ sơ */}
        <div className="pv-kpi-card">
          <div className="pv-kpi-top">
            <span className="pv-kpi-title">Tổng hồ sơ</span>
            <div className="pv-kpi-icon-wrap pv-kpi-icon-blue">
              <FileText size={18} />
            </div>
          </div>
          <div className="pv-kpi-val">{metrics.total}</div>
          <div className="pv-kpi-badge pv-kpi-badge-green">
            <TrendingUp size={12} />
            <span>{metrics.approved + metrics.rejected} hồ sơ đã xử lý xong</span>
          </div>
        </div>

        {/* Card 2: Mới gửi */}
        <div className="pv-kpi-card">
          <div className="pv-kpi-top">
            <span className="pv-kpi-title">Mới gửi</span>
            <div className="pv-kpi-icon-wrap pv-kpi-icon-sky">
              <Clock size={18} />
            </div>
          </div>
          <div className="pv-kpi-val">{metrics.submitted}</div>
          <div className="pv-kpi-badge pv-kpi-badge-blue">
            <span>Cần xử lý trong 24h</span>
          </div>
        </div>

        {/* Card 3: Đang đánh giá */}
        <div className="pv-kpi-card">
          <div className="pv-kpi-top">
            <span className="pv-kpi-title">Đang đánh giá</span>
            <div className="pv-kpi-icon-wrap pv-kpi-icon-amber">
              <Eye size={18} />
            </div>
          </div>
          <div className="pv-kpi-val">{metrics.underReview}</div>
          <div className="pv-kpi-badge pv-kpi-badge-neutral">
            <span>Admin đang thẩm định</span>
          </div>
        </div>

        {/* Card 4: Đã phê duyệt */}
        <div className="pv-kpi-card">
          <div className="pv-kpi-top">
            <span className="pv-kpi-title">Đã phê duyệt</span>
            <div className="pv-kpi-icon-wrap pv-kpi-icon-emerald">
              <CheckCircle2 size={18} />
            </div>
          </div>
          <div className="pv-kpi-val">{metrics.approved}</div>
          <div className="pv-kpi-badge pv-kpi-badge-green">
            <span>
              Tỷ lệ:{' '}
              {metrics.approved + metrics.rejected > 0
                ? `${Math.round((metrics.approved / (metrics.approved + metrics.rejected)) * 1000) / 10}%`
                : '—'}
            </span>
          </div>
        </div>

        {/* Card 5: Đã từ chối */}
        <div className="pv-kpi-card">
          <div className="pv-kpi-top">
            <span className="pv-kpi-title">Đã từ chối</span>
            <div className="pv-kpi-icon-wrap pv-kpi-icon-rose">
              <XCircle size={18} />
            </div>
          </div>
          <div className="pv-kpi-val">{metrics.rejected}</div>
          <div className="pv-kpi-badge pv-kpi-badge-rose">
            <span>
              {metrics.approved + metrics.rejected > 0
                ? `${Math.round((metrics.rejected / (metrics.approved + metrics.rejected)) * 1000) / 10}% hồ sơ đã xử lý`
                : 'Chưa có hồ sơ bị từ chối'}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Status Tabs Bar (6 tabs) */}
      <div className="pv-tabs-wrapper">
        <button
          className={`pv-tab-btn ${activeTab === 'ALL' ? 'active' : ''}`}
          onClick={() => { setActiveTab('ALL'); setPage(1); }}
        >
          <span>Tất cả</span>
          <span className="pv-tab-count">{metrics.total}</span>
        </button>

        <button
          className={`pv-tab-btn ${activeTab === 'SUBMITTED' ? 'active' : ''}`}
          onClick={() => { setActiveTab('SUBMITTED'); setPage(1); }}
        >
          <span>Mới gửi</span>
          <span className="pv-tab-count">{metrics.submitted}</span>
        </button>

        <button
          className={`pv-tab-btn ${activeTab === 'UNDER_REVIEW' ? 'active' : ''}`}
          onClick={() => { setActiveTab('UNDER_REVIEW'); setPage(1); }}
        >
          <span>Đang đánh giá</span>
          <span className="pv-tab-count">{metrics.underReview}</span>
        </button>

        <button
          className={`pv-tab-btn ${activeTab === 'NEEDS_CHANGES' ? 'active' : ''}`}
          onClick={() => { setActiveTab('NEEDS_CHANGES'); setPage(1); }}
        >
          <span>Cần bổ sung</span>
          <span className="pv-tab-count">{metrics.needsChanges}</span>
        </button>

        <button
          className={`pv-tab-btn ${activeTab === 'APPROVED' ? 'active' : ''}`}
          onClick={() => { setActiveTab('APPROVED'); setPage(1); }}
        >
          <span>Đã phê duyệt</span>
          <span className="pv-tab-count">{metrics.approved}</span>
        </button>

        <button
          className={`pv-tab-btn ${activeTab === 'REJECTED' ? 'active' : ''}`}
          onClick={() => { setActiveTab('REJECTED'); setPage(1); }}
        >
          <span>Đã từ chối</span>
          <span className="pv-tab-count">{metrics.rejected}</span>
        </button>
      </div>

      {/* 4. Search and Filters Bar */}
      <div className="pv-filter-bar">
        <div className="pv-search-box">
          <Search size={16} color="#665B54" />
          <input
            type="text"
            placeholder="Tìm theo tên đối tác, mã ĐT, MST, SĐT..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={handleSearchKeyDown}
          />
        </div>

        <select
          className="pv-select"
          value={verificationTypeFilter}
          onChange={(e) => { setVerificationTypeFilter(e.target.value); setPage(1); }}
        >
          <option value="ALL">Tất cả loại hồ sơ</option>
          <option value="NEW_PROVIDER">Đăng ký đối tác mới</option>
          <option value="ADD_CAPABILITY">Mở rộng vai trò</option>
        </select>

        <select
          className="pv-select"
          value={capabilityFilter}
          onChange={(e) => { setCapabilityFilter(e.target.value); setPage(1); }}
        >
          <option value="ALL">Tất cả năng lực</option>
          <option value="AODAI_RENTAL">Cho thuê Áo dài</option>
          <option value="PHOTOGRAPHY">Dịch vụ Chụp ảnh</option>
        </select>

        <select
          className="pv-select"
          value={provinceFilter}
          onChange={(e) => { setProvinceFilter(e.target.value); setPage(1); }}
        >
          <option value="ALL">Tất cả khu vực</option>
          <option value="Thừa Thiên Huế">Thừa Thiên Huế</option>
          <option value="Đà Nẵng">Đà Nẵng</option>
          <option value="Quảng Nam">Quảng Nam</option>
          <option value="Hà Nội">Hà Nội</option>
          <option value="TP. Hồ Chí Minh">TP. Hồ Chí Minh</option>
        </select>

        <button
          className="pv-filter-btn"
          onClick={() => {
            Swal.fire({
              title: 'Bộ lọc nâng cao',
              html: `
                <div style="text-align: left; font-size: 13px;">
                  <label><b>Lọc theo số lần sửa đổi:</b></label>
                  <select class="swal2-input" id="swal-rev"><option value="">Tất cả</option><option value="0">Chưa sửa (0 lần)</option><option value="1">Đã sửa 1+ lần</option></select>
                  <label><b>Lọc theo tình trạng OCR:</b></label>
                  <select class="swal2-input" id="swal-ocr"><option value="">Tất cả</option><option value="MATCH">Đã khớp 100%</option><option value="WARN">Có cảnh báo OCR</option></select>
                </div>
              `,
              confirmButtonText: 'Áp dụng',
              confirmButtonColor: '#881337',
            });
          }}
        >
          <SlidersHorizontal size={15} />
          <span>Bộ lọc nâng cao</span>
        </button>

        <button className="pv-reset-btn" onClick={handleResetFilters}>
          <RotateCcw size={15} />
          <span>Đặt lại</span>
        </button>
      </div>

      {/* 5. Selection Actions Bar */}
      {selectedIds.length > 0 && (
        <div className="pv-selection-bar">
          <div className="pv-selection-info">
            Đã chọn {selectedIds.length} đối tác
          </div>
          <div className="pv-selection-actions">
            <button
              type="button"
              className="pv-btn-approve"
              style={{ padding: '6px 14px', fontSize: '12px' }}
              disabled={bulkProcessing}
              onClick={handleBulkApprove}
            >
              {bulkProcessing ? 'Đang xử lý...' : 'Phê duyệt hàng loạt'}
            </button>

            <button
              type="button"
              className="pv-btn-reject"
              style={{ padding: '6px 14px', fontSize: '12px' }}
              disabled={bulkProcessing}
              onClick={handleBulkReject}
            >
              Từ chối hàng loạt
            </button>

            <button
              type="button"
              className="pv-btn-view"
              disabled={bulkProcessing}
              onClick={() => setSelectedIds([])}
            >
              Bỏ chọn
            </button>
          </div>
        </div>
      )}

      {/* 6. Main Data Table */}
      <div className="pv-table-wrap">
        <table className="pv-table">
          <thead>
            <tr>
              <th style={{ width: 40, textAlign: 'center' }}>
                <input
                  type="checkbox"
                  onChange={handleSelectAll}
                  checked={items.length > 0 && selectedIds.length === items.length}
                />
              </th>
              <th style={{ width: 110 }}>MÃ ĐỐI TÁC</th>
              <th>DOANH NGHIỆP / CHỦ THỂ</th>
              <th>NĂNG LỰC ĐĂNG KÝ</th>
              <th>NGÀY NỘP</th>
              <th>HỒ SƠ & MINH CHỨNG</th>
              <th>TRẠNG THÁI</th>
              <th style={{ textAlign: 'right' }}>THAO TÁC</th>
            </tr>
          </thead>
          <tbody>
            {isLoading ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '40px 0', color: '#665B54' }}>
                  Đang tải danh sách hồ sơ đối tác...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={8} style={{ textAlign: 'center', padding: '40px 0', color: '#665B54' }}>
                  Không tìm thấy hồ sơ đối tác phù hợp với điều kiện lọc.
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const id = item.verificationId || item._id;
                const isSelected = selectedIds.includes(id);
                const status = (item.status || 'DRAFT').toUpperCase();
                const { date, time } = formatDate(item.submittedAt || item.createdAt);
                const bp = item.businessProfile || {};
                const name = bp.businessName || item.businessName || 'Đối tác chưa đặt tên';
                const owner = bp.ownerName || 'Chủ doanh nghiệp';
                const phone = bp.phone || 'Chưa cập nhật';
                const province = bp.province || 'Thừa Thiên Huế';
                const avatar = sanitizeRealAvatarUrl(bp.avatar);
                const code = item.partnerCode || `#DT${String(id).slice(-5).toUpperCase()}`;

                const caps = item.requestedCapabilities || [];
                const isUpgrade = item.verificationType === 'ADD_CAPABILITY';
                const requiredCount = item.requiredDocumentsCount || (isUpgrade ? Math.max(caps.length, 1) : 5);
                const docsValid = item.documentsValid ?? 0;
                const docsAttention = item.documentsAttention ?? (status === 'NEEDS_CHANGES' ? 1 : 0);

                return (
                  <tr key={id} className={isSelected ? 'row-selected' : ''}>
                    <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleSelectRow(id)}
                      />
                    </td>
                    <td>
                      <span className="pv-partner-code">{code}</span>
                    </td>

                    <td>
                      <div className="pv-partner-cell">
                        {!avatar || avatarErrors[id] ? (
                          <div
                            className="pv-partner-avatar-fallback"
                            style={{ background: '#F6F1EA' }}
                            aria-hidden="true"
                          />
                        ) : (
                          <img
                            src={avatar}
                            alt={name}
                            className="pv-partner-avatar"
                            onError={() => handleAvatarError(id)}
                          />
                        )}
                        <div className="pv-partner-info">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span className="pv-partner-name">{name}</span>
                            {isUpgrade && (
                              <span
                                style={{
                                  background: '#ede9fe',
                                  color: '#6d28d9',
                                  border: '1px solid #ddd6fe',
                                  borderRadius: 999,
                                  padding: '1px 8px',
                                  fontSize: 11,
                                  fontWeight: 700,
                                }}
                              >
                                Mở rộng vai trò
                              </span>
                            )}
                          </div>
                          <span className="pv-partner-meta">
                            {owner} • {phone} • <span className="pv-tag-province">{province}</span>
                          </span>
                        </div>
                      </div>
                    </td>

                    <td>
                      <div className="pv-caps-list">
                        {caps.includes('AODAI_RENTAL') && (
                          <span className="pv-cap-badge pv-cap-aodai">
                            <Shirt size={12} />
                            <span>{isUpgrade ? '+ Cho thuê Áo dài' : 'Cho thuê Áo dài'}</span>
                          </span>
                        )}
                        {caps.includes('PHOTOGRAPHY') && (
                          <span className="pv-cap-badge pv-cap-photo">
                            <Camera size={12} />
                            <span>{isUpgrade ? '+ Chụp ảnh' : 'Chụp ảnh'}</span>
                          </span>
                        )}
                        {caps.length === 0 && (
                          <span style={{ color: '#665B54', fontSize: '12px' }}>Chưa đăng ký</span>
                        )}
                      </div>
                    </td>

                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        <span style={{ fontWeight: 600, color: '#231F20' }}>{date}</span>
                        <span style={{ fontSize: '11px', color: '#665B54' }}>{time}</span>
                      </div>
                    </td>

                    <td>
                      <div className="pv-docs-health">
                        <span className="pv-docs-health-pill pv-docs-valid">
                          <CheckCircle2 size={13} />
                          <span>{docsValid}/{requiredCount} hợp lệ</span>
                        </span>
                        {isUpgrade && (
                          <span
                            className="pv-docs-health-pill"
                            style={{ background: '#ecfdf5', color: '#047857', padding: '2px 8px', borderRadius: '999px', width: 'fit-content' }}
                          >
                            <span>Đã KYC</span>
                          </span>
                        )}
                        {docsAttention > 0 && (
                          <span className="pv-docs-health-pill pv-docs-warn">
                            <AlertTriangle size={13} />
                            <span>{docsAttention} cần chú ý</span>
                          </span>
                        )}
                      </div>
                    </td>

                    <td>
                      {status === 'SUBMITTED' && (
                        <span className="pv-status-pill pv-status-submitted">
                          <span className="pv-status-dot"></span>
                          <span>Mới gửi</span>
                        </span>
                      )}
                      {status === 'UNDER_REVIEW' && (
                        <span className="pv-status-pill pv-status-under-review">
                          <span className="pv-status-dot"></span>
                          <span>Đang đánh giá</span>
                        </span>
                      )}
                      {status === 'NEEDS_CHANGES' && (
                        <span className="pv-status-pill pv-status-needs-changes">
                          <span className="pv-status-dot"></span>
                          <span>Cần bổ sung</span>
                        </span>
                      )}
                      {status === 'APPROVED' && (
                        <span className="pv-status-pill pv-status-approved">
                          <span className="pv-status-dot"></span>
                          <span>Đã phê duyệt</span>
                        </span>
                      )}
                      {status === 'REJECTED' && (
                        <span className="pv-status-pill pv-status-rejected">
                          <span className="pv-status-dot"></span>
                          <span>Đã từ chối</span>
                        </span>
                      )}
                      {status === 'DRAFT' && (
                        <span className="pv-status-pill" style={{ background: '#F6F1EA', color: '#665B54' }}>
                          <span className="pv-status-dot" style={{ background: '#665B54' }}></span>
                          <span>Bản nháp</span>
                        </span>
                      )}
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      <button
                        type="button"
                        className="pv-btn-view"
                        onClick={(e) => handleOpenDetail(item, e)}
                      >
                        Xem chi tiết
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>

        {/* Pagination Footer */}
        <div className="pv-pagination-bar">
          <div>
            Hiển thị{' '}
            <b>{total > 0 ? (page - 1) * limit + 1 : 0}</b> -{' '}
            <b>{Math.min(page * limit, total)}</b> của <b>{total}</b> đối tác
          </div>

          <div className="pv-page-controls">
            <button
              className="pv-page-btn"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={16} />
            </button>

            {Array.from({ length: totalPages }, (_, idx) => idx + 1)
              .slice(Math.max(0, page - 3), Math.min(totalPages, page + 2))
              .map((p) => (
                <button
                  key={p}
                  className={`pv-page-btn ${p === page ? 'active' : ''}`}
                  onClick={() => setPage(p)}
                >
                  {p}
                </button>
              ))}

            <button
              className="pv-page-btn"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* 7. Spacious Right Inspection Drawer (Figma Node 319-5997) */}
      {isDetailOpen && activeVerification && (
        <div className="pv-drawer-backdrop" onClick={handleCloseDetail}>
          <div
            className={`pv-drawer-panel ${isMaximized ? 'maximized' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Navigation Bar */}
            <div className="pv-drawer-topbar">
              <div className="pv-drawer-topbar-left">
                <button className="pv-back-btn" onClick={handleCloseDetail}>
                  <ChevronLeft size={16} />
                  <span>Quay lại danh sách</span>
                </button>
              </div>

              <div className="pv-drawer-topbar-right">
                <div className="pv-nav-paginator">
                  <button
                    className="pv-nav-arrow"
                    disabled={currentIndexSafe <= 0}
                    onClick={handlePrevItem}
                    title="Đối tác trước"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span>
                    {items.length > 0 ? currentIndexSafe + 1 : 0} / {items.length}
                  </span>
                  <button
                    className="pv-nav-arrow"
                    disabled={currentIndexSafe >= items.length - 1}
                    onClick={handleNextItem}
                    title="Đối tác tiếp theo"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>

                <button
                  className="pv-drawer-icon-btn"
                  onClick={() => setIsMaximized(!isMaximized)}
                  title={isMaximized ? 'Thu nhỏ giao diện (1180px)' : 'Mở rộng toàn màn hình'}
                >
                  {isMaximized ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>

                <button
                  className="pv-drawer-icon-btn"
                  onClick={handleCloseDetail}
                  title="Đóng chi tiết"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Partner Header Card */}
            <div className="pv-drawer-header-card">
              <div className="pv-dh-main">
                <div className="pv-dh-left">
                  {(() => {
                    const drawerId = activeVerification.verificationId || activeVerification._id;
                    const drawerAvatar = sanitizeRealAvatarUrl(activeVerification.businessProfile?.avatar);
                    if (!drawerAvatar || avatarErrors[`drawer_${drawerId}`]) {
                      return (
                        <div
                          className="pv-dh-avatar-fallback"
                          style={{ background: '#F6F1EA' }}
                          aria-hidden="true"
                        />
                      );
                    }
                    return (
                      <img
                        src={drawerAvatar}
                        alt=""
                        className="pv-dh-avatar"
                        onError={() => handleAvatarError(`drawer_${drawerId}`)}
                      />
                    );
                  })()}
                  <div className="pv-dh-name-group">
                    <h2>
                      {activeVerification.businessProfile?.businessName ||
                        activeVerification.businessName ||
                        'Đối tác TàGo'}
                    </h2>
                    <div className="pv-dh-subgroup">
                      <span className="pv-partner-code">
                        {activeVerification.partnerCode || `#DT${String(activeVerification.verificationId || activeVerification._id).slice(-5).toUpperCase()}`}
                      </span>
                      {activeVerification.verificationType === 'ADD_CAPABILITY' && (
                        <span
                          style={{
                            background: '#ede9fe',
                            color: '#6d28d9',
                            border: '1px solid #ddd6fe',
                            borderRadius: 999,
                            padding: '3px 10px',
                            fontSize: 11,
                            fontWeight: 700,
                          }}
                        >
                          Mở rộng vai trò (Đã KYC)
                        </span>
                      )}
                      <span
                        className={`pv-status-pill pv-status-${(activeVerification.status || 'SUBMITTED').toLowerCase().replace('_', '-')}`}
                      >
                        <span className="pv-status-dot"></span>
                        <span>{STATUS_LABELS[activeVerification.status] || activeVerification.status}</span>
                      </span>
                      {activeVerification.requestedCapabilities?.includes('AODAI_RENTAL') && (
                        <span className="pv-cap-badge pv-cap-aodai">
                          <Shirt size={12} />
                          <span>Cho thuê Áo dài</span>
                        </span>
                      )}
                      {activeVerification.requestedCapabilities?.includes('PHOTOGRAPHY') && (
                        <span className="pv-cap-badge pv-cap-photo">
                          <Camera size={12} />
                          <span>Chụp ảnh</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className="pv-dh-details-bar">
                <div className="pv-dh-item">
                  <span className="label">Mã số thuế:</span>
                  <span className="val">{activeVerification.businessProfile?.taxCode || activeVerification.taxCode || 'Chưa cung cấp'}</span>
                </div>
                <div className="pv-dh-item">
                  <span className="label">Hotline:</span>
                  <span className="val">{activeVerification.businessProfile?.phone || activeVerification.phone || 'Chưa cập nhật'}</span>
                </div>
                <div className="pv-dh-item">
                  <span className="label">Email:</span>
                  <span className="val">
                    {activeVerification.businessProfile?.email || activeVerification.email || 'Chưa cập nhật'}
                  </span>
                </div>
                <div className="pv-dh-item">
                  <span className="label">Địa chỉ:</span>
                  <span className="val">
                    {activeVerification.businessProfile?.address || activeVerification.address || 'Chưa cập nhật'}
                  </span>
                </div>
                <div className="pv-dh-item">
                  <span className="label">Đại diện:</span>
                  <span className="val">
                    {activeVerification.businessProfile?.ownerName || activeVerification.ownerName || 'Chưa cập nhật'}
                  </span>
                </div>
              </div>
            </div>

            {/* 4 Subtabs */}
            <div className="pv-drawer-subtabs">
              <button
                className={`pv-subtab-btn ${activeSubtab === 'overview' ? 'active' : ''}`}
                onClick={() => setActiveSubtab('overview')}
              >
                Tổng quan
              </button>
              <button
                className={`pv-subtab-btn ${activeSubtab === 'details' ? 'active' : ''}`}
                onClick={() => setActiveSubtab('details')}
              >
                Thông tin chi tiết
              </button>
              <button
                className={`pv-subtab-btn ${activeSubtab === 'documents' ? 'active' : ''}`}
                onClick={() => setActiveSubtab('documents')}
              >
                Giấy tờ & OCR
              </button>
              <button
                className={`pv-subtab-btn ${activeSubtab === 'history' ? 'active' : ''}`}
                onClick={() => setActiveSubtab('history')}
              >
                Lịch sử thẩm định
              </button>
            </div>

            {/* Subtabs Body */}
            <div className="pv-drawer-body">
              {/* TAB 1: TỔNG QUAN (2-Column Grid Layout matching Figma) */}
              {activeSubtab === 'overview' && (
                <div className="pv-overview-layout">
                  {/* CỘT TRÁI (Main Info, Score, Capabilities) */}
                  <div className="pv-overview-col-left">
                    {activeVerification.verificationType === 'ADD_CAPABILITY' && (
                      <div
                        className="pv-card-box"
                        style={{
                          background: 'linear-gradient(135deg, #f5f3ff 0%, #ede9fe 100%)',
                          borderColor: '#ddd6fe',
                          marginBottom: 16,
                        }}
                      >
                        <div style={{ fontWeight: 700, color: '#5b21b6', fontSize: 14, marginBottom: 6 }}>
                          Yêu cầu mở rộng vai trò dịch vụ (Đối tác đã xác minh KYC)
                        </div>
                        <div style={{ fontSize: 13, color: '#4c1d95', lineHeight: 1.55 }}>
                          <div>
                            • <b>Vai trò đang hoạt động:</b>{' '}
                            {Array.isArray(activeVerification.existingCapabilities) &&
                            activeVerification.existingCapabilities.length > 0
                              ? activeVerification.existingCapabilities
                                  .map((c: string) =>
                                    c === 'AODAI_RENTAL' ? 'Cho thuê Áo dài' : 'Nhiếp ảnh',
                                  )
                                  .join(', ')
                              : 'Đã kích hoạt đối tác'}
                          </div>
                          <div>
                            • <b>Vai trò xin mở rộng thêm:</b>{' '}
                            {(activeVerification.requestedCapabilities || [])
                              .map((c: string) =>
                                c === 'AODAI_RENTAL' ? 'Cho thuê Áo dài' : 'Nhiếp ảnh',
                              )
                              .join(', ')}
                          </div>
                          <div>
                            • <b>Lưu ý thẩm định:</b> CCCD và thông tin pháp lý đã được duyệt ở hồ sơ ban đầu; chỉ cần thẩm định thông tin & tài liệu minh chứng của vai trò mới.
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Score & Revisions Grid */}
                    <div className="pv-score-grid">
                      {(() => {
                        const isUpgradeDoc = activeVerification.verificationType === 'ADD_CAPABILITY';
                        const reqCount =
                          activeVerification.requiredDocumentsCount ||
                          activeVerification.requiredDocuments?.length ||
                          (isUpgradeDoc ? Math.max(activeVerification.requestedCapabilities?.length || 1, 1) : 5);
                        const validCount = activeVerification.documentsValid ?? 0;
                        const pct = Math.min(100, Math.round((validCount / Math.max(reqCount, 1)) * 100));
                        return (
                          <div className="pv-score-card">
                            <div
                              className="pv-donut-circle"
                              style={{
                                background: `conic-gradient(#059669 0% ${pct}%, #EAE2D8 ${pct}% 100%)`,
                              }}
                            >
                              <div className="pv-donut-inner">
                                {validCount}/{reqCount}
                              </div>
                            </div>
                            <div className="pv-score-info">
                              <h4>Tài liệu hợp lệ ({pct}%)</h4>
                              <p>
                                {isUpgradeDoc
                                  ? `Đã nộp ${validCount}/${reqCount} minh chứng bắt buộc cho vai trò mở rộng (đã kế thừa KYC).`
                                  : `Hồ sơ đáp ứng ${validCount} trên ${reqCount} tiêu chuẩn đối tác TàGo Escrow.`}
                              </p>
                            </div>
                          </div>
                        );
                      })()}

                      <div className="pv-score-card">
                        <div className="pv-rev-num">
                          {activeVerification.verificationRevision ?? 0}
                        </div>
                        <div className="pv-score-info">
                          <h4>Lần yêu cầu sửa đổi</h4>
                          <p>
                            {(activeVerification.verificationRevision ?? 0) === 0
                              ? 'Hồ sơ đã gửi trực tiếp, chưa qua lần bổ sung nào.'
                              : `Hồ sơ đã qua ${activeVerification.verificationRevision} lần yêu cầu bổ sung.`}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Thông tin cơ bản Box */}
                    <div className="pv-card-box">
                      <div className="pv-card-header">
                        <h3 className="pv-card-title">
                          <Building size={16} color="#881337" />
                          <span>Thông tin cơ bản</span>
                        </h3>
                        <button
                          className="pv-card-edit-btn"
                          onClick={() => {
                            Swal.fire({
                              title: 'Chỉnh sửa thông tin hồ sơ',
                              text: 'Admin có thể hiệu chỉnh thông tin đối tác trực tiếp trong trường hợp đối soát hợp lệ.',
                              icon: 'info',
                            });
                          }}
                        >
                          <Edit3 size={13} />
                          <span>Chỉnh sửa</span>
                        </button>
                      </div>

                      <div className="pv-info-grid-2">
                        <div className="pv-info-item">
                          <span className="info-label">Mã số thuế</span>
                          <span className="info-val">
                            {activeVerification.businessProfile?.taxCode || 'Chưa cung cấp'}
                          </span>
                        </div>

                        <div className="pv-info-item">
                          <span className="info-label">Loại hình doanh nghiệp</span>
                          <span className="info-val">
                            {activeVerification.businessProfile?.businessType || 'Hộ kinh doanh cá thể'}
                          </span>
                        </div>

                        <div className="pv-info-item">
                          <span className="info-label">Người đại diện pháp luật</span>
                          <span className="info-val">
                            {activeVerification.businessProfile?.ownerName || 'Chưa cập nhật'}
                          </span>
                        </div>

                        <div className="pv-info-item">
                          <span className="info-label">Ngày nộp hồ sơ</span>
                          <span className="info-val">
                            {formatDate(activeVerification.submittedAt || activeVerification.createdAt).date}
                          </span>
                        </div>

                        <div className="pv-info-item">
                          <span className="info-label">Số điện thoại</span>
                          <span className="info-val">
                            {activeVerification.businessProfile?.phone || 'Chưa cập nhật'}
                          </span>
                        </div>

                        <div className="pv-info-item">
                          <span className="info-label">Email liên hệ</span>
                          <span className="info-val">
                            {activeVerification.businessProfile?.email || 'Đang cập nhật'}
                          </span>
                        </div>

                        <div className="pv-info-item" style={{ gridColumn: 'span 2' }}>
                          <span className="info-label">Địa chỉ kinh doanh</span>
                          <span className="info-val">
                            {activeVerification.businessProfile?.address || 'Đang cập nhật địa chỉ'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Năng lực kinh doanh & Cơ sở vật chất Box */}
                    <div className="pv-card-box">
                      <div className="pv-card-header">
                        <h3 className="pv-card-title">
                          <Building size={16} color="#881337" />
                          <span>Năng lực kinh doanh & cơ sở vật chất</span>
                        </h3>
                      </div>

                      {/* Box 1: Áo Dài (Hiển thị nếu có đăng ký Cho thuê Áo dài) */}
                      {(activeVerification.requestedCapabilities?.includes('AODAI_RENTAL') ||
                        !activeVerification.requestedCapabilities ||
                        activeVerification.requestedCapabilities.length === 0) && (
                          <div className="pv-cap-card">
                            <div className="pv-cap-head">
                              <div className="pv-cap-title">
                                <Shirt size={16} color="#be185d" />
                                <span>Cho thuê Trang phục truyền thống & Cổ phục</span>
                              </div>
                              <span className="pv-cap-badge-tag pv-cap-aodai">
                                {activeVerification.verificationType === 'ADD_CAPABILITY'
                                  ? 'Mở rộng vai trò'
                                  : 'Năng lực chính'}
                              </span>
                            </div>
                            <div className="pv-cap-body">
                              <div>
                                • <b>Địa chỉ nhận trả đồ:</b>{' '}
                                {activeVerification.aodaiInfo?.pickupAddress ||
                                  activeVerification.businessProfile?.address ||
                                  'Chưa cập nhật'}
                              </div>
                              <div>
                                • <b>Kích cỡ hỗ trợ:</b>{' '}
                                {activeVerification.aodaiInfo?.sizeSupport || 'Chưa cập nhật'}
                              </div>
                              <div>
                                • <b>Chính sách cho thuê:</b>{' '}
                                {formatPolicySummary(activeVerification.aodaiInfo?.rentalPolicy, 'rental')}
                              </div>
                              <div>
                                • <b>Chính sách cọc:</b>{' '}
                                {formatPolicySummary(activeVerification.aodaiInfo?.depositPolicy, 'deposit')}
                              </div>
                            </div>
                          </div>
                        )}

                      {/* Box 2: Chụp ảnh (Hiển thị nếu có đăng ký Chụp ảnh) */}
                      {activeVerification.requestedCapabilities?.includes('PHOTOGRAPHY') && (
                        <div className="pv-cap-card">
                          <div className="pv-cap-head">
                            <div className="pv-cap-title">
                              <Camera size={16} color="#0369a1" />
                              <span>Dịch vụ Nhiếp ảnh & Ngoại cảnh</span>
                            </div>
                            <span className="pv-cap-badge-tag pv-cap-photo">
                              {activeVerification.verificationType === 'ADD_CAPABILITY'
                                ? 'Mở rộng vai trò'
                                : 'Nhiếp ảnh chuyên nghiệp'}
                            </span>
                          </div>
                          <div className="pv-cap-body">
                            <div>
                              • <b>Tên Studio / Thương hiệu:</b>{' '}
                              {activeVerification.photographyInfo?.studioName ||
                                activeVerification.businessProfile?.businessName ||
                                'Chưa cập nhật'}
                            </div>
                            <div>
                              • <b>Địa bàn hoạt động:</b>{' '}
                              {activeVerification.photographyInfo?.workingArea || 'Chưa cập nhật'}
                            </div>
                            <div>
                              • <b>Phong cách chụp ảnh:</b>{' '}
                              {activeVerification.photographyInfo?.photographyStyles?.length
                                ? activeVerification.photographyInfo.photographyStyles.join(', ')
                                : 'Chưa cập nhật'}
                            </div>
                            {activeVerification.photographyInfo?.portfolioUrls?.length ? (
                              <div>
                                • <b>Link Portfolio tham khảo:</b>{' '}
                                {activeVerification.photographyInfo.portfolioUrls.join(', ')}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* CỘT PHẢI (Documents Checklist + Internal Notes) */}
                  <div className="pv-overview-col-right">
                    {/* Hồ sơ minh chứng tóm tắt */}
                    <div className="pv-card-box">
                      <div className="pv-card-header">
                        <h3 className="pv-card-title">
                          <FileText size={16} color="#881337" />
                          <span>
                            Hồ sơ minh chứng ({activeVerification.documents?.length || 0} tài liệu)
                          </span>
                        </h3>
                        <button
                          className="pv-card-edit-btn"
                          onClick={() => setActiveSubtab('documents')}
                        >
                          <ExternalLink size={12} />
                          <span>Xem chi tiết</span>
                        </button>
                      </div>

                      <div className="pv-quick-doc-list">
                        {Array.isArray(activeVerification.documents) &&
                        activeVerification.documents.length > 0 ? (
                          activeVerification.documents.map((doc: any) => {
                            const cur =
                              doc.current ||
                              doc.versions?.find((v: any) => v.isCurrent) ||
                              null;
                            const isUploaded = cur?.uploadStatus === 'UPLOADED';
                            const label =
                              documentLabels[doc.documentType as ProviderDocumentType] ||
                              doc.documentType;
                            const id = activeVerification.verificationId || activeVerification._id;

                            return (
                              <div
                                key={doc.documentType}
                                className="pv-quick-doc-item"
                                onClick={() => {
                                  if (isUploaded) {
                                    void handleViewRealDocument(id, doc.documentType, label);
                                  }
                                }}
                                style={{ cursor: isUploaded ? 'pointer' : 'default' }}
                                title={isUploaded ? 'Bấm để xem tài liệu gốc' : 'Chưa tải lên'}
                              >
                                <div className="pv-quick-doc-left">
                                  <div className="pv-quick-doc-icon">
                                    {doc.documentType === 'SHOP_PHOTO_PROOF' ? (
                                      <Shirt size={16} />
                                    ) : doc.documentType === 'STUDIO_PORTFOLIO_PROOF' ? (
                                      <Camera size={16} />
                                    ) : (
                                      <FileText size={16} />
                                    )}
                                  </div>
                                  <div className="pv-quick-doc-info">
                                    <span className="pv-quick-doc-title">
                                      {label} {doc.required ? '*' : ''}
                                    </span>
                                    <span className="pv-quick-doc-meta">
                                      {isUploaded
                                        ? `${cur.originalFileName || 'Tệp đã tải lên'} (v${cur.versionNo})`
                                        : 'Chưa tải lên'}
                                    </span>
                                  </div>
                                </div>
                                <span
                                  className={`pv-cap-badge ${isUploaded ? 'pv-cap-photo' : 'pv-cap-aodai'}`}
                                >
                                  {isUploaded ? 'Xem file' : 'Thiếu'}
                                </span>
                              </div>
                            );
                          })
                        ) : (
                          <div style={{ color: '#665B54', fontSize: 13, padding: '8px 0' }}>
                            Chưa có tài liệu nào được tải lên.
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Ghi chú nội bộ thẩm định Box */}
                    <div className="pv-card-box">
                      <div className="pv-card-header">
                        <h3 className="pv-card-title">
                          <FileText size={16} color="#881337" />
                          <span>Ghi chú nội bộ thẩm định</span>
                        </h3>
                      </div>

                      <div className="pv-notes-list">
                        {(activeVerification.internalNotes && activeVerification.internalNotes.length > 0) ? (
                          activeVerification.internalNotes.map((note: any, idx: number) => {
                            const noteAvatar = sanitizeRealAvatarUrl(note.avatar);
                            return (
                            <div key={idx} className="pv-note-item">
                              {noteAvatar && !avatarErrors[`note_${idx}`] ? (
                                <img
                                  src={noteAvatar}
                                  alt={note.adminName}
                                  className="pv-note-avatar"
                                  onError={() => handleAvatarError(`note_${idx}`)}
                                />
                              ) : (
                                <div
                                  className="pv-note-avatar"
                                  style={{ background: '#F6F1EA' }}
                                  aria-hidden="true"
                                />
                              )}
                              <div className="pv-note-content">
                                <div className="pv-note-head">
                                  <span className="pv-note-author">{note.adminName || 'System Admin'}</span>
                                  <span className="pv-note-time">
                                    {formatDate(note.createdAt).date} {formatDate(note.createdAt).time}
                                  </span>
                                </div>
                                <p className="pv-note-text">{note.content}</p>
                              </div>
                            </div>
                            );
                          })
                        ) : (
                          <div style={{ color: '#665B54', fontSize: '12px', fontStyle: 'italic' }}>
                            Chưa có ghi chú nội bộ nào cho hồ sơ này.
                          </div>
                        )}
                      </div>

                      <div className="pv-note-input-row">
                        <input
                          type="text"
                          placeholder="Thêm ghi chú nội bộ (chỉ ban quản trị nhìn thấy)..."
                          className="pv-note-input"
                          value={internalNoteInput}
                          onChange={(e) => setInternalNoteInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleAddInternalNote();
                          }}
                        />
                        <button
                          className="pv-note-submit-btn"
                          disabled={isSubmittingNote || !internalNoteInput.trim()}
                          onClick={handleAddInternalNote}
                        >
                          <Send size={13} style={{ marginRight: 4 }} />
                          <span>Lưu ghi chú</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: THÔNG TIN CHI TIẾT */}
              {activeSubtab === 'details' && (
                <div className="pv-card-box">
                  <div className="pv-card-header">
                    <h3 className="pv-card-title">Hồ sơ pháp lý & Điều khoản cam kết</h3>
                  </div>
                  <div className="pv-info-grid-2">
                    <div className="pv-info-item">
                      <span className="info-label">Mô tả doanh nghiệp</span>
                      <span className="info-val">
                        {activeVerification.businessProfile?.description || 'Chưa cập nhật mô tả doanh nghiệp'}
                      </span>
                    </div>

                    <div className="pv-info-item">
                      <span className="info-label">Tài khoản thanh toán Escrow</span>
                      <span className="info-val">
                        {(() => {
                          const bank =
                            (activeVerification as any).bankAccount ||
                            (activeVerification as any).payoutAccount ||
                            (activeVerification.businessProfile as any)?.bankAccount;
                          if (bank && typeof bank === 'object') {
                            const parts = [
                              bank.bankName || bank.bankCode,
                              bank.accountNumber,
                              bank.accountHolder ? `(${bank.accountHolder})` : '',
                            ].filter(Boolean);
                            return parts.length > 0 ? parts.join(' - ') : 'Chưa cung cấp tài khoản ngân hàng';
                          }
                          return typeof bank === 'string' && bank.trim()
                            ? bank
                            : 'Chưa cung cấp tài khoản ngân hàng';
                        })()}
                      </span>
                    </div>

                    <div className="pv-info-item">
                      <span className="info-label">Điều khoản dịch vụ & Escrow</span>
                      <span className="info-val">
                        {(activeVerification as any).agreementAcceptedAt ||
                        (activeVerification as any).termsAcceptedAt ||
                        (activeVerification as any).termsAccepted ||
                        activeVerification.submittedAt ? (
                          <>
                            <CheckCircle2 size={14} color="#16a34a" style={{ display: 'inline', marginRight: 4 }} />
                            Đã chấp thuận khi gửi hồ sơ
                          </>
                        ) : (
                          'Chưa ghi nhận chấp thuận'
                        )}
                      </span>
                    </div>

                    <div className="pv-info-item">
                      <span className="info-label">Thời điểm chấp thuận cam kết</span>
                      <span className="info-val">
                        {formatDate(activeVerification.consent?.acceptedAt || activeVerification.submittedAt).date}{' '}
                        {formatDate(activeVerification.consent?.acceptedAt || activeVerification.submittedAt).time}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: GIẤY TỜ & OCR */}
              {activeSubtab === 'documents' && (
                <div>
                  {(activeVerification.documents && activeVerification.documents.length > 0) ? (
                    activeVerification.documents.map((doc: any, idx: number) => {
                      const activeId = activeVerification.verificationId || activeVerification._id;
                      const cur = doc.versions?.find((v: any) => v.isCurrent) || doc.current || {};
                      const isUploaded = cur.uploadStatus === 'UPLOADED';
                      const label = documentLabels[doc.documentType as ProviderDocumentType] || doc.documentType;
                      const isOcrApplicable = OCR_APPLICABLE_DOC_TYPES.has(doc.documentType);
                      const isIdentityFrontOrPassport =
                        doc.documentType === 'IDENTITY_CARD_FRONT' || doc.documentType === 'PASSPORT';
                      const isIdentityBack = doc.documentType === 'IDENTITY_CARD_BACK';

                      const rawWarnings: string[] =
                        Array.isArray(cur.ocr?.warningCodes) && cur.ocr.warningCodes.length > 0
                          ? cur.ocr.warningCodes
                          : Array.isArray(cur.mismatchFlags)
                            ? cur.mismatchFlags
                            : [];

                      const detectedName = ocrValue(cur.extractedFields?.fullName);
                      const detectedId = ocrValue(cur.extractedFields?.idNumberMasked);
                      const detectedDob = ocrValue(cur.extractedFields?.dateOfBirth);
                      const detectedAddress = ocrValue(cur.extractedFields?.address);
                      const enteredOwnerName = activeVerification.businessProfile?.ownerName?.trim() || '';
                      const enteredTaxCode = activeVerification.businessProfile?.taxCode?.trim() || '';
                      const enteredAddress = activeVerification.businessProfile?.address?.trim() || '';

                      const ocrNotStarted = !cur.ocrStatus || cur.ocrStatus === 'NOT_STARTED';
                      const ocrProcessing =
                        cur.ocrStatus === 'OCR_PROCESSING' || cur.ocr?.executionStatus === 'PROCESSING';
                      const ocrConfidence =
                        typeof cur.ocrConfidence === 'number' && cur.ocrConfidence > 0
                          ? Math.round(cur.ocrConfidence * 100)
                          : null;

                      const hasBackendNameMismatch =
                        rawWarnings.includes('OWNER_NAME_MISMATCH') ||
                        rawWarnings.includes('OWNER_NAME_NOT_FOUND_IN_OCR_TEXT');
                      const hasNameUncertain = rawWarnings.includes('OWNER_NAME_UNCERTAIN');

                      // Defense-in-depth: also detect mismatch directly if both OCR fullName & entered ownerName exist
                      const nameMismatchDetected =
                        isIdentityFrontOrPassport &&
                        (hasBackendNameMismatch ||
                          Boolean(
                            detectedName &&
                              enteredOwnerName &&
                              !areNamesConsistent(detectedName, enteredOwnerName),
                          ));

                      const nameMatched =
                        isIdentityFrontOrPassport &&
                        !ocrNotStarted &&
                        !nameMismatchDetected &&
                        !hasNameUncertain &&
                        Boolean(
                          detectedName &&
                            enteredOwnerName &&
                            areNamesConsistent(detectedName, enteredOwnerName),
                        );

                      const displayWarnings = [...rawWarnings];
                      if (nameMismatchDetected && !hasBackendNameMismatch) {
                        displayWarnings.unshift('OWNER_NAME_MISMATCH');
                      }

                      let badgeText = 'Chưa tải lên';
                      let badgeStyle: React.CSSProperties = {
                        background: '#F6F1EA',
                        color: '#665B54',
                      };
                      if (isUploaded) {
                        if (!isOcrApplicable) {
                          badgeText = 'Minh chứng hình ảnh (Duyệt tay)';
                          badgeStyle = { background: '#eff6ff', color: '#1d4ed8' };
                        } else if (ocrProcessing) {
                          badgeText = 'Đang chạy OCR...';
                          badgeStyle = { background: '#e0f2fe', color: '#0369a1' };
                        } else if (ocrNotStarted) {
                          badgeText = 'Chưa đối chiếu OCR';
                          badgeStyle = { background: '#F6F1EA', color: '#5C5052' };
                        } else if (nameMismatchDetected || cur.ocrStatus === 'MISMATCH_DETECTED') {
                          badgeText = 'Thông tin không khớp';
                          badgeStyle = { background: '#fee2e2', color: '#b91c1c' };
                        } else if (cur.ocrStatus === 'OCR_FAILED') {
                          badgeText = 'OCR không đọc được ảnh';
                          badgeStyle = { background: '#fee2e2', color: '#b91c1c' };
                        } else if (
                          (cur.ocrStatus === 'MATCH' || cur.ocrStatus === 'OCR_PASSED') &&
                          displayWarnings.length === 0
                        ) {
                          badgeText =
                            ocrConfidence !== null ? `OCR Đạt (${ocrConfidence}%)` : 'OCR Đạt';
                          badgeStyle = { background: '#dcfce7', color: '#15803d' };
                        } else {
                          badgeText =
                            ocrConfidence !== null
                              ? `Cần kiểm tra lại (${ocrConfidence}%)`
                              : 'Cần kiểm tra lại';
                          badgeStyle = { background: '#fef3c7', color: '#b45309' };
                        }
                      }

                      const thumbUrl = docThumbUrls[`${activeId}:${doc.documentType}`];

                      return (
                        <div key={idx} className="pv-doc-row">
                          <div
                            className="pv-doc-thumb-box"
                            style={{
                              cursor: isUploaded ? 'pointer' : 'default',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: '#F6F1EA',
                            }}
                            onClick={() => {
                              if (isUploaded) {
                                void handleViewRealDocument(activeId, doc.documentType, label);
                              }
                            }}
                            title={isUploaded ? 'Bấm để xem ảnh gốc' : 'Chưa tải lên'}
                          >
                            {thumbUrl ? (
                              <img src={thumbUrl} alt={label} />
                            ) : (
                              <div
                                style={{
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  gap: 4,
                                  color: '#665B54',
                                  fontSize: 11,
                                  padding: 6,
                                  textAlign: 'center',
                                }}
                              >
                                {doc.documentType === 'SHOP_PHOTO_PROOF' ? (
                                  <Shirt size={22} />
                                ) : doc.documentType === 'STUDIO_PORTFOLIO_PROOF' ? (
                                  <Camera size={22} />
                                ) : (
                                  <FileText size={22} />
                                )}
                                <span>{isUploaded ? (cur.mimeType === 'application/pdf' ? 'PDF' : 'Đang tải') : 'Trống'}</span>
                              </div>
                            )}
                            {isUploaded && (
                              <div
                                style={{
                                  position: 'absolute',
                                  bottom: 2,
                                  right: 2,
                                  background: 'rgba(0,0,0,0.6)',
                                  borderRadius: 3,
                                  padding: 2,
                                  color: '#ffffff',
                                }}
                              >
                                <Maximize2 size={11} />
                              </div>
                            )}
                          </div>

                          <div className="pv-doc-info-col">
                            <div className="pv-doc-title-row">
                              <span className="pv-doc-name">
                                {label}{' '}
                                {cur.versionNo ? (
                                  <span style={{ fontSize: 11, color: '#665B54', fontWeight: 500 }}>
                                    (v{cur.versionNo})
                                  </span>
                                ) : null}
                              </span>
                              <span className="pv-cap-badge" style={badgeStyle}>
                                {badgeText}
                              </span>
                            </div>

                            {isIdentityFrontOrPassport && isUploaded && (
                              <table className="pv-ocr-comparison-table">
                                <thead>
                                  <tr>
                                    <th>Trường thông tin</th>
                                    <th>Dữ liệu OCR nhận diện</th>
                                    <th>Dữ liệu đối tác nhập</th>
                                    <th>Đối soát</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  <tr>
                                    <td>Chủ sở hữu / Đại diện</td>
                                    <td style={{ fontWeight: 600 }}>
                                      {ocrNotStarted
                                        ? 'Chưa chạy OCR'
                                        : detectedName || 'Không đọc được từ ảnh'}
                                    </td>
                                    <td>{enteredOwnerName || 'Chưa nhập'}</td>
                                    <td>
                                      {ocrNotStarted ? (
                                        <span style={{ color: '#665B54', fontWeight: 600 }}>
                                          Chưa đối soát
                                        </span>
                                      ) : nameMismatchDetected ? (
                                        <span style={{ color: '#dc2626', fontWeight: 700 }}>
                                          Không trùng khớp
                                        </span>
                                      ) : hasNameUncertain ? (
                                        <span style={{ color: '#d97706', fontWeight: 700 }}>
                                          Cần kiểm tra lại
                                        </span>
                                      ) : nameMatched ? (
                                        <span style={{ color: '#16a34a', fontWeight: 700 }}>
                                          Trùng khớp
                                        </span>
                                      ) : (
                                        <span style={{ color: '#d97706', fontWeight: 600 }}>
                                          Chưa nhận diện được
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                  <tr>
                                    <td>Số CCCD</td>
                                    <td style={{ fontWeight: 600 }}>
                                      {ocrNotStarted
                                        ? 'Chưa chạy OCR'
                                        : detectedId || 'Không đọc được từ ảnh'}
                                    </td>
                                    <td style={{ color: '#665B54' }}>
                                      Ẩn để bảo mật (chỉ đối chiếu qua ảnh)
                                    </td>
                                    <td>
                                      {ocrNotStarted ? (
                                        <span style={{ color: '#665B54', fontWeight: 600 }}>
                                          Chưa đối soát
                                        </span>
                                      ) : rawWarnings.includes('ID_NUMBER_INCONSISTENT') ? (
                                        <span style={{ color: '#dc2626', fontWeight: 700 }}>
                                          Cấu trúc không hợp lệ
                                        </span>
                                      ) : detectedId ? (
                                        <span style={{ color: '#16a34a', fontWeight: 700 }}>
                                          Đã nhận diện
                                        </span>
                                      ) : (
                                        <span style={{ color: '#d97706', fontWeight: 600 }}>
                                          Chưa đọc được số
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                  {detectedDob && (
                                    <tr>
                                      <td>Ngày sinh</td>
                                      <td>{detectedDob}</td>
                                      <td style={{ color: '#665B54' }}>—</td>
                                      <td style={{ color: '#5C5052' }}>Trích xuất OCR</td>
                                    </tr>
                                  )}
                                  {detectedAddress && (
                                    <tr>
                                      <td>Nơi thường trú / Địa chỉ</td>
                                      <td>{detectedAddress}</td>
                                      <td>{enteredAddress || 'Chưa nhập'}</td>
                                      <td style={{ color: '#5C5052' }}>Tham khảo</td>
                                    </tr>
                                  )}
                                </tbody>
                              </table>
                            )}

                            {isIdentityBack && isUploaded && (
                              <div
                                style={{
                                  fontSize: 13,
                                  color: '#5C5052',
                                  background: '#F6F1EA',
                                  border: '1px solid #EAE2D8',
                                  borderRadius: 8,
                                  padding: '8px 12px',
                                  margin: '6px 0',
                                }}
                              >
                                Mặt sau CCCD dùng để kiểm tra độ rõ nét, đặc điểm nhận dạng và ngày cấp (không chứa họ tên để so khớp với hồ sơ).
                              </div>
                            )}

                            {(doc.documentType === 'BUSINESS_LICENSE' ||
                              doc.documentType === 'TAX_REGISTRATION') &&
                              isUploaded && (
                                <table className="pv-ocr-comparison-table">
                                  <thead>
                                    <tr>
                                      <th>Trường thông tin</th>
                                      <th>Dữ liệu OCR nhận diện</th>
                                      <th>Dữ liệu đối tác nhập</th>
                                      <th>Đối soát</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    <tr>
                                      <td>Mã số thuế / Số ĐKKD</td>
                                      <td>{detectedId || 'Cần kiểm tra trực tiếp trên file'}</td>
                                      <td>{enteredTaxCode || 'Chưa cung cấp'}</td>
                                      <td>
                                        <span style={{ color: '#5C5052', fontWeight: 600 }}>
                                          Admin đối chiếu
                                        </span>
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              )}

                            {!isOcrApplicable && isUploaded && (
                              <div
                                style={{
                                  fontSize: 13,
                                  color: '#5C5052',
                                  background: '#F6F1EA',
                                  border: '1px solid #EAE2D8',
                                  borderRadius: 8,
                                  padding: '8px 12px',
                                  margin: '6px 0',
                                }}
                              >
                                Tệp minh chứng: <b>{cur.originalFileName || label}</b> — vui lòng mở ảnh gốc để thẩm định trực quan.
                              </div>
                            )}

                            {displayWarnings.length > 0 && (
                              <div
                                style={{
                                  background: '#fef2f2',
                                  border: '1px solid #fecaca',
                                  borderRadius: 8,
                                  padding: '8px 12px',
                                  margin: '8px 0',
                                  fontSize: 12,
                                  color: '#991b1b',
                                }}
                              >
                                <strong style={{ display: 'block', marginBottom: 4 }}>
                                  Cảnh báo từ hệ thống OCR:
                                </strong>
                                {displayWarnings.map((code) => (
                                  <div key={code}>
                                    • {OCR_WARNING_LABELS[code] || code}
                                  </div>
                                ))}
                              </div>
                            )}

                            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                              {isUploaded && (
                                <button
                                  className="pv-btn-view"
                                  style={{ padding: '4px 10px', fontSize: '11px' }}
                                  onClick={() =>
                                    void handleViewRealDocument(activeId, doc.documentType, label)
                                  }
                                >
                                  Xem tài liệu gốc
                                </button>
                              )}
                              {isUploaded && isOcrApplicable && (
                                <button
                                  className="pv-btn-view"
                                  style={{ padding: '4px 10px', fontSize: '11px' }}
                                  disabled={runningOcrDocType === doc.documentType}
                                  onClick={() => handleRunOcr(doc.documentType)}
                                >
                                  {runningOcrDocType === doc.documentType
                                    ? 'Đang quét OCR...'
                                    : 'Chạy lại OCR'}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="pv-card-box" style={{ color: '#665B54' }}>
                      Chưa có tài liệu nào được tải lên cho hồ sơ này.
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: LỊCH SỬ THẨM ĐỊNH */}
              {activeSubtab === 'history' && (
                <div className="pv-card-box">
                  <h3 className="pv-card-title" style={{ marginBottom: 16 }}>
                    Dòng thời gian thẩm định hồ sơ
                  </h3>
                  <div className="pv-timeline">
                    <div className="pv-tl-node">
                      <span className="pv-tl-title">Hồ sơ được đối tác khởi tạo</span>
                      <span className="pv-tl-meta">
                        {formatDate(activeVerification.createdAt).date}{' '}
                        {formatDate(activeVerification.createdAt).time} • Đối tác
                      </span>
                    </div>

                    <div className="pv-tl-node">
                      <span className="pv-tl-title">Hồ sơ đã nộp thành công lên hệ thống</span>
                      <span className="pv-tl-meta">
                        {formatDate(activeVerification.submittedAt || activeVerification.createdAt).date}{' '}
                        {formatDate(activeVerification.submittedAt || activeVerification.createdAt).time} •
                        Hệ thống ghi nhận
                      </span>
                    </div>

                    {activeVerification.status === 'UNDER_REVIEW' && (
                      <div className="pv-tl-node">
                        <span className="pv-tl-title">Ban quản trị tiếp nhận và bắt đầu đánh giá</span>
                        <span className="pv-tl-meta">Vừa xong • Ban Quản Trị</span>
                      </div>
                    )}

                    {activeVerification.status === 'APPROVED' && (
                      <div className="pv-tl-node">
                        <span className="pv-tl-title" style={{ color: '#059669' }}>
                          Phê duyệt và kích hoạt đối tác
                        </span>
                        <span className="pv-tl-meta">Hồ sơ đạt tiêu chuẩn TàGo</span>
                      </div>
                    )}

                    {activeVerification.status === 'REJECTED' && (
                      <div className="pv-tl-node">
                        <span className="pv-tl-title" style={{ color: '#e11d48' }}>
                          Từ chối kích hoạt hồ sơ
                        </span>
                        <span className="pv-tl-meta">Lý do: Không đáp ứng tiêu chuẩn</span>
                      </div>
                    )}

                    {activeVerification.status === 'NEEDS_CHANGES' && (
                      <div className="pv-tl-node">
                        <span className="pv-tl-title" style={{ color: '#7c3aed' }}>
                          Yêu cầu sửa đổi bổ sung giấy tờ
                        </span>
                        <span className="pv-tl-meta">Đang chờ đối tác tải lại minh chứng</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Fixed Action Bottom Footer */}
            <div className="pv-drawer-footer">
              <div className="pv-footer-left">
                Lần cập nhật cuối:{' '}
                <b>{formatDate(activeVerification.updatedAt || activeVerification.submittedAt).date}</b>{' '}
                {formatDate(activeVerification.updatedAt || activeVerification.submittedAt).time}
              </div>

              <div className="pv-footer-actions">
                {(activeVerification.status === 'SUBMITTED' ||
                  activeVerification.status === 'UNDER_REVIEW') && (
                  <>
                    <button
                      type="button"
                      className="pv-btn-req-changes"
                      onClick={handleOpenRequestChangesModal}
                    >
                      Yêu cầu bổ sung
                    </button>

                    <button
                      type="button"
                      className="pv-btn-reject"
                      onClick={handleOpenRejectModal}
                    >
                      Từ chối hồ sơ
                    </button>
                  </>
                )}

                {activeVerification.status === 'APPROVED' ? (
                  <button
                    type="button"
                    className="pv-btn-approve"
                    disabled
                    style={{ background: '#059669', display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <CheckCircle2 size={15} />
                    <span>Đã phê duyệt đối tác</span>
                  </button>
                ) : activeVerification.status === 'REJECTED' ? (
                  <button type="button" className="pv-btn-reject" disabled>
                    Đã từ chối hồ sơ
                  </button>
                ) : activeVerification.status === 'NEEDS_CHANGES' ? (
                  <button type="button" className="pv-btn-req-changes" disabled>
                    Đang chờ đối tác bổ sung
                  </button>
                ) : activeVerification.status === 'SUBMITTED' ? (
                  <button
                    type="button"
                    className="pv-btn-start-review"
                    onClick={() =>
                      handleStartReview(activeVerification.verificationId || activeVerification._id)
                    }
                  >
                    Bắt đầu đánh giá
                  </button>
                ) : (
                  <button
                    type="button"
                    className="pv-btn-approve"
                    onClick={() =>
                      handleApprove(activeVerification.verificationId || activeVerification._id)
                    }
                  >
                    Phê duyệt đối tác
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: TỪ CHỐI HỒ SƠ */}
      {isRejectModalOpen && (
        <div className="pv-modal-overlay" onClick={() => setIsRejectModalOpen(false)}>
          <div className="pv-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="pv-modal-header">
              <h3>Từ chối hồ sơ đối tác</h3>
              <button
                className="pv-modal-close-btn"
                onClick={() => setIsRejectModalOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label style={{ fontSize: '13px', fontWeight: 600, color: '#5C5052', marginBottom: 8, display: 'block' }}>
                Chọn lý do từ chối mẫu:
              </label>
              <div className="pv-chips-grid">
                {REJECT_PRESET_REASONS.map((reason, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`pv-chip ${rejectReason === reason ? 'selected' : ''}`}
                    onClick={() => setRejectReason(reason)}
                  >
                    {reason}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label style={{ fontSize: '13px', fontWeight: 600, color: '#5C5052', marginBottom: 6, display: 'block' }}>
                Ghi chú chi tiết gửi tới đối tác:
              </label>
              <textarea
                className="pv-textarea"
                placeholder="Nhập hướng dẫn hoặc lý do chi tiết..."
                value={rejectNote}
                onChange={(e) => setRejectNote(e.target.value)}
              />
            </div>

            <div className="pv-modal-actions">
              <button
                className="pv-btn-view"
                onClick={() => setIsRejectModalOpen(false)}
              >
                Hủy bỏ
              </button>
              <button
                className="pv-btn-reject"
                onClick={handleConfirmReject}
              >
                Xác nhận từ chối
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: YÊU CẦU BỔ SUNG */}
      {isRequestChangesModalOpen && (
        <div className="pv-modal-overlay" onClick={() => setIsRequestChangesModalOpen(false)}>
          <div className="pv-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="pv-modal-header">
              <h3>Yêu cầu bổ sung tài liệu</h3>
              <button
                className="pv-modal-close-btn"
                onClick={() => setIsRequestChangesModalOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div>
              <label style={{ fontSize: '13px', fontWeight: 600, color: '#5C5052', marginBottom: 8, display: 'block' }}>
                Chọn các tài liệu cần yêu cầu tải lại / bổ sung:
              </label>
              <div className="pv-chips-grid">
                {CHANGE_TARGET_OPTIONS.filter((opt) =>
                  activeVerification?.verificationType === 'ADD_CAPABILITY' ? !opt.newOnly : true,
                ).map((opt) => {
                  const isSel = changeTargets.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`pv-chip ${isSel ? 'selected' : ''}`}
                      onClick={() => {
                        setChangeTargets((prev) =>
                          isSel ? prev.filter((i) => i !== opt.id) : [...prev, opt.id],
                        );
                      }}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label style={{ fontSize: '13px', fontWeight: 600, color: '#5C5052', marginBottom: 6, display: 'block' }}>
                Hướng dẫn sửa đổi cụ thể:
              </label>
              <textarea
                className="pv-textarea"
                placeholder="Ví dụ: Vui lòng chụp lại ảnh mặt sau CCCD rõ nét, không bị lóa ánh đèn flash..."
                value={requestChangesNote}
                onChange={(e) => setRequestChangesNote(e.target.value)}
              />
            </div>

            <div className="pv-modal-actions">
              <button
                className="pv-btn-view"
                onClick={() => setIsRequestChangesModalOpen(false)}
              >
                Hủy
              </button>
              <button
                className="pv-btn-req-changes"
                onClick={handleConfirmRequestChanges}
              >
                Gửi yêu cầu bổ sung
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: DOCUMENT LIGHTBOX */}
      {lightboxDoc && (
        <div className="pv-modal-overlay" onClick={() => setLightboxDoc(null)}>
          <div className="pv-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div className="pv-lightbox-top">
              <span style={{ fontWeight: 700 }}>{lightboxDoc.title}</span>
              <button
                className="pv-modal-close-btn"
                style={{ color: '#ffffff' }}
                onClick={() => setLightboxDoc(null)}
              >
                <X size={18} />
              </button>
            </div>
            <div className="pv-lightbox-img-wrap">
              <img src={lightboxDoc.url} alt={lightboxDoc.title} />
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: SECURE CCCD CANVAS VAULT (NO BLOB URL + BREAK-GLASS + WATERMARK) */}
      {identityVaultVerificationId && (
        <IdentityCardSecureViewer
          asModal
          isOpen
          purpose="PROVIDER_KYC"
          contextId={identityVaultVerificationId}
          viewerRole="ADMIN"
          adminReason="KYC_REVIEW"
          onClose={() => setIdentityVaultVerificationId(null)}
        />
      )}
    </div>
  );
}

export default PartnerVerificationManagement;
