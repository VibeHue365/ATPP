import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Star, Clock, Camera } from 'lucide-react';
import { ROUTES } from '../../../config/routes';
import { PriceDisplay } from '../../../components/common/PriceDisplay';
import type { PhotoshootPackageItem } from '../types/photographer.types';

export interface PhotoshootPackageCardProps {
  item: PhotoshootPackageItem;
}

export const PhotoshootPackageCard: React.FC<PhotoshootPackageCardProps> = ({ item }) => {
  const [imageError, setImageError] = useState(false);

  const ratingValue: number =
    typeof item.rating === 'number'
      ? item.rating
      : typeof item.rating === 'object' && item.rating !== null
      ? Number((item.rating as any).averageRating ?? 0)
      : 0;

  const reviewCountValue: number =
    typeof item.reviewCount === 'number'
      ? item.reviewCount
      : typeof item.rating === 'object' && item.rating !== null
      ? Number((item.rating as any).totalReviews ?? 0)
      : 0;

  return (
    <div
      className="lume-photoshoot-card group flex flex-col justify-between transition-all border"
      style={{
        backgroundColor: 'var(--landing-surface)',
        borderColor: 'var(--landing-border)',
      }}
    >
      {/* Image Area Container */}
      <div className="lume-photoshoot-card__media relative w-full aspect-[16/11] overflow-hidden bg-stone-100">
        <Link 
          to={ROUTES.PHOTOGRAPHERS} 
          className="block w-full h-full text-decoration-none"
          tabIndex={-1}
        >
          {item.image && !imageError ? (
            <img
              src={item.image}
              alt={item.name}
              loading="lazy"
              className="w-full h-full object-cover object-[center_18%] transition-transform duration-700 ease-out group-hover:scale-108 will-change-transform"
              onError={() => setImageError(true)}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center bg-stone-100 text-stone-400 gap-1">
              <Camera size={32} strokeWidth={1.5} />
            </div>
          )}
        </Link>

        {/* Badge Overlay */}
        {item.badge && (
          <div className="lume-photoshoot-card__badge absolute z-10">
            <span 
              className="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider text-white shadow-sm"
              style={{ backgroundColor: 'var(--landing-primary)' }}
            >
              {item.badge}
            </span>
          </div>
        )}
      </div>

      {/* Content Area */}
      <div className="lume-photoshoot-card__content flex flex-col flex-1 justify-between">
        <div className="lume-photoshoot-card__details flex flex-col">
          {/* Duration & Photographer Subtitle */}
          <div className="lume-photoshoot-card__meta flex items-center justify-between gap-2 text-[11px] font-bold">
            <span 
              className="flex items-center gap-1 uppercase tracking-wider shrink-0 whitespace-nowrap"
              style={{ color: 'var(--landing-primary)' }}
            >
              <Clock size={12} className="shrink-0" />
              <span>{item.durationMinutes ? `${item.durationMinutes} phút` : 'Theo gói'}</span>
            </span>

            <span 
              className="min-w-0 truncate text-right font-semibold text-[11px]"
              style={{ color: 'var(--landing-text-muted)' }}
              title={item.photographerName}
            >
              {item.photographerName}
            </span>
          </div>

          {/* Package Name Link */}
          <Link
            to={ROUTES.PHOTOGRAPHERS}
            className="lume-photoshoot-card__title font-header font-bold text-base text-decoration-none line-clamp-1 transition-colors hover:opacity-80"
            style={{ color: 'var(--landing-text-primary)' }}
          >
            {item.name}
          </Link>

          {/* Rating Row */}
          <div className="lume-photoshoot-card__rating flex items-center gap-1.5 mt-0.5">
            {ratingValue > 0 && reviewCountValue > 0 ? (
              <>
                <div className="flex items-center gap-1 text-xs font-bold text-stone-800">
                  <Star size={13} className="fill-[#C28E3A] stroke-[#C28E3A]" />
                  <span>{ratingValue.toFixed(1)}</span>
                </div>
                <span
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--landing-text-muted)' }}
                >
                  ({reviewCountValue} đánh giá)
                </span>
              </>
            ) : (
              <span
                className="text-[11px] font-medium"
                style={{ color: 'var(--landing-text-muted)' }}
              >
                Chưa có đánh giá
              </span>
            )}
          </div>
        </div>

        {/* Price & Action Row */}
        <div 
          className="lume-photoshoot-card__price-row pt-3 border-t flex items-center justify-between mt-1"
          style={{ borderColor: 'var(--landing-border)' }}
        >
          <div className="flex flex-col">
            <span 
              className="lume-photoshoot-card__price-label text-[11px] font-bold uppercase tracking-wider"
              style={{ color: 'var(--landing-text-muted)' }}
            >
              Giá gói
            </span>
            {item.price && item.price > 0 ? (
              <PriceDisplay price={item.price} suffix="/gói" />
            ) : (
              <span className="text-xs font-bold text-stone-700">Liên hệ</span>
            )}
          </div>

          <Link
            to={ROUTES.PHOTOGRAPHERS}
            className="lume-photoshoot-card__availability px-3.5 py-1.5 rounded-full text-xs font-bold transition-all text-decoration-none inline-flex items-center justify-center"
            style={{ backgroundColor: 'var(--landing-primary)' }}
          >
            <span>Đặt lịch</span>
          </Link>
        </div>
      </div>
    </div>
  );
};
