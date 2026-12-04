import httpClient from '@/apis/httpClient';
import type { ReviewPayload, ReviewRecord } from '@/types/review';

export interface CustomerWrittenReview {
  _id: string;
  bookingId: string;
  bookingCode: string;
  bookingItemId: string;
  providerId: string;
  providerName: string;
  itemType: string;
  itemName: string;
  itemImage?: string | null;
  targetId?: string | null;
  rating: number;
  comment: string;
  images?: string[];
  reply?: string | null;
  repliedAt?: string | null;
  isHidden?: boolean;
  createdAt?: string | null;
}

export const reviewApi = {
  create: (payload: ReviewPayload) => httpClient.post<never, ReviewRecord>('/reviews', payload),
  report: (id: string, reason: string) =>
    httpClient.post<never, ReviewRecord>(`/reviews/${id}/report`, { reason }),
  mine: () => httpClient.get<never, CustomerWrittenReview[]>('/reviews/me'),
};
