import { httpClient } from '../../services/httpClient';
import { trackGoogleEvent } from './googleAnalytics';

/** Records only searches explicitly submitted by a customer. */
export const trackSearch = (keyword: string): void => {
  const normalizedKeyword = keyword.trim();
  if (normalizedKeyword.length < 2) return;

  trackGoogleEvent('search', { search_term: normalizedKeyword });
  void httpClient
    .post('/analytics/search', { keyword: normalizedKeyword })
    .catch(() => undefined);
};
