import {
  ArrowLeft,
  Award,
  Bell,
  Calendar,
  Camera,
  DollarSign,
  FileText,
  Headphones,
  Layers,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Users
} from 'lucide-react';
import type { NavigateFunction } from 'react-router-dom';
import type { useProviderNavigationState } from '../hooks/useProviderNavigationState';
import './providerNavbar.css';

type ProviderSidebarProps = Pick<ReturnType<typeof useProviderNavigationState>,
  'setCurrentView' | 'currentView' | 'setCollectionTab' | 'collectionTab'
> &
{
  hasAodaiCapability: boolean | undefined;
  hasPhotographyCapability: boolean | undefined;
  navigate: NavigateFunction;
  handleLogoutClick: () => Promise<void>;
  isSidebarCollapsed?: boolean;
  toggleSidebar?: () => void;
  chatUnreadCount?: number;
  onOpenSupportChat?: () => void | Promise<void>;
};

export function ProviderSidebar({
  setCurrentView,
  currentView,
  hasAodaiCapability,
  setCollectionTab,
  collectionTab,
  hasPhotographyCapability,
  navigate,
  handleLogoutClick,
  isSidebarCollapsed = false,
  toggleSidebar,
  chatUnreadCount = 0,
  onOpenSupportChat,
}: ProviderSidebarProps) {
  const isPurePhoto = Boolean(hasPhotographyCapability && !hasAodaiCapability);
  const isPureAodai = Boolean(hasAodaiCapability && !hasPhotographyCapability);
  const calendarMenuLabel = isPurePhoto
    ? 'Lịch ca chụp'
    : isPureAodai
    ? 'Giờ mở cửa & Lịch hẹn'
    : 'Lịch làm việc & Đặt hẹn';
  const handleSupportClick = () => {
    if (onOpenSupportChat) {
      void onOpenSupportChat();
      return;
    }
    setCurrentView('chat');
  };

  return (
    <aside className={`p-sidebar-aside ${isSidebarCollapsed ? 'collapsed' : ''}`} aria-label="Menu chính">
      <div>
        {/* Brand Header */}
        <div className="p-brand-header">
          <div
            className="p-brand-logo-box"
            onClick={() => isSidebarCollapsed && toggleSidebar?.()}
            style={{
              cursor: isSidebarCollapsed ? 'pointer' : 'default',
              background: '#FFFFFF',
              width: '40px',
              height: '40px',
              borderRadius: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
              border: 'none',
              flexShrink: 0
            }}
            title={isSidebarCollapsed ? "TàGo - Nhấn để mở rộng menu" : "TàGo"}
          >
            <img
              src="/logo-icon.png"
              alt="TàGo"
              style={{
                width: '28px',
                height: '28px',
                objectFit: 'contain'
              }}
            />
          </div>
          {!isSidebarCollapsed && (
            <div className="p-brand-info">
              <span className="p-brand-title">TàGo</span>
              <p className="p-brand-subtitle">Kênh dành cho Đối tác</p>
            </div>
          )}
          {toggleSidebar && (
            <button
              type="button"
              className="p-sidebar-toggle-btn"
              onClick={toggleSidebar}
              title={isSidebarCollapsed ? "Mở rộng thanh điều hướng (280px)" : "Thu gọn thanh điều hướng (76px)"}
              aria-label="Toggle sidebar"
            >
              {isSidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          )}
        </div>

        {/* Navigation Items */}
        <nav className="p-sidebar-nav">
          {/* 1. Tổng quan */}
          <button
            onClick={() => setCurrentView('overview')}
            className={`p-nav-item ${currentView === 'overview' ? 'active' : ''}`}
            aria-label="Tổng quan"
            title="Tổng quan"
            type="button"
          >
            <div className="p-nav-item-left">
              <LayoutDashboard size={20} />
              <span>Tổng quan</span>
            </div>
          </button>

          {/* 2. Đơn đặt lịch */}
          <button
            onClick={() => setCurrentView('orders')}
            className={`p-nav-item ${currentView === 'orders' ? 'active' : ''}`}
            aria-label="Đơn hàng"
            title="Đơn đặt lịch"
            type="button"
          >
            <div className="p-nav-item-left">
              <ShoppingBag size={20} />
              <span>Đơn đặt lịch</span>
            </div>
          </button>

          {/* 2b. Hợp đồng điện tử */}
          <button
            onClick={() => setCurrentView('contracts')}
            className={`p-nav-item ${currentView === 'contracts' ? 'active' : ''}`}
            aria-label="Hợp đồng điện tử"
            title="Hợp đồng điện tử"
            type="button"
          >
            <div className="p-nav-item-left">
              <FileText size={20} />
              <span>Hợp đồng điện tử</span>
            </div>
          </button>

          {/* 3. Lịch làm việc / Lịch ca chụp / Giờ mở cửa */}
          {(hasPhotographyCapability || hasAodaiCapability) && (
            <button
              onClick={() => setCurrentView('calendar')}
              className={`p-nav-item ${currentView === 'calendar' ? 'active' : ''}`}
              aria-label={calendarMenuLabel}
              title={calendarMenuLabel}
              type="button"
            >
              <div className="p-nav-item-left">
                <Calendar size={20} />
                <span>{calendarMenuLabel}</span>
              </div>
            </button>
          )}

          {/* 4. Sản phẩm & Dịch vụ (Collapsible) */}
          {hasAodaiCapability && (
            <button
              onClick={() => {
                setCurrentView('collections');
                setCollectionTab('products');
              }}
              className={`p-nav-item ${currentView === 'collections' && collectionTab === 'products' ? 'active' : ''}`}
              aria-label="Bộ sưu tập"
              title="Sản phẩm & Dịch vụ"
              type="button"
            >
              <div className="p-nav-item-left">
                <Layers size={20} />
                <span>Sản phẩm & Dịch vụ</span>
              </div>
            </button>
          )}

          {/* 6. Khuyến mãi & Combo */}
          <button
            onClick={() => setCurrentView('vouchers')}
            className={`p-nav-item ${currentView === 'vouchers' ? 'active' : ''}`}
            aria-label="Khuyến mãi & Combo"
            title="Khuyến mãi & Combo"
            type="button"
          >
            <div className="p-nav-item-left">
              <Tag size={20} />
              <span>Khuyến mãi &amp; Combo</span>
            </div>
          </button>

          {/* 7. Khách hàng */}
          <button
            onClick={() => setCurrentView('trust')}
            className={`p-nav-item ${currentView === 'trust' ? 'active' : ''}`}
            aria-label="Đánh giá khách hàng"
            title="Khách hàng"
            type="button"
          >
            <div className="p-nav-item-left">
              <Users size={20} />
              <span>Khách hàng</span>
            </div>
          </button>

          {/* 8. Đánh giá & Phản hồi */}
          <button
            onClick={() => setCurrentView('reviews')}
            className={`p-nav-item ${currentView === 'reviews' ? 'active' : ''}`}
            aria-label="Đánh giá & Phản hồi"
            title="Đánh giá & Phản hồi"
            type="button"
          >
            <div className="p-nav-item-left">
              <MessageSquare size={20} />
              <span>Đánh giá & Phản hồi</span>
            </div>
          </button>

          {/* 9. Doanh thu & Thanh toán */}
          <button
            onClick={() => setCurrentView('payouts')}
            className={`p-nav-item ${currentView === 'payouts' ? 'active' : ''}`}
            aria-label="Lịch sử quyết toán"
            title="Doanh thu & Thanh toán"
            type="button"
          >
            <div className="p-nav-item-left">
              <DollarSign size={20} />
              <span>Doanh thu & Thanh toán</span>
            </div>
          </button>

          {/* 10. Tin nhắn (with badge 5) */}
          <button
            onClick={() => setCurrentView('chat')}
            className={`p-nav-item ${currentView === 'chat' ? 'active' : ''}`}
            aria-label="Tin nhắn"
            title={chatUnreadCount > 0 ? `Tin nhắn (${chatUnreadCount} tin chưa đọc)` : 'Tin nhắn'}
            type="button"
          >
            <div className="p-nav-item-left">
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <MessageSquare size={20} />
                {isSidebarCollapsed && chatUnreadCount > 0 && <span className="p-nav-badge-dot" />}
              </div>
              <span>Tin nhắn</span>
            </div>
            {!isSidebarCollapsed && chatUnreadCount > 0 && (
              <span className="p-nav-badge-red">{chatUnreadCount > 99 ? '99+' : chatUnreadCount}</span>
            )}
          </button>

          {/* 11. Cài đặt cửa hàng */}
          <button
            onClick={() => setCurrentView('profile')}
            className={`p-nav-item ${currentView === 'profile' ? 'active' : ''}`}
            aria-label="Thông tin dịch vụ"
            title="Cài đặt cửa hàng"
            type="button"
          >
            <div className="p-nav-item-left">
              <Award size={20} />
              <span>Cài đặt cửa hàng</span>
            </div>
          </button>

          {/* Optional items if photographer */}
          {hasPhotographyCapability && (
            <button
              onClick={() => setCurrentView('portfolio')}
              className={`p-nav-item ${currentView === 'portfolio' ? 'active' : ''}`}
              aria-label="Quản lý Portfolio"
              title="Quản lý Portfolio"
              type="button"
            >
              <div className="p-nav-item-left">
                <Camera size={20} />
                <span>Quản lý Portfolio</span>
              </div>
            </button>
          )}

          {hasPhotographyCapability && (
            <button
              onClick={() => setCurrentView('photography-packages')}
              className={`p-nav-item ${currentView === 'photography-packages' ? 'active' : ''}`}
              aria-label="Gói chụp ảnh"
              title="Gói chụp ảnh"
              type="button"
            >
              <div className="p-nav-item-left">
                <Package size={20} />
                <span>Gói chụp ảnh</span>
              </div>
            </button>
          )}

          {hasPhotographyCapability && (
            <button
              onClick={() => setCurrentView('staff')}
              className={`p-nav-item ${currentView === 'staff' ? 'active' : ''}`}
              aria-label="Quản lý Thợ chụp"
              title="Quản lý Thợ chụp"
              type="button"
            >
              <div className="p-nav-item-left">
                <Users size={20} />
                <span>Quản lý Thợ chụp</span>
              </div>
            </button>
          )}

          {/* Thông báo */}
          <button
            onClick={() => setCurrentView('notifications')}
            className={`p-nav-item ${currentView === 'notifications' ? 'active' : ''}`}
            aria-label="Tất cả thông báo"
            title="Tất cả thông báo"
            type="button"
          >
            <div className="p-nav-item-left">
              <Bell size={20} />
              <span>Tất cả thông báo</span>
            </div>
          </button>

          <div className="p-nav-divider" />

          {/* Quản lý vai trò */}
          <button
            onClick={() => setCurrentView('role-management')}
            className={`p-nav-item ${currentView === 'role-management' ? 'active' : ''}`}
            aria-label="Quản lý vai trò"
            title="Quản lý vai trò"
            type="button"
          >
            <div className="p-nav-item-left">
              <ShieldCheck size={20} />
              <span>Quản lý vai trò</span>
            </div>
          </button>
        </nav>
      </div>

      {/* Bottom Area: Support Help Widget & Footers */}
      <div>
        <div className="p-sidebar-support">
          {isSidebarCollapsed ? (
            <button
              className="p-support-btn-collapsed"
              onClick={handleSupportClick}
              type="button"
              title="Cần hỗ trợ? Nhấn để liên hệ đội ngũ TàGo"
              aria-label="Liên hệ hỗ trợ"
            >
              <Headphones size={20} />
            </button>
          ) : (
            <div className="p-support-card">
              <div className="p-support-top">
                <div className="p-support-icon">
                  <Headphones size={20} />
                </div>
                <div className="p-support-text">
                  <p className="p-support-title">Cần hỗ trợ?</p>
                  <p className="p-support-desc">Liên hệ đội ngũ TàGo</p>
                </div>
              </div>
              <button
                className="p-support-btn"
                onClick={handleSupportClick}
                type="button"
              >
                Liên hệ ngay
              </button>
            </div>
          )}
        </div>

        <div className="p-sidebar-footer-links">
          <button
            onClick={() => navigate('/')}
            className="p-nav-item"
            type="button"
            title="Trang chủ"
          >
            <div className="p-nav-item-left">
              <ArrowLeft size={18} />
              <span>Trang chủ</span>
            </div>
          </button>
          <button
            onClick={handleLogoutClick}
            className="p-nav-item"
            style={{ color: '#FCA5A5' }}
            type="button"
            title="Đăng xuất"
          >
            <div className="p-nav-item-left">
              <LogOut size={18} />
              <span>Đăng xuất</span>
            </div>
          </button>
        </div>
      </div>
    </aside>
  );
}

export default ProviderSidebar;
