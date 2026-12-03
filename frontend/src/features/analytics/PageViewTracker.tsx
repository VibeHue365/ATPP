import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { httpClient } from '../../services/httpClient';
import { shouldTrackGooglePageView, trackGooglePageView } from './googleAnalytics';

type AnalyticsPageKey = 'homepage' | 'rentals' | 'productDetails' | 'photographers';

let lastTrackedToken = '';
let lastTrackedAt = 0;

function resolvePageKey(pathname: string): AnalyticsPageKey | null {
  if (pathname === '/') return 'homepage';
  if (pathname === '/rentals') return 'rentals';
  if (/^\/(rentals|products)\/[^/]+\/?$/.test(pathname)) return 'productDetails';
  if (pathname === '/photographers') return 'photographers';
  return null;
}

export function PageViewTracker() {
  const location = useLocation();

  useEffect(() => {
    const pageKey = resolvePageKey(location.pathname);

    // React StrictMode replays effects in development. Suppress only the immediate replay;
    // later visits, including browser Back/Forward navigation, are counted normally.
    const token = `${location.key}:${location.pathname}${location.search}`;
    const now = Date.now();
    if (token === lastTrackedToken && now - lastTrackedAt < 1_000) return;
    lastTrackedToken = token;
    lastTrackedAt = now;

    if (shouldTrackGooglePageView(location.pathname)) {
      trackGooglePageView(`${location.pathname}${location.search}`);
    }

    if (pageKey) {
      void httpClient.post('/analytics/pages/view', { pageKey }).catch(() => undefined);
    }
  }, [location.key, location.pathname, location.search]);

  return null;
}
