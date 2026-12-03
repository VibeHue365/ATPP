import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  ListingActiveFiltersBar,
  ListingEmptyState,
} from '../src/components/common/ListingEmptyState';
import { ListingSkeletonGrid } from '../src/components/common/ListingSkeletonGrid';
import { ListingCategoryTabs } from '../src/components/common/ListingCategoryTabs';

describe('ListingEmptyState & unified listing states', () => {
  it('renders active filter chips, primary/secondary actions, suggested categories, and fallback section', () => {
    const onRemoveFilter = vi.fn();
    const onClearAll = vi.fn();
    const onSelectCategory = vi.fn();
    const onViewAllFallback = vi.fn();

    render(
      <ListingEmptyState
        eyebrow="KHÔNG KHỚP BỘ LỌC"
        title="Chưa có gói chụp phù hợp với lựa chọn này"
        description="Hãy thử gỡ bớt một vài điều kiện lọc."
        activeFilters={[
          { id: 'cat', label: 'Chụp ảnh áo dài', onRemove: onRemoveFilter },
        ]}
        primaryAction={{ label: 'Xóa tất cả bộ lọc', onClick: onClearAll }}
        suggestedCategories={[
          { id: 'photo', label: 'Gói Chụp Ảnh', count: 17, onSelect: onSelectCategory },
        ]}
        fallbackSection={{
          title: 'Gợi ý gói chụp nổi bật cho bạn',
          actionLabel: 'Xem tất cả gói chụp',
          onAction: onViewAllFallback,
          children: <div data-testid="fallback-cards">Fallback Card</div>,
        }}
      />,
    );

    expect(screen.getByText('Chưa có gói chụp phù hợp với lựa chọn này')).toBeTruthy();
    expect(screen.getByTestId('fallback-cards')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Chụp ảnh áo dài/i }));
    expect(onRemoveFilter).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Xóa tất cả bộ lọc/i }));
    expect(onClearAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Gói Chụp Ảnh/i }));
    expect(onSelectCategory).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Xem tất cả gói chụp/i }));
    expect(onViewAllFallback).toHaveBeenCalledTimes(1);
  });

  it('uses role="alert" for error variant', () => {
    const onRetry = vi.fn();
    render(
      <ListingEmptyState
        variant="error"
        title="Không thể tải dữ liệu"
        description="Lỗi kết nối máy chủ"
        primaryAction={{ label: 'Thử lại', onClick: onRetry }}
      />,
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('renders ListingActiveFiltersBar with clear-all when multiple filters are active', () => {
    const onRemoveA = vi.fn();
    const onRemoveB = vi.fn();
    const onClearAll = vi.fn();

    render(
      <ListingActiveFiltersBar
        filters={[
          { id: 'a', label: 'Khu vực: Huế', onRemove: onRemoveA },
          { id: 'b', label: 'Size M', onRemove: onRemoveB },
        ]}
        onClearAll={onClearAll}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Khu vực: Huế/i }));
    expect(onRemoveA).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Xóa tất cả' }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });

  it('renders ListingSkeletonGrid with requested count and variant class', () => {
    const { container } = render(<ListingSkeletonGrid count={3} variant="aodai" />);
    expect(container.querySelectorAll('.unified-skeleton-card')).toHaveLength(3);
    expect(container.querySelector('.unified-skeleton-grid--aodai')).toBeTruthy();
  });

  it('shows (0) and applies is-empty class on zero-count category tabs', () => {
    const onSelect = vi.fn();
    render(
      <ListingCategoryTabs
        tabs={[
          { id: '', label: 'Tất cả loại hình', count: 17 },
          { id: 'cat-1', label: 'Gói Chụp Ảnh', count: 17 },
          { id: 'cat-2', label: 'Chụp ảnh áo dài', count: 0 },
        ]}
        activeTab=""
        onSelectTab={onSelect}
      />,
    );

    const emptyTab = screen.getByRole('tab', { name: /Chụp ảnh áo dài/i });
    expect(emptyTab.textContent).toContain('(0)');
    expect(emptyTab.className).toContain('is-empty');
  });
});
