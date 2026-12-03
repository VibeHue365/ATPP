import React from 'react';

interface ListingSkeletonGridProps {
  count?: number;
  variant?: 'aodai' | 'photo' | 'combo';
  label?: string;
}

export const ListingSkeletonGrid: React.FC<ListingSkeletonGridProps> = ({
  count = 6,
  variant = 'aodai',
  label = 'Đang tải danh sách...',
}) => {
  return (
    <div
      className={`unified-skeleton-grid unified-skeleton-grid--${variant}`}
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      {Array.from({ length: count }, (_, idx) => (
        <div key={idx} className="unified-skeleton-card" aria-hidden="true">
          <div className={`unified-skeleton-media unified-skeleton-media--${variant}`}>
            {variant === 'aodai' && <div className="unified-skeleton-arch" />}
          </div>
          <div className="unified-skeleton-body">
            <div className="unified-skeleton-line unified-skeleton-line--xs" />
            <div className="unified-skeleton-line unified-skeleton-line--title" />
            <div className="unified-skeleton-line unified-skeleton-line--price" />
            <div className="unified-skeleton-footer">
              <div className="unified-skeleton-line unified-skeleton-line--sm" />
              <div className="unified-skeleton-line unified-skeleton-line--chip" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};
