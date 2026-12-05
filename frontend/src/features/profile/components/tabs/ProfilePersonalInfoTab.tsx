import React, { useEffect, useMemo, useState } from 'react';
import { httpClient } from '../../../../services/httpClient';
import { ProfileUserCardHeader } from '../personal/ProfileUserCardHeader';
import { PersonalInfoFormCard } from '../personal/PersonalInfoFormCard';
import { PaymentMethodsCard } from '../personal/PaymentMethodsCard';
import { RecentActivitiesCard } from '../personal/RecentActivitiesCard';
import { MembershipTierCard } from '../personal/MembershipTierCard';
import { MEMBERSHIP_TIER_ENABLED } from '../../../../config/features';
import { NotificationPreferencesCard } from '../personal/NotificationPreferencesCard';
import { PersonalReviewsSubTab, type CustomerWrittenReview } from '../personal/PersonalReviewsSubTab';
import { PersonalOffersSubTab } from '../personal/PersonalOffersSubTab';
import {
  type PersonalSubTab,
  type ProfileBookingItemRecord,
  type ProfileBookingRecord,
  type ProfileNavigateTab,
  type QuickStatsData,
  type SpecialOfferItem,
} from '../../types/profile.types';

interface ProfilePersonalInfoTabProps {
  stats?: QuickStatsData;
  bookings?: ProfileBookingRecord[];
  specialOffers?: SpecialOfferItem[];
  activeSubTab?: PersonalSubTab;
  onSelectSubTab?: (subTab: PersonalSubTab) => void;
  onNavigateTab?: ProfileNavigateTab;
  onViewBookingDetails?: (booking: ProfileBookingRecord) => void;
  onOpenReview?: (item: ProfileBookingItemRecord) => void;
  reviewRefreshKey?: number;
}

export const ProfilePersonalInfoTab: React.FC<ProfilePersonalInfoTabProps> = ({
  stats = {
    photoshootsCount: 0,
    favoritesCount: 0,
    totalSpent: 0,
    membershipTier: 'Silver Member',
    membershipExpiry: `31/12/${new Date().getFullYear()}`,
  },
  bookings = [],
  specialOffers = [],
  activeSubTab = 'info',
  onSelectSubTab,
  onNavigateTab = () => {},
  onOpenReview = () => {},
  reviewRefreshKey = 0,
}) => {
  const [internalSubTab, setInternalSubTab] = useState<PersonalSubTab>(activeSubTab);
  const currentSubTab = onSelectSubTab ? activeSubTab : internalSubTab;
  const handleSelectSubTab = (subTab: PersonalSubTab) => {
    if (onSelectSubTab) {
      onSelectSubTab(subTab);
    } else {
      setInternalSubTab(subTab);
    }
  };

  const [myReviews, setMyReviews] = useState<CustomerWrittenReview[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(true);
  const [reviewsError, setReviewsError] = useState<string | null>(null);
  const [manualReloadKey, setManualReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    httpClient
      .get<CustomerWrittenReview[]>('/reviews/me')
      .then((data) => {
        if (!active) return;
        setMyReviews(Array.isArray(data) ? data : []);
        setReviewsError(null);
      })
      .catch((err) => {
        if (!active) return;
        setReviewsError(
          err instanceof Error ? err.message : 'Không thể tải danh sách đánh giá. Vui lòng thử lại.',
        );
      })
      .finally(() => {
        if (active) setLoadingReviews(false);
      });

    return () => {
      active = false;
    };
  }, [reviewRefreshKey, manualReloadKey]);

  const handleRetryReviews = () => {
    setLoadingReviews(true);
    setReviewsError(null);
    setManualReloadKey((k) => k + 1);
  };

  const bookingServiceCounts = useMemo(() => {
    let aoDaiCount = 0;
    let photographyCount = 0;
    let comboCount = 0;

    bookings.forEach((b) => {
      const status = String(b?.status || '').toUpperCase();
      if (['CANCELLED', 'DRAFT', 'PENDING_PAYMENT'].includes(status)) {
        return;
      }
      const items = Array.isArray(b?.items) ? b.items : [];
      const hasPhoto = items.some(
        (i: any) => i?.itemType === 'PHOTOGRAPHY_PACKAGE' || Boolean(i?.photographyPackageId),
      );
      const hasProduct = items.some(
        (i: any) => i?.itemType === 'PRODUCT' || Boolean(i?.productId),
      );
      const isCombo = b.bookingType === 'COMBO' || (hasPhoto && hasProduct);
      const isPhoto = !isCombo && (b.bookingType === 'PHOTOGRAPHY' || hasPhoto);

      if (isCombo) {
        comboCount += 1;
      } else if (isPhoto) {
        photographyCount += 1;
      } else {
        aoDaiCount += 1;
      }
    });

    return { aoDaiCount, photographyCount, comboCount };
  }, [bookings]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* 1. Header User Card with Service Counts & 3 Sub Navigation Tabs */}
      <ProfileUserCardHeader
        stats={stats}
        activeSubTab={currentSubTab}
        onSelectSubTab={handleSelectSubTab}
        aoDaiCount={bookingServiceCounts.aoDaiCount}
        photographyCount={bookingServiceCounts.photographyCount}
        comboCount={bookingServiceCounts.comboCount}
        reviewsCount={myReviews.length}
        offersCount={specialOffers.length}
        onSelectScheduleCategory={(cat) => onNavigateTab('schedule', cat)}
      />

      {/* 2. Active Sub-Tab Body */}
      {currentSubTab === 'info' && (
        <div className="lume-personal-columns-grid">
          <div className="lume-personal-column">
            <PersonalInfoFormCard />
            <PaymentMethodsCard onViewHistory={() => onNavigateTab('payments')} />
            <RecentActivitiesCard bookings={bookings} />
          </div>

          <div className="lume-personal-column">
            {MEMBERSHIP_TIER_ENABLED && <MembershipTierCard stats={stats} />}
            <NotificationPreferencesCard
              onViewAllNotifications={() => onNavigateTab('notifications')}
            />
          </div>
        </div>
      )}

      {currentSubTab === 'reviews' && (
        <PersonalReviewsSubTab
          reviews={myReviews}
          loading={loadingReviews}
          error={reviewsError}
          onRetry={handleRetryReviews}
          bookings={bookings}
          onOpenReview={onOpenReview}
        />
      )}

      {currentSubTab === 'offers' && (
        <PersonalOffersSubTab stats={stats} offers={specialOffers} />
      )}
    </div>
  );
};
