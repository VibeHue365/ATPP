import React, { useRef } from 'react';
import { Camera, Scissors, Sparkles, User } from 'lucide-react';
import { useAuth } from '../../../auth/hooks/useAuth';
import { useToast } from '../../../../components/feedback/Toast';
import { MEMBERSHIP_TIER_ENABLED } from '../../../../config/features';
import { API_BASE_URL } from '../../../../config/env';
import type { QuickStatsData, PersonalSubTab } from '../../types/profile.types';

interface ProfileUserCardHeaderProps {
  stats: QuickStatsData;
  activeSubTab: PersonalSubTab;
  onSelectSubTab: (subTab: PersonalSubTab) => void;
  aoDaiCount?: number;
  photographyCount?: number;
  comboCount?: number;
  reviewsCount?: number;
  offersCount?: number;
  onSelectScheduleCategory?: (category: 'RENTAL' | 'PHOTOSHOOT' | 'COMBO') => void;
}

export const ProfileUserCardHeader: React.FC<ProfileUserCardHeaderProps> = ({
  stats,
  activeSubTab,
  onSelectSubTab,
  aoDaiCount = 0,
  photographyCount = 0,
  comboCount = 0,
  reviewsCount = 0,
  offersCount = 0,
  onSelectScheduleCategory,
}) => {
  const { user, updateAvatar } = useAuth();
  const toast = useToast();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isUploading, setIsUploading] = React.useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = React.useState<string | null>(null);

  const getAvatarUrl = () => {
    const rawAvatar = user?.avatar?.trim();
    if (rawAvatar) {
      if (
        rawAvatar.startsWith('http://') ||
        rawAvatar.startsWith('https://') ||
        rawAvatar.startsWith('data:') ||
        rawAvatar.startsWith('blob:')
      ) {
        return rawAvatar;
      }
      const filename =
        rawAvatar.includes('/') || rawAvatar.includes('\\')
          ? rawAvatar.split(/[/\\]/).pop()
          : rawAvatar;
      return filename ? `${API_BASE_URL}/uploads/avatars/${filename}` : '';
    }
    return '';
  };
  const avatarUrl = getAvatarUrl();
  const hasVisibleAvatar = Boolean(avatarUrl) && failedAvatarUrl !== avatarUrl;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      toast.error('Chỉ chấp nhận ảnh định dạng JPG, PNG hoặc WEBP');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Kích thước ảnh đại diện tối đa là 2MB');
      return;
    }

    setIsUploading(true);
    const formData = new FormData();
    formData.append('avatar', file);

    try {
      await updateAvatar(formData);
      toast.success('Cập nhật ảnh đại diện thành công!');
      window.dispatchEvent(new Event('vh-profile-updated'));
    } catch (err: any) {
      toast.error(err.message || 'Tải ảnh lên thất bại');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="lume-personal-header-card">
      {/* Top Row: Avatar & Basic Details & Stats */}
      <div className="lume-personal-user-top-row">
        <div className="lume-personal-user-meta">
          <div className="lume-personal-avatar-wrapper">
            {hasVisibleAvatar ? (
              <img
                src={avatarUrl}
                alt={user?.fullName || 'Avatar'}
                className="lume-personal-avatar-img"
                referrerPolicy="no-referrer"
                onError={() => setFailedAvatarUrl(avatarUrl)}
              />
            ) : (
              <div
                className="lume-personal-avatar-img"
                style={{
                  backgroundColor: '#EAE6E1',
                  color: '#8C827A',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
                aria-hidden="true"
              >
                <User size={32} strokeWidth={1.8} />
              </div>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="lume-personal-avatar-btn"
              title="Thay đổi ảnh đại diện"
            >
              <Camera size={13} />
            </button>
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileChange}
              accept="image/png, image/jpeg, image/webp"
              style={{ display: 'none' }}
            />
          </div>

          <div className="lume-personal-name-info">
            <div className="lume-personal-name-row">
              <h2 className="lume-personal-full-name">{user?.fullName || 'Khách hàng TàGo'}</h2>
              <span className="lume-personal-role-badge">
                {user?.roles?.includes('PROVIDER') ? 'Đối tác dịch vụ' : 'Khách hàng'}
              </span>
            </div>
            <p className="lume-personal-join-date">
              TàGo Member từ {user?.createdAt ? new Date(user.createdAt).toLocaleDateString('vi-VN') : 'Gần đây'}
            </p>
          </div>
        </div>

        {/* Service Counts Boxes in Header */}
        <div className="lume-personal-stats-grid">
          <button
            type="button"
            className="lume-personal-stat-box is-aodai"
            onClick={() => onSelectScheduleCategory?.('RENTAL')}
            title="Xem lịch thuê áo dài"
          >
            <span className="lume-personal-stat-icon is-aodai">
              <Scissors size={16} />
            </span>
            <div className="lume-personal-stat-meta">
              <strong className="lume-personal-stat-value">{aoDaiCount}</strong>
              <span className="lume-personal-stat-label">Đơn áo dài</span>
            </div>
          </button>

          <button
            type="button"
            className="lume-personal-stat-box is-photo"
            onClick={() => onSelectScheduleCategory?.('PHOTOSHOOT')}
            title="Xem lịch chụp ảnh"
          >
            <span className="lume-personal-stat-icon is-photo">
              <Camera size={16} />
            </span>
            <div className="lume-personal-stat-meta">
              <strong className="lume-personal-stat-value">{photographyCount}</strong>
              <span className="lume-personal-stat-label">Buổi chụp ảnh</span>
            </div>
          </button>

          <button
            type="button"
            className="lume-personal-stat-box is-combo"
            onClick={() => onSelectScheduleCategory?.('COMBO')}
            title="Xem lịch combo đã thuê"
          >
            <span className="lume-personal-stat-icon is-combo">
              <Sparkles size={16} />
            </span>
            <div className="lume-personal-stat-meta">
              <strong className="lume-personal-stat-value">{comboCount}</strong>
              <span className="lume-personal-stat-label">Combo đã thuê</span>
            </div>
          </button>

          {MEMBERSHIP_TIER_ENABLED && (
            <div className="lume-personal-stat-box is-tier">
              <div className="lume-personal-stat-meta">
                <strong className="lume-personal-stat-value" style={{ fontSize: '13.5px', color: '#B45309' }}>
                  {stats.membershipTier || 'Silver Member'}
                </strong>
                <span className="lume-personal-stat-label">
                  HSD: {stats.membershipExpiry || `31/12/${new Date().getFullYear()}`}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sub Navigation Tabs */}
      <div className="lume-personal-subnav-tabs" role="tablist" aria-label="Mục hồ sơ cá nhân">
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'info'}
          className={`lume-personal-subnav-btn ${activeSubTab === 'info' ? 'active' : ''}`}
          onClick={() => onSelectSubTab('info')}
        >
          Thông tin cá nhân
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'reviews'}
          className={`lume-personal-subnav-btn ${activeSubTab === 'reviews' ? 'active' : ''}`}
          onClick={() => onSelectSubTab('reviews')}
        >
          <span>Đánh giá của tôi</span>
          {reviewsCount > 0 && (
            <span className="lume-personal-subnav-count">{reviewsCount}</span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === 'offers'}
          className={`lume-personal-subnav-btn ${activeSubTab === 'offers' ? 'active' : ''}`}
          onClick={() => onSelectSubTab('offers')}
        >
          <span>Ưu đãi của tôi</span>
          {offersCount > 0 && (
            <span className="lume-personal-subnav-count">{offersCount}</span>
          )}
        </button>
      </div>
    </div>
  );
};
