import { useState, useRef, useEffect } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  ChevronDown,
  HelpCircle,
  LogOut,
  Settings,
  Store,
  User,
} from 'lucide-react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../auth/hooks/useAuth';
import type { useProviderNavigationState } from '../hooks/useProviderNavigationState';
import type { useProviderSessionState } from '../hooks/useProviderSessionState';
import { getImageUrl } from '../shared/mediaHelpers';
import { getNotificationTypeMeta } from '../../../utils/bookingStatus';
import './providerNavbar.css';

type ProviderHeaderProps = Pick<ReturnType<typeof useProviderNavigationState>,
  'setCurrentView'
> &
  Pick<ReturnType<typeof useProviderSessionState>,
    'provider'
  > &
{
  notiRef: RefObject<HTMLDivElement | null>;
  setIsNotiOpen: Dispatch<SetStateAction<boolean>>;
  isNotiOpen: boolean;
  fetchNotifications: () => Promise<void>;
  providerUnreadCount: number;
  handleNotiMarkAllAsRead: () => Promise<void>;
  loadingNoti: boolean;
  notifications: any[];
  getNotiTypeStyle: (type: string) => { bg: string; color: string; icon: string; };
  handleNotiMarkAsRead: (id: string) => Promise<void>;
  handleNotificationClick: (notification: any) => void | Promise<void>;
  getNotiTimeAgo: (dateStr: string) => string;
  isSidebarCollapsed?: boolean;
  toggleSidebar?: () => void;
};

export function ProviderHeader({
  notiRef,
  setIsNotiOpen,
  isNotiOpen,
  fetchNotifications,
  providerUnreadCount,
  handleNotiMarkAllAsRead,
  loadingNoti,
  notifications,
  getNotiTypeStyle,
  handleNotiMarkAsRead,
  handleNotificationClick,
  getNotiTimeAgo,
  setCurrentView,
  provider,
}: ProviderHeaderProps) {
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [imgError, setImgError] = useState(false);

  // Outside click to close profile dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(event.target as Node)) {
        setIsProfileOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleLogout = async () => {
    setIsProfileOpen(false);
    await logout();
    navigate('/auth/login');
  };

  const businessName = provider?.businessName || user?.fullName || 'Cửa hàng đối tác';
  const rawAvatar =
    provider?.avatar ||
    provider?.logoUrl ||
    (provider as any)?.media?.logoUrl ||
    user?.avatar ||
    user?.avatarUrl;
  const avatarUrl = rawAvatar ? getImageUrl(rawAvatar) : null;

  useEffect(() => {
    setImgError(false);
  }, [avatarUrl]);

  return (
    <header className="p-header-bar">
      {/* Left empty container to keep right actions aligned */}
      <div className="p-header-left" />

      {/* 2. Right Actions: Notification Bell + Profile */}
      <div className="p-header-actions">
        {/* Notification Bell with Badge & Dropdown */}
        <div style={{ position: 'relative' }} ref={notiRef}>
          <button
            onClick={() => {
              setIsNotiOpen(!isNotiOpen);
              if (!isNotiOpen) fetchNotifications();
            }}
            className="p-noti-btn"
            title="Thông báo"
            type="button"
            id="btn-header-notifications"
          >
            <Bell size={20} />
            {providerUnreadCount > 0 && (
              <span className="p-noti-badge">
                {providerUnreadCount > 99 ? '99+' : providerUnreadCount}
              </span>
            )}
          </button>

          {/* Notification Popover Dropdown */}
          {isNotiOpen && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 10px)',
                right: '-20px',
                width: '380px',
                // Column layout: header and footer keep their height, only the list scrolls.
                // (A fixed 480px box with a 380px list used to push the footer out of view.)
                maxHeight: 'min(480px, calc(100vh - 90px))',
                display: 'flex',
                flexDirection: 'column',
                backgroundColor: 'white',
                borderRadius: '16px',
                boxShadow: '0 16px 48px rgba(0,0,0,0.16), 0 0 0 1px rgba(0,0,0,0.04)',
                zIndex: 9999,
                overflow: 'hidden',
                animation: 'noti-slide-in 0.2s ease-out',
              }}
            >
              {/* Header */}
              <div
                style={{
                  flexShrink: 0,
                  padding: '14px 18px',
                  borderBottom: '1px solid #F6F1EA',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  background: 'linear-gradient(135deg, #FAF6F0 0%, #FFF 100%)',
                }}
              >
                <div>
                  <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: '#531320' }}>
                    Thông báo
                  </h3>
                  {providerUnreadCount > 0 && (
                    <span style={{ fontSize: '11px', color: '#D97706', fontWeight: 600 }}>
                      {providerUnreadCount} chưa đọc
                    </span>
                  )}
                </div>
                {providerUnreadCount > 0 && (
                  <button
                    onClick={handleNotiMarkAllAsRead}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '4px 8px',
                      border: '1px solid #EAE2D8',
                      borderRadius: '6px',
                      backgroundColor: 'white',
                      color: '#531320',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                    type="button"
                  >
                    <CheckCheck size={12} />
                    Đọc tất cả
                  </button>
                )}
              </div>

              {/* List */}
              <div
                style={{
                  flex: '1 1 auto',
                  minHeight: 0,
                  overflowY: 'auto',
                  scrollbarWidth: 'thin',
                  scrollbarColor: '#E2D3D6 transparent',
                }}
              >
                {loadingNoti ? (
                  <div style={{ padding: '40px', textAlign: 'center', color: '#665B54' }}>
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>Đang tải...</span>
                  </div>
                ) : notifications.length === 0 ? (
                  <div style={{ padding: '40px 20px', textAlign: 'center' }}>
                    <Bell size={28} color="#665B54" style={{ marginBottom: '8px' }} />
                    <p style={{ margin: 0, fontSize: '12px', color: '#665B54', fontWeight: 600 }}>
                      Chưa có thông báo
                    </p>
                  </div>
                ) : (
                  notifications.map((noti) => {
                    const ts = getNotiTypeStyle(noti.type);
                    return (
                      <div
                        key={noti._id}
                        onClick={() => void handleNotificationClick(noti)}
                        style={{
                          padding: '12px 18px',
                          cursor: 'pointer',
                          borderBottom: '1px solid #F6F1EA',
                          backgroundColor: noti.isRead ? 'white' : '#FFFCF7',
                          transition: 'background 0.15s',
                          display: 'flex',
                          gap: '10px',
                          alignItems: 'flex-start',
                          position: 'relative',
                        }}
                      >
                        {!noti.isRead && (
                          <div
                            style={{
                              position: 'absolute',
                              left: '6px',
                              top: '50%',
                              transform: 'translateY(-50%)',
                              width: '5px',
                              height: '5px',
                              borderRadius: '50%',
                              backgroundColor: '#EF4444',
                            }}
                          />
                        )}
                        <div
                          style={{
                            width: '32px',
                            height: '32px',
                            borderRadius: '8px',
                            backgroundColor: ts.bg,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '14px',
                            flexShrink: 0,
                          }}
                        >
                          {ts.icon}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '5px', marginBottom: '2px' }}>
                            <span style={{ fontSize: '12px', fontWeight: noti.isRead ? 600 : 700, color: '#231F20', minWidth: 0, lineHeight: 1.35 }}>
                              {noti.title}
                            </span>
                            <span
                              style={{
                                padding: '1px 4px',
                                borderRadius: '3px',
                                fontSize: '11px',
                                fontWeight: 700,
                                backgroundColor: ts.bg,
                                color: ts.color,
                                textTransform: 'uppercase',
                                flexShrink: 0,
                                marginTop: '2px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {getNotificationTypeMeta(noti.type).label}
                            </span>
                          </div>
                          <p
                            style={{
                              margin: 0,
                              fontSize: '11px',
                              color: '#665B54',
                              lineHeight: '1.4',
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                              overflow: 'hidden',
                            }}
                          >
                            {noti.content}
                          </p>
                          <span style={{ fontSize: '11px', color: '#665B54', fontWeight: 500, marginTop: '3px', display: 'block' }}>
                            {getNotiTimeAgo(noti.createdAt)}
                          </span>
                        </div>
                        {!noti.isRead && (
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleNotiMarkAsRead(noti._id);
                            }}
                            title="Đánh dấu đã đọc"
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: '3px',
                              cursor: 'pointer',
                              color: '#D97706',
                              flexShrink: 0,
                            }}
                            type="button"
                          >
                            <Check size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Footer */}
              {notifications.length > 0 && (
                <div
                  style={{
                    flexShrink: 0,
                    padding: '10px 18px',
                    borderTop: '1px solid #F6F1EA',
                    textAlign: 'center',
                    backgroundColor: '#FAF6F0',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setIsNotiOpen(false);
                      setCurrentView('notifications');
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#531320',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      padding: '4px 12px',
                      borderRadius: '4px',
                    }}
                  >
                    Xem tất cả thông báo →
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Vertical Divider */}
        <div className="p-header-divider" />

        {/* User Profile Trigger & Dropdown Menu */}
        <div style={{ position: 'relative' }} ref={profileRef}>
          <button
            className={`p-profile-trigger ${isProfileOpen ? 'active' : ''}`}
            onClick={() => setIsProfileOpen(!isProfileOpen)}
            type="button"
            aria-expanded={isProfileOpen}
            id="btn-header-profile"
          >
            {avatarUrl && !imgError ? (
              <img
                src={avatarUrl}
                alt={businessName}
                className="p-profile-avatar"
                onError={() => setImgError(true)}
              />
            ) : (
              <div className="p-profile-avatar-fallback" title={businessName}>
                {businessName.trim().charAt(0).toUpperCase() || 'P'}
              </div>
            )}
            <div className="p-profile-info">
              <span className="p-profile-name">{businessName}</span>
              <span className="p-profile-role">Nhà cung cấp</span>
            </div>
            <ChevronDown size={16} className={`p-profile-chevron ${isProfileOpen ? 'rotated' : ''}`} />
          </button>

          {/* User Profile Dropdown Menu (Figma #338:106) */}
          {isProfileOpen && (
            <div className="p-profile-dropdown" role="menu">
              {/* Dropdown User Info Header */}
              <div className="p-dropdown-header">
                {avatarUrl && !imgError ? (
                  <img
                    src={avatarUrl}
                    alt={businessName}
                    className="p-dropdown-avatar"
                    onError={() => setImgError(true)}
                  />
                ) : (
                  <div className="p-profile-avatar-fallback" style={{ width: 36, height: 36, fontSize: 14 }}>
                    {businessName.trim().charAt(0).toUpperCase() || 'P'}
                  </div>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, overflow: 'hidden' }}>
                  <strong style={{ fontSize: '13px', color: '#231F20', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {businessName}
                  </strong>
                  <span style={{ fontSize: '11px', color: '#665B54', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {user?.email || 'Nhà cung cấp'}
                  </span>
                </div>
              </div>
              {/* 1. Thông tin tài khoản */}
              <button
                className="p-dropdown-item"
                onClick={() => {
                  setIsProfileOpen(false);
                  setCurrentView('profile');
                }}
                role="menuitem"
                type="button"
              >
                <User size={18} color="#665B54" />
                <span>Thông tin tài khoản</span>
              </button>

              {/* 2. Quản lý cửa hàng */}
              <button
                className="p-dropdown-item"
                onClick={() => {
                  setIsProfileOpen(false);
                  setCurrentView('collections');
                }}
                role="menuitem"
                type="button"
              >
                <Store size={18} color="#665B54" />
                <span>Quản lý cửa hàng</span>
              </button>

              {/* 3. Cài đặt */}
              <button
                className="p-dropdown-item"
                onClick={() => {
                  setIsProfileOpen(false);
                  setCurrentView('profile');
                }}
                role="menuitem"
                type="button"
              >
                <Settings size={18} color="#665B54" />
                <span>Cài đặt</span>
              </button>

              <div className="p-dropdown-divider" />

              {/* 4. Trợ giúp & Hỗ trợ */}
              <button
                className="p-dropdown-item"
                onClick={() => {
                  setIsProfileOpen(false);
                  setCurrentView('chat');
                }}
                role="menuitem"
                type="button"
              >
                <HelpCircle size={18} color="#665B54" />
                <span>Trợ giúp & Hỗ trợ</span>
              </button>

              {/* 5. Đăng xuất (Red Accent) */}
              <button
                className="p-dropdown-item logout"
                onClick={handleLogout}
                role="menuitem"
                type="button"
              >
                <LogOut size={18} />
                <span>Đăng xuất</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default ProviderHeader;
