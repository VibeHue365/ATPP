import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { DisputesPanel } from '../src/features/admin-disputes/components/DisputesPanel';
import { ServiceCategorySection } from '../src/features/landing/components/ServiceCategorySection';
import { AoDaiListingPage } from '../src/pages/rentals/AoDaiListingPage';
import { FeaturedPhotoshootSection } from '../src/features/photographers/components/FeaturedPhotoshootSection';
import { adminDisputesApi } from '../src/features/admin-disputes/api/adminDisputesApi';
import { categoryService } from '../src/features/categories/services/categoryService';
import { photographersApi } from '../src/features/photographers/api/photographers.api';
import { httpClient } from '../src/services/httpClient';

const mockToast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  remove: vi.fn(),
  show: vi.fn(),
}));

const mockAuthState = vi.hoisted(() => ({
  value: {
    user: null as any,
    toggleFavorite: vi.fn(),
  },
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => mockToast,
}));

vi.mock('../src/features/auth/hooks/useAuth', () => ({
  useAuth: () => mockAuthState.value,
}));

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../src/features/admin-disputes/api/adminDisputesApi', () => ({
  adminDisputesApi: {
    list: vi.fn(),
    resolve: vi.fn(),
  },
}));

vi.mock('../src/features/categories/services/categoryService', () => ({
  categoryService: {
    getPublic: vi.fn(),
  },
}));

vi.mock('../src/features/photographers/api/photographers.api', () => ({
  photographersApi: {
    getAll: vi.fn(),
    getPackageCategories: vi.fn(),
  },
}));

vi.mock('../src/components/common/ListingHero', () => ({
  ListingHero: ({ title }: { title: string }) => <div data-testid="listing-hero">{title}</div>,
}));

vi.mock('../src/components/common/ServiceDatePicker', () => ({
  ServiceDatePicker: () => <div data-testid="service-date-picker" />,
}));

vi.mock('../src/features/rentals/visual-search/VisualSearchModal', () => ({
  VisualSearchModal: () => null,
}));

describe('Dispute Priority, Dynamic Landing Categories & Listing Filter Sync', () => {
  beforeEach(() => {
    mockAuthState.value = { user: null, toggleFavorite: vi.fn() };
    mockToast.success.mockClear();
    mockToast.error.mockClear();
    mockToast.info.mockClear();
    mockToast.warning.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('1. DisputesPanel computes SLA + Escrow priority, marks resolved as "Đã xong", aligns Urgent KPI, and documents rules in Guide Modal', async () => {
    const now = Date.now();
    const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();

    vi.mocked(adminDisputesApi.list).mockResolvedValue([
      {
        _id: 'disp-resolved-2m',
        bookingId: { bookingCode: '#BK-DONE', pricingSummary: { depositTotal: 2_000_000 } },
        openedBy: { _id: 'cust-1', fullName: 'Khách Đã Xong' },
        reportedBy: { _id: 'prov-1', businessName: 'Shop A' },
        requestedAmount: 2_000_000,
        description: 'Đã xử lý xong từ trước',
        status: 'RESOLVED',
        resolvedAt: hoursAgo(10),
        createdAt: hoursAgo(72),
      },
      {
        _id: 'disp-sla-breach',
        bookingId: { bookingCode: '#BK-SLA', pricingSummary: { depositTotal: 300_000 } },
        openedBy: { _id: 'cust-2', fullName: 'Khách Quá Hạn' },
        reportedBy: { _id: 'prov-2', businessName: 'Shop B' },
        requestedAmount: 300_000,
        description: 'Mở hơn 52 giờ chưa xử lý',
        status: 'DISPUTED',
        isDirectDispute: false,
        createdAt: hoursAgo(52),
      },
      {
        _id: 'disp-fresh-low',
        bookingId: { bookingCode: '#BK-LOW', pricingSummary: { depositTotal: 400_000 } },
        openedBy: { _id: 'cust-3', fullName: 'Khách Mới' },
        reportedBy: { _id: 'prov-3', businessName: 'Shop C' },
        requestedAmount: 400_000,
        description: 'Vừa mới phát sinh',
        status: 'DISPUTED',
        isDirectDispute: false,
        createdAt: hoursAgo(2),
      },
    ] as any);

    const { container } = render(<DisputesPanel />);

    await screen.findByText('#BK-SLA');

    // Urgent KPI card matches unresolved HIGH disputes (= 1: disp-sla-breach, NOT resolved 2M dispute)
    const urgentKpiCard = Array.from(container.querySelectorAll('.df-kpi-card')).find((card) =>
      card.textContent?.includes('Cần xử lý gấp'),
    );
    expect(urgentKpiCard?.querySelector('.df-kpi-val')?.textContent).toBe('1 đơn');

    // Switch to "Tất cả" tab to inspect all 3 rows including resolved case
    fireEvent.click(screen.getByRole('button', { name: /Tất cả/i }));

    await screen.findByText('#BK-DONE');

    // Default NEWEST sort: unresolved newest (#BK-LOW -> Thấp), older (#BK-SLA -> Cao), then resolved (#BK-DONE -> Đã xong)
    const rows = Array.from(container.querySelectorAll('tbody tr'));
    const getRowPill = (bookingCode: string) => {
      const row = rows.find((r) => r.textContent?.includes(bookingCode));
      return row?.querySelector('.df-prio-pill');
    };

    const slaPill = getRowPill('#BK-SLA');
    const lowPill = getRowPill('#BK-LOW');
    const donePill = getRowPill('#BK-DONE');

    expect(slaPill?.textContent?.trim()).toBe('Cao');
    expect(lowPill?.textContent?.trim()).toBe('Thấp');
    expect(donePill?.textContent?.trim()).toBe('Đã xong');

    // SLA breach row has tooltip explaining 48h SLA reason
    expect(slaPill?.getAttribute('title')).toContain('48 giờ');
    expect(donePill?.getAttribute('title')).toContain('đã được giải quyết');

    // Switching sort to URGENT ranks Cao before Thấp and keeps Đã xong at the end
    const sortSelect = Array.from(container.querySelectorAll('select.df-select')).find((sel) =>
      sel.querySelector('option[value="URGENT"]'),
    ) as HTMLSelectElement | undefined;
    expect(sortSelect).toBeTruthy();
    fireEvent.change(sortSelect!, { target: { value: 'URGENT' } });
    const sortedPills = Array.from(container.querySelectorAll('tbody .df-prio-pill')).map((el) =>
      el.textContent?.trim(),
    );
    expect(sortedPills).toEqual(['Cao', 'Thấp', 'Đã xong']);

    // Open "Hướng dẫn xử lý" modal and verify Step 5 priority rules appear
    fireEvent.click(screen.getByRole('button', { name: /Hướng dẫn xử lý/i }));
    expect(await screen.findByText(/Tiêu chí phân loại Độ ưu tiên/i)).toBeTruthy();
  });

  it('2. ServiceCategorySection renders non-empty DB categories dynamically, hides 0-count photo subcategories, and maps live counts', async () => {
    vi.mocked(categoryService.getPublic).mockResolvedValue([
      { id: 'cat-trad', name: 'Áo dài truyền thống', slug: 'ao-dai-truyen-thong', type: 'AODAI_CATEGORY', displayOrder: 1, status: 'ACTIVE' },
      { id: 'cat-mod', name: 'Áo dài cách tân', slug: 'ao-dai-cach-tan', type: 'AODAI_CATEGORY', displayOrder: 2, status: 'ACTIVE' },
      { id: 'cat-wed', name: 'Áo dài cưới', slug: 'ao-dai-cuoi', type: 'AODAI_CATEGORY', displayOrder: 3, status: 'ACTIVE' },
      { id: 'cat-grad', name: 'Áo dài kỷ yếu', slug: 'ao-dai-ky-yeu', type: 'AODAI_CATEGORY', displayOrder: 4, status: 'ACTIVE' },
      { id: 'cat-perf', name: 'Áo dài biểu diễn', slug: 'ao-dai-bieu-dien', type: 'AODAI_CATEGORY', displayOrder: 5, status: 'ACTIVE' },
    ] as any);

    vi.mocked(photographersApi.getPackageCategories).mockResolvedValue({
      data: [
        { id: 'photo-root', name: 'Gói Chụp Ảnh', slug: 'goi-chup-anh', packageCount: 11 },
        { id: 'photo-aodai', name: 'Chụp ảnh áo dài', slug: 'chup-anh-ao-dai', packageCount: 0 },
      ],
    } as any);

    vi.mocked(httpClient.get).mockImplementation(async (url: string) => {
      if (url === '/products/facets') {
        return {
          categoryCounts: [
            { categoryId: 'cat-trad', count: 15 },
            { categoryId: 'cat-mod', count: 4 },
            { categoryId: 'cat-wed', count: 2 },
            { categoryId: 'cat-grad', count: 1 },
            { categoryId: 'cat-perf', count: 1 },
          ],
        };
      }
      if (url === '/combo-promotions/public') {
        return [
          { _id: 'c1', productId: 'p1', photographyPackageId: 'pkg1' },
          { _id: 'c2', productId: 'p2', photographyPackageId: 'pkg2' },
        ];
      }
      return [];
    });

    render(
      <MemoryRouter>
        <ServiceCategorySection />
      </MemoryRouter>,
    );

    await screen.findByText('Áo dài biểu diễn');

    // 0-package photography subcategory must NOT appear as a broken link
    expect(screen.queryByText('Chụp ảnh áo dài')).toBeNull();
    // Generic photography root appears linking to /photographers (unfiltered so all 11 packages show)
    const photoCard = screen.getByText('Gói Chụp Ảnh').closest('a');
    expect(photoCard?.getAttribute('href')).toBe('/photographers');
    expect(screen.getByText('11 gói')).toBeTruthy();

    // Real Ao Dai categories link with exact ?categoryId= and counts
    const tradCard = screen.getByText('Áo dài truyền thống').closest('a');
    expect(tradCard?.getAttribute('href')).toBe('/rentals?categoryId=cat-trad');
    expect(screen.getByText('15 mẫu')).toBeTruthy();

    const perfCard = screen.getByText('Áo dài biểu diễn').closest('a');
    expect(perfCard?.getAttribute('href')).toBe('/rentals?categoryId=cat-perf');

    const comboCard = screen.getByText('Combo trọn gói').closest('a');
    expect(comboCard?.getAttribute('href')).toBe('/combos');
    expect(screen.getByText('2 combo')).toBeTruthy();
  });

  it('3. AoDaiListingPage syncs categoryId tabs & chips, avoids stacked filters on tab switch, and surfaces preferredSize filtering transparently', async () => {
    mockAuthState.value = {
      user: {
        id: 'user-1',
        hasCompletedOnboarding: true,
        preferences: {
          sizeInfo: { preferredSize: 'M' },
          favoriteColors: ['PASTEL'],
          preferredAoDaiStyles: ['TRADITIONAL'],
        },
        favorites: [],
      },
      toggleFavorite: vi.fn(),
    };

    vi.mocked(categoryService.getPublic).mockResolvedValue([
      { id: 'cat-trad', name: 'Áo dài truyền thống', slug: 'ao-dai-truyen-thong', type: 'AODAI_CATEGORY', displayOrder: 1, status: 'ACTIVE' },
      { id: 'cat-mod', name: 'Áo dài cách tân', slug: 'ao-dai-cach-tan', type: 'AODAI_CATEGORY', displayOrder: 2, status: 'ACTIVE' },
    ] as any);

    const requestedUrls: string[] = [];

    vi.mocked(httpClient.get).mockImplementation(async (url: string) => {
      requestedUrls.push(url);
      if (url === '/products/facets') {
        return {
          categoryCounts: [
            { categoryId: 'cat-trad', count: 15 },
            { categoryId: 'cat-mod', count: 4 },
          ],
        };
      }
      if (url.startsWith('/products/campaigns/active-featured')) {
        return null;
      }
      if (url.startsWith('/products/personalized')) {
        return {
          data: [
            {
              _id: 'prod-1',
              name: 'Áo dài Cách Tân M',
              basePrice: 300000,
              images: ['https://res.cloudinary.com/demo/a.jpg'],
              sizes: ['M'],
              colors: ['PINK'],
            },
          ],
          meta: {
            page: 1,
            limit: 9,
            total: 3,
            totalPages: 1,
            totalCandidates: 10,
            eligibleCandidates: 3,
            personalized: true,
          },
        };
      }
      return {
        data: [],
        meta: { page: 1, limit: 9, total: 10, totalPages: 2 },
      };
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/rentals?categoryId=cat-mod']}>
        <AoDaiListingPage />
      </MemoryRouter>,
    );

    // Real category name shown on active filter chip (not "Danh mục đang chọn")
    expect(await screen.findByText('Danh mục: Áo dài cách tân')).toBeTruthy();

    // Matching category tab is marked active
    const modTab = screen.getByRole('tab', { name: /Áo dài cách tân/i });
    expect(modTab.getAttribute('aria-selected')).toBe('true');

    // Onboarding strip shows Size hồ sơ: M and no fake X remove buttons inside .lume-profile-chips
    expect(screen.getByText('Size hồ sơ: M')).toBeTruthy();
    expect(container.querySelectorAll('.lume-profile-chip-remove').length).toBe(0);

    // Toolbar explicitly clarifies why fewer items appear
    expect(screen.getByText('3 / 10 mẫu khớp Size M')).toBeTruthy();

    // Switch tab to "Áo dài truyền thống" -> updates categoryId cleanly without sending old cat-mod or types
    fireEvent.click(screen.getByRole('tab', { name: /Áo dài truyền thống/i }));

    await waitFor(() => {
      const hasTradCall = requestedUrls.some(
        (u) => u.includes('categoryId=cat-trad') && !u.includes('categoryId=cat-mod') && !u.includes('types='),
      );
      expect(hasTradCall).toBe(true);
    });
  });

  it('4. FeaturedPhotoshootSection displays multi-studio round-robin packages and real total count link', async () => {
    vi.mocked(photographersApi.getAll).mockResolvedValue({
      data: [
        {
          _id: 'p1',
          businessName: 'Studio A',
          packages: [
            { _id: 'pkg-a1', name: 'Gói A1', price: 500000 },
            { _id: 'pkg-a2', name: 'Gói A2', price: 700000 },
          ],
        },
        {
          _id: 'p2',
          businessName: 'Studio B',
          packages: [{ _id: 'pkg-b1', name: 'Gói B1', price: 600000 }],
        },
      ],
    } as any);
    vi.mocked(photographersApi.getPackageCategories).mockResolvedValue({
      data: [{ id: 'c1', name: 'Gói Chụp Ảnh', slug: 'goi-chup-anh', packageCount: 11 }],
    } as any);

    render(
      <MemoryRouter>
        <FeaturedPhotoshootSection />
      </MemoryRouter>,
    );

    await screen.findByText('Gói A1');
    expect(screen.getByText('Gói B1')).toBeTruthy();
    expect(screen.getByText('Gói A2')).toBeTruthy();
    expect(screen.getByText('Xem tất cả (11 gói)')).toBeTruthy();
  });
});
