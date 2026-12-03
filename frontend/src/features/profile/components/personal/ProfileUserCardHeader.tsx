import React, { useRef } from 'react';
import { Camera, User } from 'lucide-react';
import { useAuth } from '../../../auth/hooks/useAuth';
import { useToast } from '../../../../components/feedback/Toast';
import { MEMBERSHIP_TIER_ENABLED } from '../../../../config/features';
import { API_BASE_URL } from '../../../../config/env';
import type { QuickStatsData, PersonalSubTab } from '../../types/profile.types';

interface ProfileUserCardHeaderProps {
  stats: QuickStatsData;
  activeSubTab: PersonalSubTab;
  onSelectSubTab: (subTab: PersonalSubTab) => void;
  photoshootCount?: number;
  reviewsCount?: number;
  offersCount?: number;
}

export const ProfileUserCardHeader: React.FC<ProfileUserCardHeaderProps> = ({
  stats,
  activeSubTab,
  onSelectSubTab,
  photoshootCount = 0,
  reviewsCount = 0,
  offersCount = 0,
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

  const formattedSpent = new Intl.NumberFormat('vi-VN', {
    style: 'currency',
    currency: 'VND'
  })
    .format(stats.totalSpent || 0)
    .replace('₫', 'đ');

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

        {/* Stats Row in Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '20px', flexWrap: 'wrap' }}>
          <div style={{ textAlign: 'center' }}>
            <span style={{ display: 'block', fontSize: '18px', fontWeight: 800, color: '#231F20' }}>
              {stats.photoshootsCount ?? 0}
            </span>
            <span style={{ fontSize: '11px', color: '#8C827A', fontWeight: 600 }}>Buổi chụp</span>
          </div>
          <div style={{ width: '1px', height: '24px', backgroundColor: '#EFEAE2' }} />
          <div style={{ textAlign: 'center' }}>
            <span style={{ display: 'block', fontSize: '18px', fontWeight: 800, color: '#231F20' }}>
              {stats.favoritesCount ?? 0}
            </span>
            <span style={{ fontSize: '11px', color: '#8C827A', fontWeight: 600 }}>Yêu thích</span>
          </div>
          <div style={{ width: '1px', height: '24px', backgroundColor: '#EFEAE2' }} />
          <div style={{ textAlign: 'center' }}>
            <span style={{ display: 'block', fontSize: '18px', fontWeight: 800, color: '#8E1B2E' }}>
              {formattedSpent}
            </span>
            <span style={{ fontSize: '11px', color: '#8C827A', fontWeight: 600 }}>Tổng chi tiêu</span>
          </div>
          {MEMBERSHIP_TIER_ENABLED && (
            <>
              <div style={{ width: '1px', height: '24px', backgroundColor: '#EFEAE2' }} />
              <div style={{ textAlign: 'center' }}>
                <span style={{ display: 'block', fontSize: '14px', fontWeight: 800, color: '#B45309' }}>
                  {stats.membershipTier || 'Silver Member'}
                </span>
                <span style={{ fontSize: '11px', color: '#8C827A', fontWeight: 600 }}>
                  HSD: {stats.membershipExpiry || `31/12/${new Date().getFullYear()}`}
                </span>
              </div>
            </>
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
          aria-selected={activeSubTab === 'photoshoot_history'}
          className={`lume-personal-subnav-btn ${activeSubTab === 'photoshoot_history' ? 'active' : ''}`}
          onClick={() => onSelectSubTab('photoshoot_history')}
        >
          <span>Lịch sử đặt chụp</span>
          {photoshootCount > 0 && (
            <span className="lume-personal-subnav-count">{photoshootCount}</span>
          )}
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
