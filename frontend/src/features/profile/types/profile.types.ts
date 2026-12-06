export type ProfileTab =
  | 'overview'
  | 'personal'
  | 'schedule'
  | 'contracts'
  | 'favorites'
  | 'reviews'
  | 'payments'
  | 'security'
  | 'notifications';

export type PersonalSubTab = 'info' | 'reviews' | 'offers';

export interface ProfileBookingItemRecord {
  _id?: string;
  bookingId?: string;
  bookingItemId?: string;
  itemType?: string;
  name?: string;
  productName?: string;
  images?: string[];
  image?: string;
  isReviewed?: boolean;
  shootDate?: string;
  shootTimeSlot?: string;
  shootLocation?: string;
  shootLocationSnapshot?: { address?: string };
  packageSnapshot?: { name?: string };
  productId?: string | { _id?: string; name?: string; images?: string[] } | null;
  photographyPackageId?: string | { _id?: string; name?: string; images?: string[]; coverImage?: string } | null;
  providerId?: string | { _id?: string; businessName?: string; brandName?: string; media?: { coverUrl?: string }; address?: { city?: string } } | null;
}

export interface ProfileBookingRecord {
  _id: string;
  bookingCode?: string;
  bookingType?: string;
  status: string;
  createdAt?: string;
  updatedAt?: string;
  startDate?: string;
  totalAmount?: number;
  pricingSummary?: { grandTotal?: number };
  comboName?: string;
  comboSnapshot?: { name?: string };
  comboPromotionId?: string | { _id?: string } | null;
  deliveredPhotos?: unknown[];
  providerId?: string | { _id?: string; businessName?: string; brandName?: string; media?: { coverUrl?: string }; address?: { city?: string } } | null;
  items?: ProfileBookingItemRecord[];
}

export const isPhotoshootBookingRecord = (booking: ProfileBookingRecord): boolean => {
  if (!booking) return false;
  if (booking.bookingType === 'PHOTOGRAPHY' || booking.bookingType === 'COMBO') {
    return true;
  }
  const items = Array.isArray(booking.items) ? booking.items : [];
  return items.some(
    (item) => item?.itemType === 'PHOTOGRAPHY_PACKAGE' || Boolean(item?.photographyPackageId),
  );
};

/** Extra hints when switching profile tabs from a shortcut (e.g. the personal-info sub tabs). */
export interface ProfileTabNavigateOptions {
  /** Open the schedule tab on its completed bookings (where reviews are written). */
  scheduleStatus?: 'completed';
  /** Scroll to a section of the target tab once it is shown. */
  scrollTo?: 'offers';
  /** Open a specific sub-tab inside the Personal Info hub. */
  personalSubTab?: PersonalSubTab;
}

export type ProfileNavigateTab = (
  tab: ProfileTab,
  category?: 'RENTAL' | 'PHOTOSHOOT' | 'COMBO',
  options?: ProfileTabNavigateOptions,
) => void;

export interface QuickStatsData {
  photoshootsCount: number;
  favoritesCount: number;
  totalSpent: number;
  membershipTier: string;
  membershipExpiry?: string;
}

export interface UpcomingScheduleItem {
  id: string;
  bookingId: string;
  bookingCode: string;
  type: 'RENTAL' | 'PHOTOSHOOT' | 'COMBO';
  title: string;
  code: string;
  size?: string;
  color?: string;
  timeSlot?: string;
  dateStr: string;
  countdownText: string;
  badgeStatus: 'URGENT' | 'OVERDUE' | 'UPCOMING' | 'ACTIVE';
  badgeLabel: string;
  booking: any;
}

export interface RecentOrderItem {
  id: string;
  bookingId: string;
  bookingCode: string;
  title: string;
  dateStr: string;
  amount: number;
  status: string;
  statusLabel: string;
  statusColor: string;
  statusBg: string;
  image?: string;
  booking: any;
}

export interface MonthlySpending {
  month: string; // T1, T2...
  monthNumber: number;
  amount: number;
  heightPercent: number;
}

export interface SpecialOfferItem {
  id: string;
  code: string;
  title: string;
  description: string;
  expiryDate: string;
  type: 'DISCOUNT_PERCENT' | 'DISCOUNT_FIXED' | 'TIER_VIP';
  discountValue: string;
  scope?: 'PLATFORM' | 'SHOP';
  providerId?: string | null;
  providerName?: string | null;
  minOrderValue?: number;
  maxDiscountAmount?: number | null;
  remainingUses?: number | null;
  usageLimitPerUser?: number | null;
  audience?: 'ALL' | 'NEW_CUSTOMER';
  applicableBookingTypes?: string[];
  isUsedUpByUser?: boolean;
  ineligibleReason?: string | null;
}
