import type { PricingCampaign } from '@/utils/campaignPricing';

/** Chiến dịch giá đang chạy của shop (giảm giá hoặc phụ thu), áp theo ngày thuê. */
export type ProductCampaign = PricingCampaign & { occasion: string };

export interface ProductProvider {
  _id: string;
  businessName: string;
  address?: { addressLine?: string; ward?: string; district?: string; city?: string };
  rentalSettings?: {
    useBusinessAddressForPickup?: boolean;
    pickupLocation?: { addressLine?: string; ward?: string; district?: string; city?: string } | null;
  };
}

export interface ProductBadge {
  code: string;
  label: string;
  description?: string;
  displayPriority?: number;
  tone?: string;
  displayConfig?: {
    color?: string;
    backgroundColor?: string;
    icon?: string | null;
  };
}

export interface ProductCustomTag {
  label: string;
  normalizedLabel: string;
  mappedTagCode?: string | null;
}

export interface ProductCategory {
  id: string;
  _id?: string;
  name: string;
  slug: string;
  type?: string;
  description?: string | null;
  iconUrl?: string | null;
  coverImageUrl?: string | null;
  displayOrder?: number;
}

export interface ProductCategoryRef {
  _id?: string;
  id?: string;
  name?: string;
  slug?: string;
}

export interface Product {
  _id: string;
  name: string;
  description?: string;
  basePrice: number;
  discountedPrice?: number;
  hourlyPrice?: number;
  depositAmount?: number;
  images: string[];
  colorImages?: { color: string; images: string[] }[];
  sizes: string[];
  colors: string[];
  materials?: string[];
  status?: string;
  style?: string | null;
  categoryId?: ProductCategoryRef | string | null;
  rating?: { averageRating: number; totalReviews: number };
  providerId?: ProductProvider | string;
  badges?: ProductBadge[];
  customTags?: ProductCustomTag[];
  activeCampaign?: ProductCampaign | null;
  recommendation?: { score: number; matchPercent: number; reasons: string[] };
}

export interface ProductPage {
  data: Product[];
  meta: { page: number; limit: number; total: number; totalPages: number; personalized?: boolean };
}

export interface ProductFilters {
  search?: string;
  page?: number;
  limit?: number;
  minPrice?: number;
  maxPrice?: number;
  minRating?: number;
  colors?: string[];
  sizes?: string[];
  materials?: string[];
  categoryId?: string;
  types?: string[];
  providerLocation?: string;
  providerId?: string;
  startDate?: string;
  endDate?: string;
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'rating_desc';
}

export type BodyMeasurementKey =
  | 'height'
  | 'weight'
  | 'chest'
  | 'waist'
  | 'hip'
  | 'shoulder'
  | 'bicep';

export type FitPreference = 'SLIM' | 'REGULAR' | 'COMFORT';

export type SizeMeasurementsInput = Partial<Record<BodyMeasurementKey, number | null>> & {
  fitPreference?: FitPreference | null;
};

export interface SizeChartRange {
  min: number;
  max: number;
}

export type SizeChartRow = {
  size: string;
} & Partial<Record<BodyMeasurementKey | 'length', SizeChartRange>>;

export interface PublicSizeChart {
  version: number;
  imageUrl?: string | null;
  measurementType: 'BODY' | 'GARMENT';
  lengthUnit: 'CM' | 'IN';
  weightUnit: 'KG' | 'LB';
  rows: SizeChartRow[];
}

export interface ProductSizeChartResponse {
  status: 'READY' | 'UNAVAILABLE';
  sizeChart: PublicSizeChart | null;
}

export interface SizeRecommendationViolation {
  measurement: BodyMeasurementKey;
  kind: 'BODY_RANGE' | 'GARMENT_EASE';
  actual: number | SizeChartRange;
  expected: SizeChartRange;
  deviation: number;
  unit: 'cm' | 'kg';
  coverage?: 'PARTIAL_OVERLAP' | 'NO_FIT';
}

export interface SizeRecommendationResponse {
  status:
    | 'UNAVAILABLE'
    | 'MATCH'
    | 'MULTIPLE_MATCHES'
    | 'PRELIMINARY'
    | 'NO_MATCH'
    | 'INSUFFICIENT_DATA';
  chartVersion: number | null;
  recommendedSize: string | null;
  candidates: string[];
  closestSizes: string[];
  missingMeasurements: Array<BodyMeasurementKey | 'fitPreference'>;
  missingChartMeasurements: BodyMeasurementKey[];
  evaluations: Array<{
    size: string;
    outcome: 'MATCH' | 'PRELIMINARY' | 'REJECTED' | 'MISSING';
    reasons: string[];
    missing: string[];
    violations: SizeRecommendationViolation[];
    referenceOutliers: BodyMeasurementKey[];
  }>;
  warnings: string[];
}
