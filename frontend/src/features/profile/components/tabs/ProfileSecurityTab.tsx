import React, { useCallback, useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Globe,
  History,
  Laptop,
  LogOut,
  Mail,
  Phone,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  XCircle,
} from 'lucide-react';
import { authService } from '../../../auth/services/authService';
import type { SecurityOverviewResponse } from '../../../auth/types/auth.types';
import { ChangePasswordForm } from '../../../users/components/ChangePasswordForm';
import { useToast } from '../../../../components/feedback/Toast';
import type { ProfileTab } from '../../types/profile.types';

interface ProfileSecurityTabProps {
  onNavigateTab?: (tab: ProfileTab) => void;
}

function formatDateTime(value?: string | null): string {
  if (!value) return 'Chưa có dữ liệu';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return 'Chưa có dữ liệu';
  return parsed.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatIpAddress(raw?: string | null): string {
  if (!raw || !raw.trim()) return 'Không xác định';
  const cleaned = raw.trim().replace(/^::ffff:/i, '');
  if (cleaned === '::1' || cleaned === '127.0.0.1') {
    return 'Mạng nội bộ (localhost)';
  }
  return cleaned;
}

function parseDeviceInfo(
  userAgent?: string | null,
  deviceName?: string | null,
): { label: string; isMobile: boolean } {
  if (deviceName && deviceName.trim()) {
    const lowerName = deviceName.toLowerCase();
    return {
      label: deviceName.trim(),
      isMobile: /iphone|ipad|android|mobile|ios/.test(lowerName),
    };
  }
  if (!userAgent || !userAgent.trim()) {
    return { label: 'Trình duyệt web không xác định', isMobile: false };
  }

  const ua = userAgent;
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);

  let browser = 'Trình duyệt Web';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Google Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/Dart|okhttp|Expo/i.test(ua)) browser = 'Ứng dụng TàGo';

  let os = '';
  if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/iPhone/i.test(ua)) os = 'iPhone (iOS)';
  else if (/iPad/i.test(ua)) os = 'iPad';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return {
    label: os ? `${browser} trên ${os}` : browser,
    isMobile,
  };
}

function getSecurityHealthMeta(score: number): {
  label: string;
  tone: 'high' | 'medium' | 'low';
  description: string;
} {
  if (score >= 90) {
    return {
      label: 'An toàn cao',
      tone: 'high',
      description: 'Tài khoản của bạn đã hoàn thiện đầy đủ các lớp xác thực và bảo vệ cơ bản.',
    };
  }
  if (score >= 65) {
    return {
      label: 'Khá tốt',
      tone: 'medium',
      description: 'Hoàn thiện thêm số điện thoại hoặc mật khẩu riêng để nâng mức bảo vệ lên 100%.',
    };
  }
  return {
    label: 'Cần tăng cường',
    tone: 'low',
    description: 'Hãy xác thực email và cập nhật đầy đủ thông tin bảo mật để tránh rủi ro tài khoản.',
  };
}

function maskPhone(phone: string): string {
  const digits = phone.trim();
  if (digits.length <= 6) return digits;
  return `${digits.slice(0, 3)}****${digits.slice(-3)}`;
}

export const ProfileSecurityTab: React.FC<ProfileSecurityTabProps> = ({
  onNavigateTab,
}) => {
  const toast = useToast();
  const [overview, setOverview] = useState<SecurityOverviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [isRevokingAll, setIsRevokingAll] = useState<boolean>(false);
  const [isResendingEmail, setIsResendingEmail] = useState<boolean>(false);
  const [showAllHistory, setShowAllHistory] = useState<boolean>(false);

  const fetchOverview = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await authService.getSecurityOverview();
      setOverview(res);
    } catch (err: unknown) {
      const message =
        err instanceof Error
          ? err.message
          : 'Không thể tải thông tin bảo mật tài khoản.';
      setLoadError(message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const loadInitial = async () => {
      try {
        const res = await authService.getSecurityOverview();
        if (active) {
          setOverview(res);
          setLoadError(null);
        }
      } catch (err: unknown) {
        if (active) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Không thể tải thông tin bảo mật tài khoản.',
          );
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    };
    void loadInitial();
    return () => {
      active = false;
    };
  }, []);

  const handleRevokeSession = async (sessionId: string, deviceLabel: string) => {
    setRevokingId(sessionId);
    try {
      const res = await authService.revokeSession(sessionId);
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              activeSessions: prev.activeSessions.filter((s) => s.id !== sessionId),
            }
          : prev,
      );
      toast.success(res.message || `Đã đăng xuất khỏi ${deviceLabel}.`);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error ? err.message : 'Không thể đăng xuất thiết bị này.',
      );
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOtherSessions = async () => {
    const otherCount =
      overview?.activeSessions.filter((s) => !s.isCurrent).length || 0;
    if (otherCount === 0) return;

    const confirm = await Swal.fire({
      title: 'Đăng xuất tất cả thiết bị khác?',
      text: `${otherCount} phiên đăng nhập trên các thiết bị khác sẽ bị ngắt ngay lập tức. Phiên hiện tại của bạn vẫn được giữ nguyên.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#8E1B2E',
      cancelButtonColor: '#6B7280',
      confirmButtonText: 'Đăng xuất tất cả',
      cancelButtonText: 'Hủy bỏ',
    });

    if (!confirm.isConfirmed) return;

    setIsRevokingAll(true);
    try {
      const res = await authService.revokeOtherSessions();
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              activeSessions: prev.activeSessions.filter((s) => s.isCurrent),
            }
          : prev,
      );
      toast.success(res.message || 'Đã đăng xuất khỏi tất cả thiết bị khác.');
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Không thể đăng xuất các thiết bị khác.',
      );
    } finally {
      setIsRevokingAll(false);
    }
  };

  const handleResendVerification = async () => {
    const email = overview?.account.email;
    if (!email) return;
    setIsResendingEmail(true);
    try {
      await authService.resendVerification({ email });
      toast.success(`Đã gửi lại email xác thực tới ${email}.`);
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'Không thể gửi lại email xác thực lúc này.',
      );
    } finally {
      setIsResendingEmail(false);
    }
  };

  const account = overview?.account;
  const securityScore = overview?.securityScore ?? 0;
  const healthMeta = getSecurityHealthMeta(securityScore);
  const activeSessions = overview?.activeSessions ?? [];
  const otherSessionsCount = activeSessions.filter((s) => !s.isCurrent).length;
  const loginHistory = overview?.loginHistory ?? [];
  const visibleHistory = showAllHistory ? loginHistory : loginHistory.slice(0, 5);
  const hasGoogle = Boolean(
    account?.authProviders.some((p) => String(p).toUpperCase() === 'GOOGLE'),
  );
  const hasLocalPassword = account ? account.hasLocalPassword : true;

  return (
    <div className="lume-sec-wrapper">
      {/* 1. Security Health Header Card */}
      <section className="lume-dashboard-card lume-sec-health-card">
        <div className="lume-sec-health-top">
          <div className="lume-sec-health-title-group">
            <div className={`lume-sec-shield-badge is-${healthMeta.tone}`}>
              {healthMeta.tone === 'low' ? (
                <ShieldAlert size={22} />
              ) : (
                <ShieldCheck size={22} />
              )}
            </div>
            <div>
              <div className="lume-sec-health-heading-row">
                <h2 className="lume-dashboard-card-title" style={{ margin: 0 }}>
                  Bảo mật tài khoản
                </h2>
                {overview && (
                  <span className={`lume-sec-status-pill is-${healthMeta.tone}`}>
                    {healthMeta.label} · {securityScore}/100
                  </span>
                )}
              </div>
              <p className="lume-sec-health-desc">
                {overview
                  ? healthMeta.description
                  : 'Quản lý mật khẩu, phương thức xác thực, thiết bị đang đăng nhập và lịch sử truy cập của bạn.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            className="lume-sec-refresh-btn"
            onClick={() => void fetchOverview()}
            disabled={isLoading}
            title="Làm mới trạng thái bảo mật"
          >
            <RefreshCw size={14} className={isLoading ? 'lume-sec-spin' : ''} />
            <span>Làm mới</span>
          </button>
        </div>

        {overview && (
          <div className="lume-sec-health-bottom">
            <div className="lume-sec-score-bar-track" aria-label={`Điểm bảo mật ${securityScore} trên 100`}>
              <div
                className={`lume-sec-score-bar-fill is-${healthMeta.tone}`}
                style={{ width: `${Math.min(100, Math.max(0, securityScore))}%` }}
              />
            </div>
            <div className="lume-sec-meta-chips">
              <span className="lume-sec-meta-chip">
                <Clock size={13} />
                <span>
                  Đổi mật khẩu gần nhất:{' '}
                  <strong>
                    {account?.passwordChangedAt
                      ? formatDateTime(account.passwordChangedAt)
                      : account?.hasLocalPassword
                        ? 'Chưa từng đổi'
                        : 'Chưa thiết lập'}
                  </strong>
                </span>
              </span>
              <span className="lume-sec-meta-chip">
                <History size={13} />
                <span>
                  Đăng nhập gần nhất:{' '}
                  <strong>{formatDateTime(account?.lastLoginAt)}</strong>
                </span>
              </span>
            </div>
          </div>
        )}

        {loadError && (
          <div className="lume-sec-error-banner" role="alert">
            <AlertCircle size={15} />
            <span>{loadError}</span>
            <button
              type="button"
              className="lume-sec-retry-btn"
              onClick={() => void fetchOverview()}
            >
              Thử lại
            </button>
          </div>
        )}
      </section>

      {/* 2. Two-Column Grid: Password Management + Verification & Login Methods */}
      <div className="lume-sec-main-grid">
        {/* Left: Change or Set Password */}
        <section className="lume-dashboard-card lume-sec-panel-card">
          <ChangePasswordForm
            hasLocalPassword={hasLocalPassword}
            onPasswordSet={() => void fetchOverview()}
          />
        </section>

        {/* Right: Login Methods & Account Verification */}
        <section className="lume-dashboard-card lume-sec-panel-card lume-sec-methods-card">
          <div className="lume-sec-section-head">
            <h3 className="lume-sec-card-heading">Xác thực &amp; Phương thức đăng nhập</h3>
            <p className="lume-sec-card-sub">
              Kiểm tra các kênh bảo vệ và liên kết đang hoạt động trên tài khoản TàGo của bạn.
            </p>
          </div>

          {isLoading && !overview ? (
            <div className="lume-sec-skeleton-stack">
              <div className="lume-sec-skeleton-row" />
              <div className="lume-sec-skeleton-row" />
              <div className="lume-sec-skeleton-row" />
            </div>
          ) : (
            <div className="lume-sec-method-list">
              {/* Email verification */}
              <div className="lume-sec-method-item">
                <div className="lume-sec-method-icon">
                  <Mail size={16} />
                </div>
                <div className="lume-sec-method-body">
                  <div className="lume-sec-method-row">
                    <span className="lume-sec-method-title">Email đăng nhập</span>
                    {account?.emailVerified ? (
                      <span className="lume-sec-badge is-ok">
                        <CheckCircle2 size={12} /> Đã xác thực
                      </span>
                    ) : (
                      <span className="lume-sec-badge is-warn">
                        <AlertCircle size={12} /> Chưa xác thực
                      </span>
                    )}
                  </div>
                  <p className="lume-sec-method-val">
                    {account?.email || 'Chưa có email'}
                  </p>
                  {account && !account.emailVerified && (
                    <button
                      type="button"
                      className="lume-sec-inline-btn"
                      disabled={isResendingEmail}
                      onClick={() => void handleResendVerification()}
                    >
                      {isResendingEmail ? 'Đang gửi...' : 'Gửi lại email xác thực'}
                    </button>
                  )}
                </div>
              </div>

              {/* Phone */}
              <div className="lume-sec-method-item">
                <div className="lume-sec-method-icon">
                  <Phone size={16} />
                </div>
                <div className="lume-sec-method-body">
                  <div className="lume-sec-method-row">
                    <span className="lume-sec-method-title">Số điện thoại liên hệ</span>
                    {account?.phone ? (
                      <span className="lume-sec-badge is-ok">
                        <CheckCircle2 size={12} /> Đã cập nhật
                      </span>
                    ) : (
                      <span className="lume-sec-badge is-muted">Chưa cập nhật</span>
                    )}
                  </div>
                  <p className="lume-sec-method-val">
                    {account?.phone
                      ? maskPhone(account.phone)
                      : 'Thêm số điện thoại giúp khôi phục và xác nhận lịch đặt nhanh hơn.'}
                  </p>
                  {!account?.phone && onNavigateTab && (
                    <button
                      type="button"
                      className="lume-sec-inline-btn"
                      onClick={() => onNavigateTab('personal')}
                    >
                      Cập nhật ở Thông tin cá nhân →
                    </button>
                  )}
                </div>
              </div>

              {/* Linked auth providers */}
              <div className="lume-sec-method-item">
                <div className="lume-sec-method-icon">
                  <Globe size={16} />
                </div>
                <div className="lume-sec-method-body">
                  <div className="lume-sec-method-row">
                    <span className="lume-sec-method-title">Phương thức liên kết</span>
                  </div>
                  <div className="lume-sec-provider-pills">
                    <span
                      className={`lume-sec-provider-pill ${hasLocalPassword ? 'is-connected' : ''}`}
                    >
                      {hasLocalPassword ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                      <span>Email &amp; Mật khẩu</span>
                    </span>
                    <span
                      className={`lume-sec-provider-pill ${hasGoogle ? 'is-connected' : ''}`}
                    >
                      {hasGoogle ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                      <span>Google</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Contextual Security Summary Box */}
          <div className="lume-sec-tip-box">
            <ShieldCheck size={16} />
            <div>
              <strong>Khuyến nghị bảo mật</strong>
              <p>
                {otherSessionsCount > 0
                  ? `Tài khoản hiện đang đăng nhập trên ${otherSessionsCount} thiết bị khác. Hãy kiểm tra và đăng xuất nếu phát hiện thiết bị lạ.`
                  : 'Không phát hiện thiết bị lạ nào khác. Tuyệt đối không chia sẻ mật khẩu hoặc mã OTP cho bất kỳ ai.'}
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* 3. Active Devices & Sessions */}
      <section className="lume-dashboard-card lume-sec-panel-card">
        <div className="lume-sec-block-header">
          <div>
            <h3 className="lume-sec-card-heading">
              Thiết bị đang đăng nhập ({activeSessions.length})
            </h3>
            <p className="lume-sec-card-sub">
              Danh sách các trình duyệt và thiết bị hiện đang giữ phiên hoạt động trên tài khoản của bạn.
            </p>
          </div>

          {otherSessionsCount > 0 && (
            <button
              type="button"
              className="lume-sec-danger-outline-btn"
              onClick={() => void handleRevokeOtherSessions()}
              disabled={isRevokingAll}
            >
              <LogOut size={14} />
              <span>
                {isRevokingAll
                  ? 'Đang đăng xuất...'
                  : `Đăng xuất ${otherSessionsCount} thiết bị khác`}
              </span>
            </button>
          )}
        </div>

        {isLoading && !overview ? (
          <div className="lume-sec-skeleton-stack">
            <div className="lume-sec-skeleton-row" />
            <div className="lume-sec-skeleton-row" />
          </div>
        ) : activeSessions.length === 0 ? (
          <p className="lume-sec-empty-text">
            Không có dữ liệu phiên đăng nhập đang hoạt động.
          </p>
        ) : (
          <div className="lume-sec-session-list">
            {activeSessions.map((session) => {
              const device = parseDeviceInfo(session.userAgent, session.deviceName);
              const isRevoking = revokingId === session.id;
              return (
                <div
                  key={session.id}
                  className={`lume-sec-session-item ${session.isCurrent ? 'is-current' : ''}`}
                >
                  <div className="lume-sec-session-left">
                    <div
                      className={`lume-sec-device-icon ${session.isCurrent ? 'is-current' : ''}`}
                    >
                      {device.isMobile ? (
                        <Smartphone size={18} />
                      ) : (
                        <Laptop size={18} />
                      )}
                    </div>
                    <div className="lume-sec-session-meta">
                      <div className="lume-sec-session-title-row">
                        <strong className="lume-sec-session-device">
                          {device.label}
                        </strong>
                        {session.isCurrent && (
                          <span className="lume-sec-current-pill">
                            Phiên hiện tại
                          </span>
                        )}
                      </div>
                      <div className="lume-sec-session-sub">
                        <span>IP: {formatIpAddress(session.ipAddress)}</span>
                        <span>•</span>
                        <span>
                          Hoạt động: {formatDateTime(session.lastActiveAt || session.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {!session.isCurrent && (
                    <button
                      type="button"
                      className="lume-sec-revoke-btn"
                      disabled={isRevoking}
                      onClick={() => void handleRevokeSession(session.id, device.label)}
                    >
                      <LogOut size={13} />
                      <span>{isRevoking ? 'Đang xử lý...' : 'Đăng xuất'}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Recent Login History */}
      <section className="lume-dashboard-card lume-sec-panel-card">
        <div className="lume-sec-block-header">
          <div>
            <h3 className="lume-sec-card-heading">
              Lịch sử đăng nhập gần đây
            </h3>
            <p className="lume-sec-card-sub">
              Ghi nhận 10 lần truy cập gần nhất để bạn kịp thời phát hiện đăng nhập bất thường.
            </p>
          </div>
          {loginHistory.length > 5 && (
            <button
              type="button"
              className="lume-sec-expand-btn"
              onClick={() => setShowAllHistory((v) => !v)}
            >
              <span>
                {showAllHistory
                  ? 'Thu gọn'
                  : `Xem tất cả (${loginHistory.length})`}
              </span>
              {showAllHistory ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>
          )}
        </div>

        {isLoading && !overview ? (
          <div className="lume-sec-skeleton-stack">
            <div className="lume-sec-skeleton-row" />
            <div className="lume-sec-skeleton-row" />
          </div>
        ) : visibleHistory.length === 0 ? (
          <p className="lume-sec-empty-text">
            Chưa ghi nhận lịch sử đăng nhập nào cho tài khoản này.
          </p>
        ) : (
          <div className="lume-sec-history-table-wrap">
            <table className="lume-sec-history-table">
              <thead>
                <tr>
                  <th>Thời gian</th>
                  <th>Thiết bị / Trình duyệt</th>
                  <th>Địa chỉ IP</th>
                  <th>Phương thức</th>
                  <th>Kết quả</th>
                </tr>
              </thead>
              <tbody>
                {visibleHistory.map((item) => {
                  const device = parseDeviceInfo(item.userAgent);
                  const isSuccess = String(item.status).toUpperCase() === 'SUCCESS';
                  const isGoogleLogin = String(item.provider).toUpperCase() === 'GOOGLE';
                  return (
                    <tr key={item.id}>
                      <td className="lume-sec-td-nowrap">
                        {formatDateTime(item.loggedInAt)}
                      </td>
                      <td>
                        <div className="lume-sec-history-device">
                          {device.isMobile ? (
                            <Smartphone size={14} />
                          ) : (
                            <Laptop size={14} />
                          )}
                          <span>{device.label}</span>
                        </div>
                      </td>
                      <td className="lume-sec-td-mono">
                        {formatIpAddress(item.ipAddress)}
                      </td>
                      <td>
                        <span className="lume-sec-channel-pill">
                          {isGoogleLogin ? 'Google' : 'Email'}
                        </span>
                      </td>
                      <td>
                        {isSuccess ? (
                          <span className="lume-sec-badge is-ok">
                            <CheckCircle2 size={12} /> Thành công
                          </span>
                        ) : (
                          <span className="lume-sec-badge is-fail">
                            <XCircle size={12} /> Thất bại
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
