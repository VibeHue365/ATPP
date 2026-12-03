type GtagCommand = 'config' | 'event' | 'js' | 'set';
type Gtag = (command: GtagCommand, targetOrEvent: string | Date, params?: Record<string, unknown>) => void;

declare global {
  interface Window {
    dataLayer?: unknown[][];
    gtag?: Gtag;
  }
}

const measurementId = (import.meta.env.VITE_GA_MEASUREMENT_ID ?? '').trim();
const validMeasurementId = /^G-[A-Z0-9]+$/i.test(measurementId) ? measurementId : '';

let initialized = false;

export const initializeGoogleAnalytics = (): boolean => {
  if (!validMeasurementId || typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (initialized) return true;

  window.dataLayer = window.dataLayer ?? [];
  window.gtag = window.gtag ?? ((...args: unknown[]) => {
    window.dataLayer?.push(args);
  }) as Gtag;

  window.gtag('js', new Date());
  window.gtag('config', validMeasurementId, {
    send_page_view: false,
    anonymize_ip: true,
  });

  const scriptId = 'tago-google-analytics';
  if (!document.getElementById(scriptId)) {
    const script = document.createElement('script');
    script.id = scriptId;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(validMeasurementId)}`;
    document.head.appendChild(script);
  }

  initialized = true;
  return true;
};

export const trackGooglePageView = (pagePath: string): void => {
  if (!initializeGoogleAnalytics()) return;
  window.gtag?.('event', 'page_view', {
    page_path: pagePath,
    page_location: window.location.href,
    page_title: document.title,
  });
};

export const trackGoogleEvent = (eventName: string, params: Record<string, unknown> = {}): void => {
  if (!initializeGoogleAnalytics()) return;
  window.gtag?.('event', eventName, params);
};

const PRIVATE_ROUTE_PREFIXES = [
  '/admin',
  '/provider-dashboard',
  '/staff',
  '/dashboard',
  '/onboarding',
  '/login',
  '/register',
  '/verify',
  '/forgot-password',
  '/reset-password',
  '/oauth',
  '/chat',
  '/payments',
];

export const shouldTrackGooglePageView = (pathname: string): boolean =>
  !PRIVATE_ROUTE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

