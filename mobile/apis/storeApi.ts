import httpClient from '@/apis/httpClient';
import type { ProviderContractPolicyVersion } from '@/types/contract';
import type { Product } from '@/types/product';
import type { ProviderStore } from '@/types/store';

export interface StorePhotographyPackage {
  _id: string;
  name?: string;
  title?: string;
  description?: string;
  price?: number;
  basePrice?: number;
  durationHours?: number;
  durationMinutes?: number;
  editedPhotosCount?: number;
  coverImage?: string;
  images?: string[];
}

export interface StorePortfolioItem {
  _id: string;
  title?: string;
  description?: string;
  images?: string[];
}

export interface StoreComboPromotion {
  _id: string;
  providerId?: string | { _id?: string };
  name?: string;
  title?: string;
  description?: string;
  discountPercent?: number;
  discountAmount?: number;
  comboPrice?: number;
  maxUsage?: number;
  usedCount?: number;
  coverImage?: string;
}

export const storeApi = {
  list: () => httpClient.get<never, ProviderStore[]>('/products/stores'),
  detail: (providerId: string) =>
    httpClient.get<never, ProviderStore>(`/products/store-info/${providerId}`),
  products: (providerId: string) =>
    httpClient.get<never, Product[]>(
      `/products?providerId=${encodeURIComponent(providerId)}`,
    ),
  publicPolicy: (providerId: string) =>
    httpClient.get<never, Partial<ProviderContractPolicyVersion> | null>(
      `/api/contracts/public/provider/${encodeURIComponent(providerId)}/active-policy`,
    ),
  photographerShowcase: (providerId: string) =>
    httpClient.get<
      never,
      {
        packages?: StorePhotographyPackage[];
        portfolioItems?: StorePortfolioItem[];
      }
    >(`/api/photographers/${encodeURIComponent(providerId)}`),
  publicCombos: () =>
    httpClient.get<never, StoreComboPromotion[]>('/combo-promotions/public'),
};
