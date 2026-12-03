import React, { useState } from 'react';
import { useAuth } from '../../../auth/hooks/useAuth';
import { useToast } from '../../../../components/feedback/Toast';

interface NotificationPreferencesCardProps {
  onViewAllNotifications: () => void;
}

interface StoredNotifPrefs {
  promotions: boolean;
  reminders: boolean;
  orders: boolean;
  newsletter: boolean;
}

const DEFAULT_PREFS: StoredNotifPrefs = {
  promotions: true,
  reminders: true,
  orders: true,
  newsletter: false,
};

const readStoredPrefs = (storageKey: string): StoredNotifPrefs => {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<StoredNotifPrefs>;
    return {
      promotions: typeof parsed.promotions === 'boolean' ? parsed.promotions : DEFAULT_PREFS.promotions,
      reminders: typeof parsed.reminders === 'boolean' ? parsed.reminders : DEFAULT_PREFS.reminders,
      orders: typeof parsed.orders === 'boolean' ? parsed.orders : DEFAULT_PREFS.orders,
      newsletter: typeof parsed.newsletter === 'boolean' ? parsed.newsletter : DEFAULT_PREFS.newsletter,
    };
  } catch {
    return DEFAULT_PREFS;
  }
};

export const NotificationPreferencesCard: React.FC<NotificationPreferencesCardProps> = ({
  onViewAllNotifications
}) => {
  const { user } = useAuth();
  const toast = useToast();
  const storageKey = `tago_notif_prefs_${user?.id || 'guest'}`;
  const [prefs, setPrefs] = useState<StoredNotifPrefs>(() => readStoredPrefs(storageKey));

  const handleToggle = (key: keyof StoredNotifPrefs) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
    toast.success('Đã lưu tùy chọn thông báo!');
  };

  return (
    <div className="lume-form-card">
      <div className="lume-form-card-header">
        <h3 className="lume-form-card-title">Thông báo</h3>
        <p className="lume-form-card-subtitle">Tùy chỉnh thông báo bạn muốn nhận</p>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <div className="lume-toggle-item">
          <div className="lume-toggle-info">
            <h4 className="lume-toggle-title">Khuyến mãi &amp; ưu đãi</h4>
            <p className="lume-toggle-desc">Nhận thông tin khuyến mãi mới nhất</p>
          </div>
          <label className="lume-switch">
            <input
              type="checkbox"
              checked={prefs.promotions}
              onChange={() => handleToggle('promotions')}
            />
            <span className="lume-slider" />
          </label>
        </div>

        <div className="lume-toggle-item">
          <div className="lume-toggle-info">
            <h4 className="lume-toggle-title">Nhắc lịch chụp</h4>
            <p className="lume-toggle-desc">Nhận thông báo nhắc lịch trước buổi chụp</p>
          </div>
          <label className="lume-switch">
            <input
              type="checkbox"
              checked={prefs.reminders}
              onChange={() => handleToggle('reminders')}
            />
            <span className="lume-slider" />
          </label>
        </div>

        <div className="lume-toggle-item">
          <div className="lume-toggle-info">
            <h4 className="lume-toggle-title">Cập nhật đơn hàng</h4>
            <p className="lume-toggle-desc">Nhận thông báo về trạng thái đơn hàng</p>
          </div>
          <label className="lume-switch">
            <input
              type="checkbox"
              checked={prefs.orders}
              onChange={() => handleToggle('orders')}
            />
            <span className="lume-slider" />
          </label>
        </div>

        <div className="lume-toggle-item">
          <div className="lume-toggle-info">
            <h4 className="lume-toggle-title">Bản tin từ TàGo</h4>
            <p className="lume-toggle-desc">Nhận bản tin và xu hướng mới từ TàGo</p>
          </div>
          <label className="lume-switch">
            <input
              type="checkbox"
              checked={prefs.newsletter}
              onChange={() => handleToggle('newsletter')}
            />
            <span className="lume-slider" />
          </label>
        </div>
      </div>

      <p style={{ margin: 0, fontSize: '11.5px', color: '#8C827A', fontStyle: 'italic' }}>
        * Tùy chọn được lưu trên trình duyệt này. Xem chi tiết lịch sử thông báo tại Trung tâm thông báo.
      </p>

      <button
        type="button"
        onClick={onViewAllNotifications}
        className="lume-recent-orders-view-all-btn"
        style={{ marginTop: '2px' }}
      >
        Mở Trung tâm thông báo
      </button>
    </div>
  );
};
