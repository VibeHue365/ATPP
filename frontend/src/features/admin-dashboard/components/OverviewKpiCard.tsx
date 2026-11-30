import React, { type ComponentType } from 'react';
import { ArrowDownRight, ArrowUpRight } from 'lucide-react';

export interface OverviewKpiCardProps {
  label: string;
  value: string | number;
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
  return (
    <div
      className="lume-kpi-card"
      onClick={onClick}
      style={{ cursor: onClick ? 'pointer' : 'default' }}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
    >
      {/* Icon alone in the top-left corner, label right below it with the full card width,
          so a long label never runs into the icon. */}
      <div className="lume-kpi-card__top">
        <div
          className="lume-kpi-card__icon-bubble"
          style={{ backgroundColor: iconBg }}
        >
          <Icon size={18} color={iconColor} />
        </div>
      </div>
      <span className="lume-kpi-card__label">{label}</span>

      <div className="lume-kpi-card__value">{value}</div>

      {!hideGrowth && (
        <div className="lume-kpi-card__footer">
          <span
            className={`lume-kpi-card__trend ${
              growth < 0
                ? 'lume-kpi-card__trend--up-red'
                : growthType === 'up-green'
                  ? 'lume-kpi-card__trend--up-green'
                  : 'lume-kpi-card__trend--up-red'
            }`}
          >
            {growth < 0 ? (
              <ArrowDownRight size={13} strokeWidth={2.5} />
            ) : (
              <ArrowUpRight size={13} strokeWidth={2.5} />
            )}
            {growth.toFixed(1)}%
          </span>
          <span className="lume-kpi-card__trend-desc">{growthDesc}</span>
        </div>
      )}

      {hideGrowth && (
        <span className="lume-kpi-card__trend-desc" style={{ marginTop: 'auto' }}>
          {growthDesc}
        </span>
      )}

      {breakdown && (
        <div className="lume-kpi-card__breakdown">{breakdown}</div>
      )}
    </div>
  );
};
