import React from 'react';
import { AlertCircle, ArrowRight, RotateCcw, Search, Sparkles, X } from 'lucide-react';

export interface ActiveFilterChip {
  id: string;
  label: string;
  onRemove: () => void;
}

export interface SuggestedCategoryPill {
  id: string;
  label: string;
  count?: number;
  onSelect: () => void;
}

export interface EmptyStateAction {
  label: string;
  onClick: () => void;
  icon?: React.ReactNode;
}

export interface ListingEmptyStateProps {
  variant?: 'empty' | 'error';
  icon?: React.ReactNode;
  eyebrow?: string;
  title: string;
  description: string;
  activeFilters?: ActiveFilterChip[];
  primaryAction?: EmptyStateAction;
  secondaryActions?: EmptyStateAction[];
  suggestedCategories?: SuggestedCategoryPill[];
  suggestedCategoriesLabel?: string;
  fallbackSection?: {
    title: string;
    subtitle?: string;
    actionLabel?: string;
    onAction?: () => void;
    loading?: boolean;
    loadingSlot?: React.ReactNode;
    children: React.ReactNode;
  };
}

export const ListingEmptyState: React.FC<ListingEmptyStateProps> = ({
  variant = 'empty',
  icon,
  eyebrow,
  title,
  description,
  activeFilters = [],
  primaryAction,
  secondaryActions = [],
  suggestedCategories = [],
  suggestedCategoriesLabel = 'Danh mục đang có sẵn',
  fallbackSection,
}) => {
  const isError = variant === 'error';
  const hasFallback = Boolean(fallbackSection);
  const resolvedIcon = icon ?? (isError ? <AlertCircle size={26} /> : <Search size={26} />);

  return (
    <div className="unified-empty-wrapper">
      <div
        className={`unified-empty-card ${isError ? 'is-error' : ''} ${hasFallback ? 'is-compact' : ''}`}
        role={isError ? 'alert' : 'status'}
        aria-live="polite"
      >
        <div className="unified-empty-glow" aria-hidden="true" />

        <div className={`unified-empty-icon-wrap ${isError ? 'is-error' : ''}`} aria-hidden="true">
          {resolvedIcon}
        </div>

        {eyebrow && <span className="unified-empty-eyebrow">{eyebrow}</span>}

        <h3 className="unified-empty-title">{title}</h3>
        <p className="unified-empty-desc">{description}</p>

        {activeFilters.length > 0 && (
          <div className="unified-empty-filters" aria-label="Bộ lọc đang áp dụng">
            <span className="unified-empty-filters-label">Đang lọc:</span>
            <div className="unified-empty-filters-list">
              {activeFilters.map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  className="unified-empty-filter-chip"
                  onClick={chip.onRemove}
                  title={`Bỏ lọc ${chip.label}`}
                >
                  <span>{chip.label}</span>
                  <X size={12} className="unified-empty-filter-chip-x" />
                </button>
              ))}
            </div>
          </div>
        )}

        {(primaryAction || secondaryActions.length > 0) && (
          <div className="unified-empty-actions">
            {primaryAction && (
              <button
                type="button"
                className="unified-empty-btn unified-empty-btn--primary"
                onClick={primaryAction.onClick}
              >
                {primaryAction.icon ?? <RotateCcw size={14} />}
                <span>{primaryAction.label}</span>
              </button>
            )}
            {secondaryActions.map((action, idx) => (
              <button
                key={`${action.label}-${idx}`}
                type="button"
                className="unified-empty-btn unified-empty-btn--secondary"
                onClick={action.onClick}
              >
                {action.icon}
                <span>{action.label}</span>
              </button>
            ))}
          </div>
        )}

        {suggestedCategories.length > 0 && (
          <div className="unified-empty-suggestions">
            <span className="unified-empty-suggestions-label">{suggestedCategoriesLabel}:</span>
            <div className="unified-empty-suggestions-list">
              {suggestedCategories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  className="unified-empty-suggestion-pill"
                  onClick={cat.onSelect}
                >
                  <span>{cat.label}</span>
                  {cat.count !== undefined && (
                    <span className="unified-empty-suggestion-count">{cat.count}</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {fallbackSection && (
        <div className="unified-empty-fallback">
          <div className="unified-empty-fallback-header">
            <div className="unified-empty-fallback-heading">
              <div className="unified-empty-fallback-title-row">
                <Sparkles size={16} className="unified-empty-fallback-sparkle" />
                <h4 className="unified-empty-fallback-title">{fallbackSection.title}</h4>
              </div>
              {fallbackSection.subtitle && (
                <p className="unified-empty-fallback-subtitle">{fallbackSection.subtitle}</p>
              )}
            </div>
            {fallbackSection.actionLabel && fallbackSection.onAction && (
              <button
                type="button"
                className="unified-empty-fallback-link"
                onClick={fallbackSection.onAction}
              >
                <span>{fallbackSection.actionLabel}</span>
                <ArrowRight size={14} />
              </button>
            )}
          </div>

          {fallbackSection.loading ? fallbackSection.loadingSlot : fallbackSection.children}
        </div>
      )}
    </div>
  );
};

interface ListingActiveFiltersBarProps {
  filters: ActiveFilterChip[];
  onClearAll?: () => void;
}

export const ListingActiveFiltersBar: React.FC<ListingActiveFiltersBarProps> = ({
  filters,
  onClearAll,
}) => {
  if (filters.length === 0) return null;

  return (
    <div className="unified-active-filters" aria-label="Bộ lọc đang áp dụng">
      <div className="unified-active-filters-list">
        {filters.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className="unified-active-filter-chip"
            onClick={chip.onRemove}
            title={`Bỏ lọc ${chip.label}`}
          >
            <span>{chip.label}</span>
            <X size={12} className="unified-active-filter-chip-x" />
          </button>
        ))}
      </div>
      {onClearAll && filters.length > 1 && (
        <button
          type="button"
          className="unified-active-filters-clear"
          onClick={onClearAll}
        >
          Xóa tất cả
        </button>
      )}
    </div>
  );
};
