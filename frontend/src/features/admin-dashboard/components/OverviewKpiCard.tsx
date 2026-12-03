import React, { type ComponentType } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';

export interface OverviewKpiCardProps {
  label: string;
  value: string | number;
  valueTitle?: string;
  icon: ComponentType<{ size?: number; color?: string }>;
  iconBg: string;
  iconColor: string;
  growth: number;
  growthType: 'up-green' | 'up-red';
  growthDesc?: string;
  breakdown?: string;
  hideGrowth?: boolean;
  onClick?: () => void;
}

export const OverviewKpiCard: React.FC<OverviewKpiCardProps> = ({
  label,
  value,
  valueTitle,
  icon: Icon,
  iconBg,
  iconColor,
  growth,
  growthType,
  growthDesc = 'so với tháng trước',
  breakdown,
  hideGrowth = false,
  onClick,
}) => {
  const isNegative = growth < 0;
  const trendClass = isNegative || growthType === 'up-red'
    ? 'text-rose-600'
    : 'text-emerald-600';

  return (
    <div
      className="flex flex-col rounded-lg border border-slate-200/80 bg-white p-4 text-left shadow-2xs transition-shadow hover:shadow-sm"
      onClick={onClick}
      style={{ cursor: onClick ? 'pointer' : 'default' }}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={onClick ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onClick();
        }
      } : undefined}
    >
      <div className="flex min-h-8 items-start gap-2">
        <div
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md"
          style={{ backgroundColor: iconBg }}
        >
          <Icon size={16} color={iconColor} />
        </div>
        <span className="text-xs font-medium leading-tight text-slate-600">{label}</span>
      </div>

      <div
        className="mt-2 text-xl font-bold leading-tight tracking-tight text-slate-900"
        title={valueTitle ?? String(value)}
      >
        {value}
      </div>

      <div className="mt-auto space-y-1 pt-1.5 text-[11px] leading-snug">
        {!hideGrowth && (
          <div className={`flex flex-wrap items-center gap-x-1 font-medium ${trendClass}`}>
            <span
              className="inline-flex shrink-0 items-center gap-0.5"
            >
              {isNegative ? (
                <ArrowDownRight size={12} strokeWidth={2.5} />
              ) : (
                <ArrowUpRight size={12} strokeWidth={2.5} />
              )}
              {growth.toFixed(1)}%
            </span>
            <span className="font-normal">{growthDesc}</span>
          </div>
        )}

        {hideGrowth && (
          <p className="m-0 text-slate-500">
            {growthDesc}
          </p>
        )}

        {breakdown && (
          <p className="m-0 font-medium text-rose-600">{breakdown}</p>
        )}
      </div>
    </div>
  );
};
