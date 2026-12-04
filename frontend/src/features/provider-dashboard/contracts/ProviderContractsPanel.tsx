import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import Swal from 'sweetalert2';
import { CONTRACTS_V2_ENABLED } from '../../../config/features';
import { contractService, type CustomerContractItem } from '../../../services/contractService';
import { ContractCodeDisplay } from '../../../components/contracts/ContractCodeDisplay';
import { ContractDetailViewerModal } from '../../../components/contracts/ContractDetailViewerModal';
import { groupContractsByCheckoutSession } from '../../../components/contracts/mergedContractUtils';
import { getBookingStatusLabel } from '../../../utils/bookingStatus';

export const ProviderContractsPanel: React.FC = () => {
  const [contracts, setContracts] = useState<CustomerContractItem[]>([]);
  const [loading, setLoading] = useState<boolean>(CONTRACTS_V2_ENABLED);
  const [error, setError] = useState<string | null>(null);
  const [activeSubTab, setActiveSubTab] = useState<'active' | 'history'>('active');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedContractId, setSelectedContractId] = useState<string | null>(null);
  const [selectedContractIds, setSelectedContractIds] = useState<string[] | undefined>(undefined);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const fetchContracts = async () => {
    if (!CONTRACTS_V2_ENABLED) return;
    try {
      setLoading(true);
      setError(null);
      const data = await contractService.getProviderContracts();
      setContracts(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      const apiErr = err as { message?: string };
      setError(apiErr.message || 'Không thể tải danh sách hợp đồng điện tử.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchContracts();
  }, []);

  const handleDownloadPdf = async (contractIds: string[]) => {
    const primaryId = contractIds[0];
    try {
      setDownloadingId(primaryId);
      const filenames: string[] = [];
      for (const id of contractIds) {
        const res = await contractService.triggerPdfDownload(id);
        filenames.push(res.filename);
      }
      await Swal.fire({
        icon: 'success',
        title: 'Tải hợp đồng thành công',
        text: `Đã tải về an toàn ${filenames.join(', ')} (Mã SHA-256 xác thực).`,
        timer: 3000,
        showConfirmButton: false,
      });
    } catch (err: unknown) {
      const apiErr = err as { message?: string };
      await Swal.fire({
        icon: 'error',
        title: 'Tải PDF thất bại',
        text: apiErr.message || 'Không thể tải bản PDF của hợp đồng lúc này.',
        confirmButtonColor: '#76141c',
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const { activeGroups, historyGroups } = useMemo(() => {
    const active = contracts.filter((c) => {
      const isCancelled = c.bookingStatus === 'CANCELLED';
      const isCompleted = c.bookingStatus === 'RETURNED' || c.bookingStatus === 'COMPLETED';
      return !isCancelled && !isCompleted;
    });
    const history = contracts.filter((c) => {
      const isCancelled = c.bookingStatus === 'CANCELLED';
      const isCompleted = c.bookingStatus === 'RETURNED' || c.bookingStatus === 'COMPLETED';
      if (isCancelled) return Boolean(c.isSigned);
      return isCompleted;
    });
    return {
      activeGroups: groupContractsByCheckoutSession(active),
      historyGroups: groupContractsByCheckoutSession(history),
    };
  }, [contracts]);

  const displayedGroups = useMemo(() => {
    const source = activeSubTab === 'active' ? activeGroups : historyGroups;
    const q = searchTerm.trim().toLowerCase();
    if (!q) return source;
    return source.filter((g) => {
      const matchBooking = g.items.some((it) =>
        (it.bookingCode || it.bookingId).toLowerCase().includes(q),
      );
      const matchCode = g.items.some((it) =>
        (it.contractCode || it.contractId).toLowerCase().includes(q),
      );
      const matchCustomer = g.items.some((it) =>
        (it.customerName || '').toLowerCase().includes(q),
      );
      return matchBooking || matchCode || matchCustomer;
    });
  }, [activeSubTab, activeGroups, historyGroups, searchTerm]);

  if (!CONTRACTS_V2_ENABLED) {
    return (
      <div className="p-8 text-center text-stone-500 bg-stone-50 rounded-xl border border-stone-200">
        Tính năng Hợp đồng Điện tử hiện đang tạm tắt.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', padding: '4px 0' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ fontSize: '20px', fontWeight: 800, color: '#1e293b', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FileText size={22} color="#76141c" />
            Hợp đồng Điện tử của Cửa hàng
          </h2>
          <p style={{ margin: 0, fontSize: '13.5px', color: '#64748b' }}>
            Tra cứu, đối soát và tải bản PDF các hợp đồng điện tử đã ký với khách hàng theo từng đơn đặt lịch.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchContracts()}
          disabled={loading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '8px 14px',
            borderRadius: '8px',
            border: '1px solid #e2e8f0',
            backgroundColor: '#ffffff',
            color: '#475569',
            fontSize: '13px',
            fontWeight: 600,
            cursor: loading ? 'not-allowed' : 'pointer',
          }}
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Làm mới
        </button>
      </div>

      {/* Sub-tabs + Search */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', borderBottom: '1px solid #e2e8f0', paddingBottom: '10px' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={() => setActiveSubTab('active')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 16px',
              borderRadius: '8px',
              border: activeSubTab === 'active' ? '1px solid #76141c' : '1px solid #e2e8f0',
              backgroundColor: activeSubTab === 'active' ? '#fdf2f2' : '#ffffff',
              color: activeSubTab === 'active' ? '#76141c' : '#64748b',
              fontWeight: 700,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            <Layers size={15} />
            Hợp đồng hiện hành ({activeGroups.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('history')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 16px',
              borderRadius: '8px',
              border: activeSubTab === 'history' ? '1px solid #76141c' : '1px solid #e2e8f0',
              backgroundColor: activeSubTab === 'history' ? '#fdf2f2' : '#ffffff',
              color: activeSubTab === 'history' ? '#76141c' : '#64748b',
              fontWeight: 700,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            <Archive size={15} />
            Lịch sử / Đơn đã hủy ({historyGroups.length})
          </button>
        </div>

        <div style={{ position: 'relative', minWidth: '260px' }}>
          <Search size={15} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94a3b8' }} />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Tìm mã đơn, mã hợp đồng, tên khách..."
            style={{
              width: '100%',
              padding: '8px 12px 8px 32px',
              borderRadius: '8px',
              border: '1px solid #e2e8f0',
              fontSize: '13px',
              outline: 'none',
            }}
          />
        </div>
      </div>

      {/* Loading / Error / Empty / List */}
      {loading && (
        <div style={{ textAlign: 'center', padding: '3rem 1rem', color: '#64748b' }}>
          <RefreshCw size={24} className="animate-spin" style={{ margin: '0 auto 8px', color: '#76141c' }} />
          <p style={{ margin: 0, fontSize: '13.5px', fontWeight: 600 }}>Đang tải hợp đồng điện tử...</p>
        </div>
      )}

      {error && !loading && (
        <div style={{ padding: '14px 16px', backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', color: '#991b1b', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
            <AlertCircle size={16} /> {error}
          </span>
          <button type="button" onClick={() => void fetchContracts()} style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #f87171', background: '#fff', color: '#991b1b', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}>
            Thử lại
          </button>
        </div>
      )}

      {!loading && !error && displayedGroups.length === 0 && (
        <div style={{ padding: '3rem 1.5rem', textAlign: 'center', backgroundColor: '#ffffff', borderRadius: '12px', border: '1px dashed #cbd5e1', color: '#64748b', fontSize: '13.5px' }}>
          Chưa có hợp đồng điện tử nào trong mục này.
        </div>
      )}

      {!loading && !error && displayedGroups.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {displayedGroups.map((group) => {
            const c = group.primary;
            const isBookingCancelled = group.items.every((it) => it.bookingStatus === 'CANCELLED');
            const isQuick = group.items.every((it) => it.presentationMode === 'QUICK');
            const isAccepted = group.items.every(
              (it) =>
                Boolean(it.isSigned) ||
                ['ACCEPTED', 'EFFECTIVE', 'TERMINATED', 'SUPERSEDED'].includes(it.state || '') ||
                it.legacyStatus === 'ACCEPTED' ||
                it.legacyStatus === 'SIGNED',
            );

            return (
              <div
                key={group.key}
                style={{
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '12px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.03)',
                  overflow: 'hidden',
                }}
              >
                <div style={{ padding: '12px 16px', backgroundColor: '#f8fafc', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '14px', fontWeight: 750, color: '#1e293b' }}>
                      Đơn hàng {group.isGrouped ? group.bookingCodesLabel : `#${c.bookingCode || c.bookingId.slice(-6).toUpperCase()}`}
                    </span>
                    {group.isGrouped && (
                      <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#fef2f2', color: '#8e1b2e', border: '1px solid #fecdd3' }}>
                        Hợp đồng tổng hợp ({group.items.length} dịch vụ)
                      </span>
                    )}
                    {c.bookingCreatedAt && (
                      <span style={{ fontSize: '12px', color: '#64748b' }}>
                        Ngày tạo: {new Date(c.bookingCreatedAt).toLocaleDateString('vi-VN')}
                      </span>
                    )}
                  </div>

                  <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '6px', backgroundColor: isBookingCancelled ? '#fef2f2' : '#ecfdf5', color: isBookingCancelled ? '#991b1b' : '#065f46', border: `1px solid ${isBookingCancelled ? '#fecaca' : '#a7f3d0'}` }}>
                    {getBookingStatusLabel(c.bookingStatus, { uppercase: true })}
                  </span>
                </div>

                <div style={{ padding: '16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '14px' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px', flex: 1, minWidth: '280px' }}>
                    <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: isAccepted ? '#ecfdf5' : '#fffbeb', color: isAccepted ? '#059669' : '#d97706', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      {isQuick ? <Sparkles size={20} /> : <FileText size={20} />}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '15px', fontWeight: 800, color: '#1e293b' }}>
                          {isQuick ? 'Thỏa thuận thuê nhanh' : 'Hợp đồng điện tử'}
                        </span>
                        <span style={{ fontSize: '10.5px', padding: '2px 7px', borderRadius: '4px', backgroundColor: isQuick ? '#ffedd5' : '#f1f5f9', color: isQuick ? '#c2410c' : '#475569', fontWeight: 700 }}>
                          {isQuick ? 'QUICK' : 'A4 CHI TIẾT'}
                        </span>
                      </div>

                      <ContractCodeDisplay code={c.contractCode || c.contractId} />

                      <div style={{ fontSize: '12.5px', color: '#64748b', display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                        <span>Phiên bản <strong>{c.version || 1}</strong></span>
                        <span>·</span>
                        <span>Khách hàng: <strong style={{ color: '#334155' }}>{c.customerName || 'Khách hàng TàGo'}</strong></span>
                      </div>

                      <div>
                        {isAccepted ? (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', fontWeight: 700, color: '#059669', backgroundColor: '#ecfdf5', padding: '2px 8px', borderRadius: '6px', border: '1px solid #a7f3d0' }}>
                            <CheckCircle2 size={13} /> Khách hàng đã ký chấp thuận
                          </span>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', fontWeight: 700, color: '#d97706', backgroundColor: '#fffbeb', padding: '2px 8px', borderRadius: '6px', border: '1px solid #fde68a' }}>
                            <Clock size={13} /> Chờ khách hàng chấp thuận
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedContractIds(group.contractIds);
                        setSelectedContractId(c.contractId);
                      }}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '7px 13px', borderRadius: '7px', border: '1px solid #e2e8f0', backgroundColor: '#ffffff', color: '#334155', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}
                    >
                      <Eye size={14} /> Xem chi tiết
                    </button>

                    {isAccepted && (
                      <button
                        type="button"
                        onClick={() => void handleDownloadPdf(group.contractIds)}
                        disabled={downloadingId === c.contractId}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '7px 13px', borderRadius: '7px', border: '1px solid #76141c', backgroundColor: '#76141c', color: '#ffffff', fontSize: '12.5px', fontWeight: 600, cursor: downloadingId === c.contractId ? 'not-allowed' : 'pointer' }}
                      >
                        {downloadingId === c.contractId ? (
                          <><RefreshCw size={13} className="animate-spin" /> Đang tải...</>
                        ) : (
                          <><Download size={14} /> Tải PDF</>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedContractId && (
        <ContractDetailViewerModal
          contractId={selectedContractId}
          contractIds={selectedContractIds}
          isOpen={Boolean(selectedContractId)}
          onClose={() => {
            setSelectedContractId(null);
            setSelectedContractIds(undefined);
          }}
          viewerRole="provider"
        />
      )}
    </div>
  );
};
