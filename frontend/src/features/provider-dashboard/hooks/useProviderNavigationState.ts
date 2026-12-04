
import { useState } from 'react';

export type ProviderDashboardView =
  | 'overview'
  | 'orders'
  | 'contracts'
  | 'collections'
  | 'profile'
  | 'portfolio'
  | 'photography-packages'
  | 'staff'
  | 'calendar'
  | 'vouchers'
  | 'inventory'
  | 'reviews'
  | 'trust'
  | 'analytics'
  | 'payouts'
  | 'role-management'
  | 'notifications'
  | 'chat';

const VALID_VIEWS = new Set<ProviderDashboardView>([
  'overview',
  'orders',
  'contracts',
  'collections',
  'profile',
  'portfolio',
  'photography-packages',
  'staff',
  'calendar',
  'vouchers',
  'inventory',
  'reviews',
  'trust',
  'analytics',
  'payouts',
  'role-management',
  'notifications',
  'chat',
]);

function getInitialDashboardView(): ProviderDashboardView {
  try {
    const viewParam = new URLSearchParams(window.location.search).get('view') as ProviderDashboardView | null;
    if (viewParam && VALID_VIEWS.has(viewParam)) {
      return viewParam;
    }
  } catch {
    // Fallback to overview when window.location is unavailable
  }
  return 'overview';
}

/** Called unconditionally by the dashboard so tab changes do not reset this state. */
export function useProviderNavigationState() {
  const [currentView, setCurrentView] = useState<ProviderDashboardView>(getInitialDashboardView);
  const [collectionTab, setCollectionTab] = useState<'products' | 'inventory'>('products');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('vibe_provider_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('vibe_provider_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  };

  return {
    currentView,
    setCurrentView,
    collectionTab,
    setCollectionTab,
    isSidebarCollapsed,
    setIsSidebarCollapsed,
    toggleSidebar,
  };
}
