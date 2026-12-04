import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  Filter,
  History,
  KeyRound,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import Swal from 'sweetalert2';
import { IdentityCardSecureViewer } from '../../../components/identity/IdentityCardSecureViewer';
import {
  formatIdentityRemaining,
  IDENTITY_AUDIT_ACTION_LABELS,
  IDENTITY_OCR_STATUS_LABELS,
  identityService,
  type AdminIdentityAuditLogRow,
  type AdminIdentityDocumentRow,
  type AdminIdentityOverview,
  type IdentityChainVerificationResult,
  type IdentityPurpose,
} from '../../../services/identityService';

type SubTab = 'documents' | 'audit-logs';

const PURPOSE_LABELS: Record<IdentityPurpose, string> = {
  BOOKING_HANDOVER: 'Thuê cổ phục',
  PROVIDER_KYC: 'KYC Đối tác',
};

const ACTION_OPTIONS = [
  { value: 'ALL', label: 'Tất cả hành động' },
  { value: 'VIEW_DENIED', label: 'Bị từ chối (PBAC)' },
  { value: 'VIEW_GRANTED', label: 'Mở xem hợp lệ' },
  { value: 'UPLOADED', label: 'Tải & mã hóa' },
  { value: 'CONSENT_ACCEPTED', label: 'Đồng ý NĐ 13/2023' },
  { value: 'LEGAL_HOLD_APPLIED', label: 'Đóng băng (Legal Hold)' },
  { value: 'LEGAL_HOLD_RELEASED', label: 'Gỡ đóng băng' },
  { value: 'PURGED_AUTO', label: 'Tự hủy (Cron)' },
  { value: 'PURGED_BY_USER', label: 'Chủ xóa sớm' },
];

const ROLE_OPTIONS = [
  { value: 'ALL', label: 'Tất cả vai trò' },
  { value: 'CUSTOMER', label: 'Khách / Chủ hồ sơ' },
  { value: 'PROVIDER', label: 'Đối tác / Tiệm' },
  { value: 'ADMIN', label: 'Quản trị viên' },
  { value: 'SYSTEM', label: 'Hệ thống (Cron)' },
  { value: 'UNAUTHORIZED', label: 'Truy cập trái phép' },
];

function getActionBadgeStyle(action: string): React.CSSProperties {
  if (action === 'VIEW_DENIED' || action === 'OCR_FAILED') {
    return { background: '#FEF2F2', color: '#B91C1C', border: '1px solid #FECACA' };
  }
  if (action === 'LEGAL_HOLD_APPLIED') {
    return { background: '#FFFBEB', color: '#B45309', border: '1px solid #FDE68A' };
  }
  if (action === 'PURGED_AUTO' || action === 'PURGED_BY_USER') {
    return { background: '#F1F5F9', color: '#475569', border: '1px solid #CBD5E1' };
  }
  return { background: '#ECFDF5', color: '#047857', border: '1px solid #A7F3D0' };
}

export const IdentitySecurityAuditPanel: React.FC = () => {
  const [subTab, setSubTab] = useState<SubTab>('documents');
  const [overview, setOverview] = useState<AdminIdentityOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  // Documents tab state
  const [docPurpose, setDocPurpose] = useState('ALL');
  const [docStatus, setDocStatus] = useState('ALL');
  const [docSearch, setDocSearch] = useState('');
  const [docPage, setDocPage] = useState(1);
  const [docRows, setDocRows] = useState<AdminIdentityDocumentRow[]>([]);
  const [docTotal, setDocTotal] = useState(0);
  const [loadingDocs, setLoadingDocs] = useState(false);

  // Audit log tab state
  const [logPurpose, setLogPurpose] = useState('ALL');
  const [logAction, setLogAction] = useState('ALL');
  const [logRole, setLogRole] = useState('ALL');
  const [logPage, setLogPage] = useState(1);
  const [logRows, setLogRows] = useState<AdminIdentityAuditLogRow[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Security tools state
  const [verifyingChain, setVerifyingChain] = useState(false);
  const [chainResult, setChainResult] =
    useState<IdentityChainVerificationResult | null>(null);
  const [runningRetention, setRunningRetention] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Break-glass modal viewer state
  const [inspectTarget, setInspectTarget] = useState<{
    purpose: IdentityPurpose;
    contextId: string;
  } | null>(null);

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const data = await identityService.adminGetOverview();
      setOverview(data);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tải thống kê kho CCCD bảo mật.');
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const loadDocuments = useCallback(async () => {
    setLoadingDocs(true);
    try {
      const res = await identityService.adminListDocuments({
        purpose: docPurpose,
        retentionStatus: docStatus,
        search: docSearch,
        page: docPage,
        limit: 15,
      });
      setDocRows(res.items || []);
      setDocTotal(res.total || 0);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tải danh sách hồ sơ CCCD.');
    } finally {
      setLoadingDocs(false);
    }
  }, [docPurpose, docStatus, docSearch, docPage]);

  const loadAuditLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const res = await identityService.adminListAuditLogs({
        purpose: logPurpose,
        action: logAction,
        actorRole: logRole,
        page: logPage,
        limit: 20,
      });
      setLogRows(res.items || []);
      setLogTotal(res.total || 0);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể tải nhật ký kiểm toán CCCD.');
    } finally {
      setLoadingLogs(false);
    }
  }, [logPurpose, logAction, logRole, logPage]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  useEffect(() => {
    void loadAuditLogs();
  }, [loadAuditLogs]);

  const handleRefreshAll = async () => {
    setErrorMsg(null);
    await Promise.all([loadOverview(), loadDocuments(), loadAuditLogs()]);
  };

  const handleVerifyChain = async () => {
    setVerifyingChain(true);
    setErrorMsg(null);
    try {
      const res = await identityService.adminVerifyAuditChain();
      setChainResult(res);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể kiểm tra chuỗi băm SHA-256.');
    } finally {
      setVerifyingChain(false);
    }
  };

  const handleRunRetentionNow = async () => {
    const confirm = await Swal.fire({
      icon: 'question',
      title: 'Chạy quét tự hủy CCCD ngay?',
      text: 'Hệ thống sẽ rà soát toàn bộ hồ sơ CCCD quá hạn (24h đơn thuê / 72h KYC), áp dụng Legal Hold cho đơn tranh chấp/mất đồ và thực hiện Crypto-Shredding cho các hồ sơ hết hạn.',
      showCancelButton: true,
      confirmButtonText: 'Chạy quét ngay',
      cancelButtonText: 'Hủy',
      confirmButtonColor: '#8E1B2E',
    });
    if (!confirm.isConfirmed) return;

    setRunningRetention(true);
    setErrorMsg(null);
    try {
      const res = await identityService.adminRunRetentionNow();
      await handleRefreshAll();
      await Swal.fire({
        icon: 'success',
        title: 'Quét lưu trữ ngắn hạn hoàn tất',
        html: `<div style="font-size:13.5px;line-height:1.7">
          Đã kiểm tra: <b>${res.checked}</b> hồ sơ<br/>
          Đã tự hủy (Crypto-Shredding): <b>${res.purgedCount}</b> hồ sơ<br/>
          Đang đóng băng (Legal Hold): <b>${res.legalHoldCount}</b> hồ sơ
        </div>`,
        confirmButtonColor: '#8E1B2E',
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể kích hoạt quét tự hủy.');
    } finally {
      setRunningRetention(false);
    }
  };

  const docTotalPages = Math.max(1, Math.ceil(docTotal / 15));
  const logTotalPages = Math.max(1, Math.ceil(logTotal / 20));

  return (
    <div style={{ padding: '24px 28px', minHeight: '100%', color: '#0F172A' }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 14,
          marginBottom: 20,
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 12,
                background: '#FFF1F2',
                color: '#8E1B2E',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ShieldCheck size={22} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: '#1E1B2E' }}>
                Quản trị Bảo mật &amp; Kiểm toán CCCD (NĐ 13/2023/NĐ-CP)
              </h2>
              <p style={{ margin: '3px 0 0', fontSize: 13, color: '#64748B' }}>
                Giám sát tập trung kho CCCD mã hóa AES-256-GCM (KEK/DEK tách biệt), nhật ký kiểm toán chuỗi băm SHA-256 và chính sách tự hủy Crypto-Shredding.
              </p>
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 13px',
              borderRadius: 9,
              border: '1px solid #CBD5E1',
              background: '#FFFFFF',
              color: '#334155',
              fontSize: 12.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} />
            <span>Làm mới</span>
          </button>

          <button
            type="button"
            disabled={verifyingChain}
            onClick={() => void handleVerifyChain()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 13px',
              borderRadius: 9,
              border: '1px solid #A7F3D0',
              background: '#ECFDF5',
              color: '#065F46',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: verifyingChain ? 'wait' : 'pointer',
            }}
          >
            <CheckCircle2 size={14} />
            <span>
              {verifyingChain ? 'Đang kiểm tra...' : 'Kiểm tra Hash Chain'}
            </span>
          </button>

          <button
            type="button"
            disabled={runningRetention}
            onClick={() => void handleRunRetentionNow()}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 14px',
              borderRadius: 9,
              border: 'none',
              background: '#8E1B2E',
              color: '#FFFFFF',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: runningRetention ? 'wait' : 'pointer',
            }}
          >
            <Trash2 size={14} />
            <span>
              {runningRetention ? 'Đang quét tự hủy...' : 'Chạy quét tự hủy ngay'}
            </span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 14px',
            borderRadius: 10,
            background: '#FEF2F2',
            border: '1px solid #FECACA',
            color: '#991B1B',
            fontSize: 13,
            marginBottom: 16,
          }}
        >
          <AlertTriangle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {chainResult && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            padding: '12px 16px',
            borderRadius: 12,
            marginBottom: 16,
            background: chainResult.valid ? '#ECFDF5' : '#FEF2F2',
            border: `1px solid ${chainResult.valid ? '#A7F3D0' : '#FECACA'}`,
            color: chainResult.valid ? '#065F46' : '#991B1B',
            fontSize: 13,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {chainResult.valid ? (
              <ShieldCheck size={18} />
            ) : (
              <ShieldAlert size={18} />
            )}
            <span>
              {chainResult.valid ? (
                <>
                  <strong>Chuỗi Audit Log SHA-256 nguyên vẹn:</strong> đã đối chiếu{' '}
                  <strong>{chainResult.checkedCount}</strong> bản ghi liên tiếp, không phát hiện dấu hiệu chỉnh sửa hoặc xóa lén.
                </>
              ) : (
                <>
                  <strong>CẢNH BÁO ĐỨT GÃY HASH CHAIN:</strong> phát hiện sai lệch tính toàn vẹn tại bản ghi{' '}
                  <code>{chainResult.brokenAtId}</code> (trong {chainResult.checkedCount} bản ghi).
                </>
              )}
            </span>
          </div>
          <span style={{ fontSize: 11.5, opacity: 0.85 }}>
            Kiểm tra lúc {new Date(chainResult.checkedAt).toLocaleString('vi-VN')}
          </span>
        </div>
      )}

      {/* KPI Cards */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: 14,
          marginBottom: 16,
        }}
      >
        <div
          style={{
            background: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #E2E8F0',
            padding: 16,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748B', fontSize: 12, fontWeight: 600 }}>
            <span>ĐANG LƯU MÃ HÓA (ACTIVE)</span>
            <Lock size={16} color="#059669" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#059669', margin: '6px 0 4px' }}>
            {loadingOverview ? '…' : overview?.documents.active ?? 0}
          </div>
          <div style={{ fontSize: 11.5, color: '#64748B' }}>
            Thuê cổ phục: {overview?.documents.bookingHandover ?? 0} • KYC: {overview?.documents.providerKyc ?? 0}
          </div>
        </div>

        <div
          style={{
            background: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #E2E8F0',
            padding: 16,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748B', fontSize: 12, fontWeight: 600 }}>
            <span>ĐÓNG BĂNG (LEGAL HOLD)</span>
            <Clock size={16} color="#D97706" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#B45309', margin: '6px 0 4px' }}>
            {loadingOverview ? '…' : overview?.documents.legalHold ?? 0}
          </div>
          <div style={{ fontSize: 11.5, color: '#64748B' }}>
            Tự bảo lưu khi đơn Tranh chấp / Mất đồ
          </div>
        </div>

        <div
          style={{
            background: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #E2E8F0',
            padding: 16,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748B', fontSize: 12, fontWeight: 600 }}>
            <span>ĐÃ HỦY KHÓA DEK (PURGED)</span>
            <Trash2 size={16} color="#475569" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#334155', margin: '6px 0 4px' }}>
            {loadingOverview ? '…' : overview?.documents.purged ?? 0}
          </div>
          <div style={{ fontSize: 11.5, color: '#64748B' }}>
            Cron tự hủy: {overview?.audit.purgedAutoCount ?? 0} • Chủ xóa sớm: {overview?.audit.purgedByUserCount ?? 0}
          </div>
        </div>

        <div
          style={{
            background: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #E2E8F0',
            padding: 16,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748B', fontSize: 12, fontWeight: 600 }}>
            <span>TRUY CẬP BỊ CHẶN (PBAC)</span>
            <ShieldAlert size={16} color="#DC2626" />
          </div>
          <div style={{ fontSize: 26, fontWeight: 800, color: '#DC2626', margin: '6px 0 4px' }}>
            {loadingOverview ? '…' : overview?.audit.viewDeniedCount ?? 0}
          </div>
          <div style={{ fontSize: 11.5, color: '#64748B' }}>
            24h qua: {overview?.audit.last24hDeniedCount ?? 0} • Xem hợp lệ: {overview?.audit.viewGrantedCount ?? 0}
          </div>
        </div>
      </div>

      {/* Policy Governance Strip */}
      {overview && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            alignItems: 'center',
            padding: '10px 14px',
            borderRadius: 10,
            background: '#F8FAFC',
            border: '1px solid #E2E8F0',
            fontSize: 12,
            color: '#475569',
            marginBottom: 18,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#0F172A' }}>
            <KeyRound size={14} color="#8E1B2E" />
            Cấu hình quản trị khóa &amp; lưu trữ:
          </span>
          <span>
            Mã hóa: <strong>{overview.policy.encryptionAlgorithm}</strong> (KEK Key ID: <code>{overview.policy.activeKeyId}</code>)
          </span>
          <span>•</span>
          <span>
            Lưu đơn thuê: <strong>{overview.policy.bookingRetentionHours} giờ</strong> sau hoàn tất/hủy
          </span>
          <span>•</span>
          <span>
            Lưu KYC đối tác: <strong>{overview.policy.kycRetentionHours} giờ</strong> sau duyệt/từ chối
          </span>
          <span>•</span>
          <span>
            Rate limit: <strong>{overview.policy.hourlyViewLimit} lượt/giờ/tài khoản</strong>
          </span>
        </div>
      )}

      {/* Sub-tabs */}
      <div
        style={{
          display: 'flex',
          gap: 8,
          borderBottom: '1px solid #E2E8F0',
          marginBottom: 16,
        }}
      >
        <button
          type="button"
          onClick={() => setSubTab('documents')}
          style={{
            padding: '10px 16px',
            border: 'none',
            borderBottom:
              subTab === 'documents' ? '2.5px solid #8E1B2E' : '2.5px solid transparent',
            background: 'transparent',
            color: subTab === 'documents' ? '#8E1B2E' : '#64748B',
            fontWeight: 700,
            fontSize: 13.5,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <Lock size={15} />
          <span>Kho hồ sơ CCCD ({docTotal})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('audit-logs')}
          style={{
            padding: '10px 16px',
            border: 'none',
            borderBottom:
              subTab === 'audit-logs' ? '2.5px solid #8E1B2E' : '2.5px solid transparent',
            background: 'transparent',
            color: subTab === 'audit-logs' ? '#8E1B2E' : '#64748B',
            fontWeight: 700,
            fontSize: 13.5,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <History size={15} />
          <span>Nhật ký kiểm toán SHA-256 ({logTotal})</span>
        </button>
      </div>

      {/* Tab 1: Documents Metadata Table */}
      {subTab === 'documents' && (
        <div
          style={{
            background: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #E2E8F0',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '12px 16px',
              borderBottom: '1px solid #E2E8F0',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              alignItems: 'center',
              background: '#F8FAFC',
            }}
          >
            <div style={{ position: 'relative', flex: '1 1 220px', maxWidth: 320 }}>
              <Search
                size={14}
                color="#64748B"
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)' }}
              />
              <input
                type="text"
                value={docSearch}
                onChange={(e) => {
                  setDocSearch(e.target.value);
                  setDocPage(1);
                }}
                placeholder="Tìm mã đơn, tên, số CCCD che..."
                style={{
                  width: '100%',
                  padding: '7px 10px 7px 30px',
                  borderRadius: 8,
                  border: '1px solid #CBD5E1',
                  fontSize: 12.5,
                }}
              />
            </div>

            <select
              value={docPurpose}
              onChange={(e) => {
                setDocPurpose(e.target.value);
                setDocPage(1);
              }}
              style={{
                padding: '7px 10px',
                borderRadius: 8,
                border: '1px solid #CBD5E1',
                fontSize: 12.5,
                background: '#FFFFFF',
              }}
            >
              <option value="ALL">Tất cả luồng</option>
              <option value="BOOKING_HANDOVER">Thuê cổ phục (24h)</option>
              <option value="PROVIDER_KYC">KYC Đối tác (72h)</option>
            </select>

            <select
              value={docStatus}
              onChange={(e) => {
                setDocStatus(e.target.value);
                setDocPage(1);
              }}
              style={{
                padding: '7px 10px',
                borderRadius: 8,
                border: '1px solid #CBD5E1',
                fontSize: 12.5,
                background: '#FFFFFF',
              }}
            >
              <option value="ALL">Mọi trạng thái lưu</option>
              <option value="ACTIVE">Đang lưu mã hóa (ACTIVE)</option>
              <option value="LEGAL_HOLD">Đóng băng (LEGAL_HOLD)</option>
              <option value="PURGED">Đã hủy khóa (PURGED)</option>
            </select>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ background: '#F8FAFC', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Luồng &amp; Mã ngữ cảnh</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Chủ giấy tờ &amp; Số che</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Mã hóa &amp; OCR</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Vòng đời lưu trữ</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0', textAlign: 'right' }}>Đối soát</th>
                </tr>
              </thead>
              <tbody>
                {loadingDocs ? (
                  <tr>
                    <td colSpan={5} style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>
                      Đang tải danh sách hồ sơ CCCD...
                    </td>
                  </tr>
                ) : docRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>
                      Chưa có hồ sơ CCCD nào khớp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  docRows.map((row) => {
                    const ocr =
                      IDENTITY_OCR_STATUS_LABELS[row.ocrStatus] ||
                      IDENTITY_OCR_STATUS_LABELS.NOT_STARTED;
                    const rStatus = row.retention.status;
                    return (
                      <tr key={row.documentId} style={{ borderBottom: '1px solid #F1F5F9' }}>
                        <td style={{ padding: '11px 14px' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 8px',
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 700,
                              background:
                                row.purpose === 'PROVIDER_KYC' ? '#EFF6FF' : '#FFF1F2',
                              color:
                                row.purpose === 'PROVIDER_KYC' ? '#1D4ED8' : '#9F1239',
                              marginBottom: 4,
                            }}
                          >
                            {PURPOSE_LABELS[row.purpose]}
                          </span>
                          <div style={{ fontWeight: 700, color: '#0F172A' }}>
                            {row.contextCode || row.contextId.slice(-8).toUpperCase()}
                          </div>
                          <div style={{ fontSize: 11, color: '#94A3B8' }}>
                            ID: {row.contextId}
                          </div>
                        </td>
                        <td style={{ padding: '11px 14px' }}>
                          <div style={{ fontWeight: 700 }}>{row.fullName || 'Chưa trích xuất'}</div>
                          <div style={{ color: '#475569', fontFamily: 'monospace' }}>
                            {row.idNumberMasked || 'Chưa có số che'}
                          </div>
                          <div style={{ fontSize: 11, color: '#64748B' }}>
                            Consent: {row.consentAccepted ? `Đã đồng ý (${row.consentVersion || 'NĐ13'})` : 'Chưa'}
                          </div>
                        </td>
                        <td style={{ padding: '11px 14px' }}>
                          <div style={{ fontWeight: 600 }}>
                            {row.encryptionAlgorithm}
                            {row.encryptionKeyId ? ` (${row.encryptionKeyId})` : ' (DEK đã hủy)'}
                          </div>
                          <span
                            style={{
                              display: 'inline-block',
                              marginTop: 4,
                              padding: '2px 7px',
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 600,
                              background: ocr.bg,
                              color: ocr.color,
                              border: `1px solid ${ocr.border}`,
                            }}
                          >
                            {ocr.label}
                          </span>
                        </td>
                        <td style={{ padding: '11px 14px' }}>
                          <span
                            style={{
                              display: 'inline-block',
                              padding: '2px 8px',
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 700,
                              background:
                                rStatus === 'PURGED'
                                  ? '#F1F5F9'
                                  : rStatus === 'LEGAL_HOLD'
                                    ? '#FFFBEB'
                                    : '#ECFDF5',
                              color:
                                rStatus === 'PURGED'
                                  ? '#475569'
                                  : rStatus === 'LEGAL_HOLD'
                                    ? '#B45309'
                                    : '#047857',
                            }}
                          >
                            {rStatus}
                          </span>
                          <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 4 }}>
                            {rStatus === 'PURGED'
                              ? `Hủy lúc ${
                                  row.retention.purgedAt
                                    ? new Date(row.retention.purgedAt).toLocaleString('vi-VN')
                                    : ''
                                } (${row.retention.purgeReason || 'Crypto-Shredding'})`
                              : rStatus === 'LEGAL_HOLD'
                                ? row.retention.legalHoldReason || 'Đang xử lý tranh chấp'
                                : formatIdentityRemaining(row.retention.remainingSeconds)}
                          </div>
                        </td>
                        <td style={{ padding: '11px 14px', textAlign: 'right' }}>
                          <button
                            type="button"
                            onClick={() =>
                              setInspectTarget({
                                purpose: row.purpose,
                                contextId: row.contextId,
                              })
                            }
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              padding: '6px 10px',
                              borderRadius: 8,
                              border: '1px solid #FECDD3',
                              background: '#FFF1F2',
                              color: '#8E1B2E',
                              fontSize: 12,
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            <Eye size={13} />
                            <span>Mở Vault</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div
            style={{
              padding: '10px 16px',
              borderTop: '1px solid #E2E8F0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 12,
              color: '#64748B',
            }}
          >
            <span>
              Trang {docPage} / {docTotalPages} (Tổng {docTotal} hồ sơ — không hiển thị số CCCD gốc hay khóa DEK)
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                disabled={docPage <= 1}
                onClick={() => setDocPage((p) => Math.max(1, p - 1))}
                style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: docPage <= 1 ? 'not-allowed' : 'pointer' }}
              >
                Trước
              </button>
              <button
                type="button"
                disabled={docPage >= docTotalPages}
                onClick={() => setDocPage((p) => Math.min(docTotalPages, p + 1))}
                style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: docPage >= docTotalPages ? 'not-allowed' : 'pointer' }}
              >
                Sau
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Audit Logs Table */}
      {subTab === 'audit-logs' && (
        <div
          style={{
            background: '#FFFFFF',
            borderRadius: 14,
            border: '1px solid #E2E8F0',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '12px 16px',
              borderBottom: '1px solid #E2E8F0',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 10,
              alignItems: 'center',
              background: '#F8FAFC',
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 700, color: '#475569' }}>
              <Filter size={14} /> Bộ lọc:
            </span>

            <select
              value={logPurpose}
              onChange={(e) => {
                setLogPurpose(e.target.value);
                setLogPage(1);
              }}
              style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 12.5, background: '#FFFFFF' }}
            >
              <option value="ALL">Tất cả luồng</option>
              <option value="BOOKING_HANDOVER">Thuê cổ phục</option>
              <option value="PROVIDER_KYC">KYC Đối tác</option>
            </select>

            <select
              value={logAction}
              onChange={(e) => {
                setLogAction(e.target.value);
                setLogPage(1);
              }}
              style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 12.5, background: '#FFFFFF' }}
            >
              {ACTION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={logRole}
              onChange={(e) => {
                setLogRole(e.target.value);
                setLogPage(1);
              }}
              style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 12.5, background: '#FFFFFF' }}
            >
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
              <thead>
                <tr style={{ background: '#F8FAFC', textAlign: 'left', color: '#475569' }}>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Thời gian</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Hành động</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Tác nhân &amp; IP</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Ngữ cảnh</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Lý do / Chặn</th>
                  <th style={{ padding: '10px 14px', borderBottom: '1px solid #E2E8F0' }}>Hash SHA-256</th>
                </tr>
              </thead>
              <tbody>
                {loadingLogs ? (
                  <tr>
                    <td colSpan={6} style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>
                      Đang tải nhật ký kiểm toán...
                    </td>
                  </tr>
                ) : logRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>
                      Không có sự kiện kiểm toán nào khớp bộ lọc.
                    </td>
                  </tr>
                ) : (
                  logRows.map((entry) => (
                    <tr key={entry.id} style={{ borderBottom: '1px solid #F1F5F9' }}>
                      <td style={{ padding: '10px 14px', whiteSpace: 'nowrap', color: '#475569' }}>
                        {new Date(entry.createdAt).toLocaleString('vi-VN')}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '2px 8px',
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 700,
                            ...getActionBadgeStyle(entry.action),
                          }}
                        >
                          {IDENTITY_AUDIT_ACTION_LABELS[entry.action] || entry.action}
                        </span>
                        {entry.side && (
                          <span style={{ marginLeft: 6, fontSize: 11, color: '#64748B' }}>
                            ({entry.side === 'front' ? 'Mặt trước' : 'Mặt sau'})
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ fontWeight: 700 }}>{entry.actorRole}</div>
                        <div style={{ fontSize: 11.5, color: '#475569' }}>
                          {entry.actorLabel || entry.actorUserId || 'SYSTEM'}
                        </div>
                        {entry.ipAddress && (
                          <div style={{ fontSize: 11, color: '#94A3B8' }}>
                            IP: {entry.ipAddress}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        <div style={{ fontWeight: 600 }}>
                          {PURPOSE_LABELS[entry.purpose] || entry.purpose}
                        </div>
                        <div style={{ fontSize: 11, color: '#64748B', fontFamily: 'monospace' }}>
                          {entry.contextId}
                        </div>
                        {entry.watermarkApplied && (
                          <span style={{ fontSize: 10.5, color: '#047857', fontWeight: 600 }}>
                            ✓ Watermark động
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '10px 14px' }}>
                        {entry.denialReason ? (
                          <span style={{ color: '#B91C1C', fontWeight: 700, fontSize: 12 }}>
                            {entry.denialReason}
                          </span>
                        ) : entry.reason ? (
                          <span style={{ color: '#334155', fontSize: 12 }}>{entry.reason}</span>
                        ) : (
                          <span style={{ color: '#94A3B8' }}>—</span>
                        )}
                      </td>
                      <td
                        style={{ padding: '10px 14px', fontFamily: 'monospace', fontSize: 11.5, color: '#475569' }}
                        title={`prevHash: ${entry.prevHash}\nentryHash: ${entry.entryHash}`}
                      >
                        #{entry.entryHash.slice(0, 12)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div
            style={{
              padding: '10px 16px',
              borderTop: '1px solid #E2E8F0',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 12,
              color: '#64748B',
            }}
          >
            <span>
              Trang {logPage} / {logTotalPages} (Tổng {logTotal} sự kiện — append-only, không lưu dữ liệu nhạy cảm thô)
            </span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                disabled={logPage <= 1}
                onClick={() => setLogPage((p) => Math.max(1, p - 1))}
                style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: logPage <= 1 ? 'not-allowed' : 'pointer' }}
              >
                Trước
              </button>
              <button
                type="button"
                disabled={logPage >= logTotalPages}
                onClick={() => setLogPage((p) => Math.min(logTotalPages, p + 1))}
                style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid #CBD5E1', background: '#FFFFFF', cursor: logPage >= logTotalPages ? 'not-allowed' : 'pointer' }}
              >
                Sau
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Break-glass Secure Viewer Modal */}
      {inspectTarget && (
        <IdentityCardSecureViewer
          asModal
          isOpen
          purpose={inspectTarget.purpose}
          contextId={inspectTarget.contextId}
          viewerRole="ADMIN"
          adminReason={
            inspectTarget.purpose === 'PROVIDER_KYC' ? 'KYC_REVIEW' : 'AUDIT_CHECK'
          }
          onClose={() => {
            setInspectTarget(null);
            void loadAuditLogs();
          }}
        />
      )}
    </div>
  );
};
