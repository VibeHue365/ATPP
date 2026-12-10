import {
  useCallback,
  useEffect,
  useState,
  type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CheckCircle,
  Clock,
  Edit3,
  Eye,
  FileText,
  Layers,
  Plus,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { NavigateFunction } from 'react-router-dom';
import type { useProviderSessionState } from '../hooks/useProviderSessionState';
import type { ProviderDashboardView } from '../hooks/useProviderNavigationState';
import { providerVerificationService } from '../../provider-verifications/services/providerVerificationService';
import type {
  CapabilityUpgradeStatusResponse,
  ProviderCapability,
  ProviderVerificationDetail,
} from '../../provider-verifications/types';
import {
  CapabilityUpgradeModal,
  type UpgradeProviderSnapshot,
} from './CapabilityUpgradeModal';
import './rolesPanel.css';

type RolesPanelProps = Pick<ReturnType<typeof useProviderSessionState>, 'isLoadingProvider'> & {
  hasAodaiCapability: boolean | undefined;
  hasPhotographyCapability: boolean | undefined;
  navigate: NavigateFunction;
  provider?: UpgradeProviderSnapshot | null;
  userFullName?: string;
  onRefreshProvider?: () => Promise<void> | void;
  onNavigateView?: (view: ProviderDashboardView) => void;
  toast?: {
    success: (msg: string) => void;
    error: (msg: string) => void;
    info?: (msg: string) => void;
  };
};

function formatShortDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  return new Date(dateStr).toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function consumeUpgradeQueryParam(): ProviderCapability | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const upgradeParam = params.get('upgrade') as ProviderCapability | null;
    if (!upgradeParam || !['AODAI_RENTAL', 'PHOTOGRAPHY'].includes(upgradeParam)) {
      return null;
    }
    params.delete('upgrade');
    const nextSearch = params.toString();
    window.history.replaceState(
      {},
      '',
      `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`,
    );
    return upgradeParam;
  } catch {
    return null;
  }
}

export function RolesPanel({
  isLoadingProvider,
  hasAodaiCapability,
  hasPhotographyCapability,
  provider,
  userFullName,
  onRefreshProvider,
  onNavigateView,
  toast,
}: RolesPanelProps) {
  const [upgradeStatus, setUpgradeStatus] = useState<CapabilityUpgradeStatusResponse | null>(null);
  const [isLoadingUpgrade, setIsLoadingUpgrade] = useState(false);
  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    capability: ProviderCapability;
    mode: 'edit' | 'view';
    verification: ProviderVerificationDetail | null;
  }>({
    isOpen: false,
    capability: 'PHOTOGRAPHY',
    mode: 'edit',
    verification: null,
  });

  const isSuspended = Boolean(provider?.status && provider.status !== 'ACTIVE');

  const fetchUpgradeStatus = useCallback(async (): Promise<CapabilityUpgradeStatusResponse | null> => {
    try {
      const res = await providerVerificationService.getCapabilityUpgradeStatus();
      if (res && typeof res === 'object' && !Array.isArray(res)) {
        return res;
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;

    const init = async () => {
      const data = await fetchUpgradeStatus();
      if (!active) return;
      setUpgradeStatus(data);

      // Handle deep-link from /provider/register?upgrade=...
      if (isLoadingProvider || isSuspended) return;
      const upgradeParam = consumeUpgradeQueryParam();
      if (!upgradeParam) return;

      const alreadyOwned =
        (upgradeParam === 'AODAI_RENTAL' && hasAodaiCapability) ||
        (upgradeParam === 'PHOTOGRAPHY' && hasPhotographyCapability);

      if (alreadyOwned) {
        toast?.info?.('Bạn đã đang hoạt động ở vai trò dịch vụ này rồi.');
        return;
      }

      const activeUpgrade = data?.currentUpgrade ?? null;
      const matchesActive = activeUpgrade?.requestedCapabilities?.includes(upgradeParam);
      const isReadOnly =
        matchesActive &&
        activeUpgrade &&
        ['SUBMITTED', 'UNDER_REVIEW'].includes(activeUpgrade.status);

      setModalState({
        isOpen: true,
        capability: upgradeParam,
        mode: isReadOnly ? 'view' : 'edit',
        verification: matchesActive ? activeUpgrade : null,
      });
    };

    void init();
    return () => {
      active = false;
    };
  }, [
    fetchUpgradeStatus,
    isLoadingProvider,
    isSuspended,
    hasAodaiCapability,
    hasPhotographyCapability,
    toast,
  ]);

  const handleRefreshAll = async () => {
    setIsLoadingUpgrade(true);
    try {
      const [data] = await Promise.all([fetchUpgradeStatus(), onRefreshProvider?.()]);
      setUpgradeStatus(data);
    } finally {
      setIsLoadingUpgrade(false);
    }
  };

  const openUpgradeModal = (
    capability: ProviderCapability,
    mode: 'edit' | 'view',
    verification: ProviderVerificationDetail | null,
  ) => {
    setModalState({ isOpen: true, capability, mode, verification });
  };

  const currentUpgrade = upgradeStatus?.currentUpgrade ?? null;
  const latestRejected = upgradeStatus?.latestRejectedUpgrade ?? null;
  const hasBothRoles = Boolean(hasAodaiCapability && hasPhotographyCapability);

  const capabilities: Array<{
    key: ProviderCapability;
    label: string;
    description: string;
    icon: ReactNode;
    active: boolean;
    gradient: string;
    borderColor: string;
    iconBg: string;
    iconColor: string;
    shortcutLabel: string;
    shortcutView: ProviderDashboardView;
  }> = [
    {
      key: 'AODAI_RENTAL',
      label: 'Cho thuê Áo dài',
      description:
        'Quản lý cửa hàng áo dài, bộ sưu tập sản phẩm, tồn kho, lịch giao nhận và đơn hàng cho thuê.',
      icon: <Layers size={24} />,
      active: Boolean(hasAodaiCapability),
      gradient: 'linear-gradient(135deg, #FDF2F8 0%, #FCE7F3 100%)',
      borderColor: '#F9A8D4',
      iconBg: '#FBD5E8',
      iconColor: '#BE185D',
      shortcutLabel: 'Quản lý Bộ sưu tập',
      shortcutView: 'collections',
    },
    {
      key: 'PHOTOGRAPHY',
      label: 'Thợ chụp ảnh',
      description:
        'Quản lý portfolio tác phẩm, tạo các gói chụp ảnh chuyên nghiệp, lịch ca chụp và đội ngũ thợ ảnh.',
      icon: <Camera size={24} />,
      active: Boolean(hasPhotographyCapability),
      gradient: 'linear-gradient(135deg, #EFF6FF 0%, #DBEAFE 100%)',
      borderColor: '#93C5FD',
      iconBg: '#BFDBFE',
      iconColor: '#1D4ED8',
      shortcutLabel: 'Quản lý Gói chụp ảnh',
      shortcutView: 'photography-packages',
    },
  ];

  return (
    <main className="rp-main">
      <div className="rp-header">
        <div>
          <h2 className="rp-title">Quản lý vai trò dịch vụ</h2>
          <p className="rp-subtitle">
            Xem và quản lý các dịch vụ bạn đang cung cấp trên TàGo. Bạn có thể đăng ký mở rộng thêm
            vai trò mới ngay tại đây — thông tin doanh nghiệp và CCCD đã xác minh được kế thừa tự
            động.
          </p>
        </div>

        <button
          type="button"
          className="rp-refresh-btn"
          disabled={isLoadingUpgrade || isLoadingProvider}
          onClick={() => void handleRefreshAll()}
        >
          <RefreshCw size={15} className={isLoadingUpgrade ? 'animate-spin' : ''} />
          <span>Làm mới trạng thái</span>
        </button>
      </div>

      {isLoadingProvider ? (
        <div
          style={{
            padding: '60px',
            textAlign: 'center',
            color: 'var(--color-text-secondary)',
            fontWeight: 600,
          }}
        >
          Đang tải dữ liệu...
        </div>
      ) : (
        <div className="rp-stack">
          {isSuspended && (
            <div className="rp-banner warning">
              <div className="rp-banner-left">
                <AlertTriangle size={20} style={{ flexShrink: 0 }} />
                <span>
                  Tài khoản đối tác hiện đang ở trạng thái <strong>tạm ngưng</strong>. Vui lòng liên
                  hệ Ban quản trị để khôi phục trước khi đăng ký mở rộng vai trò.
                </span>
              </div>
            </div>
          )}

          {hasBothRoles && (
            <div className="rp-banner success">
              <div className="rp-banner-left">
                <ShieldCheck size={20} style={{ flexShrink: 0 }} />
                <span>
                  Bạn đã kích hoạt đầy đủ cả 2 vai trò <strong>Cho thuê Áo dài</strong> và{' '}
                  <strong>Thợ chụp ảnh</strong> — bạn có thể tạo gói Combo ưu đãi ngay bây giờ!
                </span>
              </div>
              {onNavigateView && (
                <button
                  type="button"
                  className="rp-banner-btn"
                  onClick={() => onNavigateView('vouchers')}
                >
                  <span>Đi đến Combo của tôi</span>
                  <ArrowRight size={15} />
                </button>
              )}
            </div>
          )}

          {/* Current Capabilities */}
          <div className="rp-card-section">
            <h3 className="rp-section-title">
              <ShieldCheck size={20} style={{ color: 'var(--color-primary)' }} />
              Vai trò hiện tại
            </h3>

            <div className="rp-cap-grid">
              {capabilities.map((cap) => {
                const capActiveUpgrade =
                  !cap.active && currentUpgrade?.requestedCapabilities?.includes(cap.key)
                    ? currentUpgrade
                    : null;
                const capRejected =
                  !cap.active &&
                  !capActiveUpgrade &&
                  latestRejected?.requestedCapabilities?.includes(cap.key)
                    ? latestRejected
                    : null;

                const upgradeStage = capActiveUpgrade?.status ?? null;
                const cardClass = cap.active
                  ? ''
                  : upgradeStage === 'SUBMITTED' || upgradeStage === 'UNDER_REVIEW'
                    ? 'pending'
                    : upgradeStage === 'NEEDS_CHANGES'
                      ? 'needs-changes'
                      : upgradeStage === 'DRAFT'
                        ? 'draft'
                        : 'inactive';

                return (
                  <div
                    key={cap.key}
                    className={`rp-cap-card ${cardClass}`}
                    style={
                      cap.active
                        ? {
                            background: cap.gradient,
                            border: `2px solid ${cap.borderColor}`,
                          }
                        : undefined
                    }
                  >
                    <div>
                      <div className="rp-cap-header-row">
                        <div
                          className="rp-cap-icon"
                          style={{
                            background: cap.active ? cap.iconBg : '#ECE7E2',
                            color: cap.active ? cap.iconColor : '#7A6B6E',
                          }}
                        >
                          {cap.icon}
                        </div>

                        {cap.active ? (
                          <span className="rp-status-badge active">
                            <CheckCircle size={12} /> Đang hoạt động
                          </span>
                        ) : upgradeStage === 'SUBMITTED' ? (
                          <span className="rp-status-badge pending">
                            <Clock size={12} /> Đang chờ duyệt
                          </span>
                        ) : upgradeStage === 'UNDER_REVIEW' ? (
                          <span className="rp-status-badge under-review">
                            <Clock size={12} /> Đang thẩm định
                          </span>
                        ) : upgradeStage === 'NEEDS_CHANGES' ? (
                          <span className="rp-status-badge needs-changes">
                            <AlertTriangle size={12} /> Cần bổ sung
                          </span>
                        ) : upgradeStage === 'DRAFT' ? (
                          <span className="rp-status-badge draft">
                            <FileText size={12} /> Bản nháp
                          </span>
                        ) : (
                          <span className="rp-status-badge inactive">Chưa kích hoạt</span>
                        )}
                      </div>

                      <h4 className="rp-cap-name">{cap.label}</h4>
                      <p className="rp-cap-desc">{cap.description}</p>
                    </div>

                    {/* Contextual status feedback */}
                    {capActiveUpgrade &&
                      (upgradeStage === 'SUBMITTED' || upgradeStage === 'UNDER_REVIEW') && (
                        <div className="rp-feedback-box info">
                          <strong>
                            {upgradeStage === 'UNDER_REVIEW'
                              ? 'Admin đang thẩm định hồ sơ mở rộng của bạn.'
                              : 'Hồ sơ mở rộng đã được gửi thành công.'}
                          </strong>
                          <div>
                            Ngày gửi:{' '}
                            {formatShortDate(
                              capActiveUpgrade.submittedAt || capActiveUpgrade.createdAt,
                            )}{' '}
                            • Không cần nộp lại CCCD.
                          </div>
                        </div>
                      )}

                    {capActiveUpgrade && upgradeStage === 'NEEDS_CHANGES' && (
                      <div className="rp-feedback-box warning">
                        <strong>Admin yêu cầu bổ sung:</strong>{' '}
                        {capActiveUpgrade.review?.reason ||
                          'Vui lòng cập nhật thêm thông tin hoặc tải lại minh chứng rõ nét hơn.'}
                      </div>
                    )}

                    {capActiveUpgrade && upgradeStage === 'DRAFT' && (
                      <div
                        className="rp-feedback-box info"
                        style={{ borderColor: '#D8CEC4', color: '#4A3E40' }}
                      >
                        Bạn có bản nháp yêu cầu mở rộng chưa gửi duyệt. Hãy hoàn thiện và gửi để
                        Admin kích hoạt vai trò mới.
                      </div>
                    )}

                    {capRejected && (
                      <div className="rp-feedback-box error">
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                            fontWeight: 700,
                          }}
                        >
                          <XCircle size={14} /> Yêu cầu trước đó chưa được phê duyệt
                        </div>
                        {capRejected.review?.reason && (
                          <div style={{ marginTop: 4 }}>Lý do: {capRejected.review.reason}</div>
                        )}
                      </div>
                    )}

                    {/* Card actions */}
                    <div className="rp-card-actions">
                      {cap.active ? (
                        onNavigateView ? (
                          <button
                            type="button"
                            className="rp-btn-secondary"
                            onClick={() => onNavigateView(cap.shortcutView)}
                          >
                            <span>{cap.shortcutLabel}</span>
                            <ArrowRight size={14} />
                          </button>
                        ) : null
                      ) : upgradeStage === 'SUBMITTED' || upgradeStage === 'UNDER_REVIEW' ? (
                        <button
                          type="button"
                          className="rp-btn-secondary"
                          onClick={() => openUpgradeModal(cap.key, 'view', capActiveUpgrade)}
                        >
                          <Eye size={15} /> Xem chi tiết yêu cầu
                        </button>
                      ) : upgradeStage === 'NEEDS_CHANGES' ? (
                        <button
                          type="button"
                          className="rp-btn-primary"
                          disabled={isSuspended}
                          onClick={() => openUpgradeModal(cap.key, 'edit', capActiveUpgrade)}
                        >
                          <Edit3 size={15} /> Bổ sung & gửi lại
                        </button>
                      ) : upgradeStage === 'DRAFT' ? (
                        <button
                          type="button"
                          className="rp-btn-primary"
                          disabled={isSuspended}
                          onClick={() => openUpgradeModal(cap.key, 'edit', capActiveUpgrade)}
                        >
                          <Edit3 size={15} /> Tiếp tục hoàn thiện hồ sơ
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="rp-btn-primary"
                          disabled={isSuspended}
                          onClick={() => openUpgradeModal(cap.key, 'edit', null)}
                        >
                          <Plus size={16} />{' '}
                          {capRejected ? 'Đăng ký lại vai trò này' : 'Đăng ký mở rộng vai trò này'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Benefits info */}
          <div
            style={{
              background: 'linear-gradient(135deg, #FFFBEB 0%, #FEF3C7 100%)',
              borderRadius: '16px',
              border: '1px solid #FDE68A',
              padding: '24px',
            }}
          >
            <h4
              style={{
                fontSize: '15px',
                fontWeight: 700,
                marginBottom: '12px',
                color: '#92400E',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <ShieldCheck size={18} style={{ color: '#D97706' }} />
              Lợi ích khi kết hợp nhiều vai trò
            </h4>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
                gap: '12px',
              }}
            >
              {[
                { icon: '📦', text: 'Tạo combo ưu đãi "Áo dài + Chụp ảnh" thu hút khách hàng' },
                { icon: '💰', text: 'Tăng doanh thu từ đa nguồn dịch vụ trên cùng một nền tảng' },
                { icon: '⭐', text: 'Nâng cao uy tín thương hiệu với portfolio đa dạng' },
                { icon: '🎯', text: 'Được đề xuất ưu tiên trong kết quả tìm kiếm' },
              ].map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    fontSize: '13px',
                    color: '#78350F',
                    lineHeight: '1.5',
                  }}
                >
                  <span style={{ fontSize: '16px', flexShrink: 0 }}>{item.icon}</span>
                  <span>{item.text}</span>
                </div>
              ))}
            </div>
          </div>

          {/* How it works */}
          <div className="rp-card-section">
            <h3
              style={{
                fontFamily: 'var(--font-header)',
                fontSize: '16px',
                fontWeight: 700,
                margin: '0 0 16px',
                color: 'var(--color-text-primary)',
              }}
            >
              Quy trình mở rộng vai trò tinh gọn
            </h3>
            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
              {[
                {
                  step: '1',
                  title: 'Kế thừa KYC sẵn có',
                  desc: 'Hệ thống tự động giữ nguyên thông tin thương hiệu và CCCD đã xác minh',
                },
                {
                  step: '2',
                  title: 'Bổ sung dịch vụ mới',
                  desc: 'Chỉ điền thông tin nghiệp vụ và tải 1 tài liệu minh chứng của vai trò mới',
                },
                {
                  step: '3',
                  title: 'Admin duyệt nhanh',
                  desc: 'Ban quản trị chỉ thẩm định năng lực bổ sung trong 24h - 48h',
                },
                {
                  step: '4',
                  title: 'Tự động kích hoạt',
                  desc: 'Mở khóa ngay menu dịch vụ mới và tính năng Combo mà không cần đăng nhập lại',
                },
              ].map((s, idx) => (
                <div
                  key={idx}
                  style={{
                    flex: '1 1 200px',
                    display: 'flex',
                    gap: '12px',
                    alignItems: 'flex-start',
                    padding: '16px',
                    borderRadius: '12px',
                    background: '#F6F1EA',
                  }}
                >
                  <div
                    style={{
                      width: '28px',
                      height: '28px',
                      borderRadius: '50%',
                      background: 'var(--color-primary)',
                      color: 'white',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '13px',
                      fontWeight: 800,
                      flexShrink: 0,
                    }}
                  >
                    {s.step}
                  </div>
                  <div>
                    <div
                      style={{
                        fontSize: '13px',
                        fontWeight: 700,
                        color: 'var(--color-text-primary)',
                        marginBottom: '2px',
                      }}
                    >
                      {s.title}
                    </div>
                    <div
                      style={{
                        fontSize: '12px',
                        color: 'var(--color-text-secondary)',
                        lineHeight: '1.4',
                      }}
                    >
                      {s.desc}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {modalState.isOpen && (
        <CapabilityUpgradeModal
          key={`${modalState.capability}-${modalState.mode}-${modalState.verification?.verificationId ?? 'new'}`}
          targetCapability={modalState.capability}
          mode={modalState.mode}
          provider={provider}
          userFullName={userFullName}
          initialVerification={modalState.verification}
          onClose={() => setModalState((prev) => ({ ...prev, isOpen: false }))}
          onCompleted={handleRefreshAll}
          toast={toast}
        />
      )}
    </main>
  );
}
