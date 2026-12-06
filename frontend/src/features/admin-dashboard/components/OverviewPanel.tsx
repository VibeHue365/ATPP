import React, { useMemo } from 'react';
import {
  Box,
  Camera,
  Calendar,
  DollarSign,
  RefreshCw,
  Store,
} from 'lucide-react';
import { useAdminOverviewData } from '../hooks/useAdminOverviewData';
import { OverviewKpiCard } from './OverviewKpiCard';
import { OverviewComboChart } from './OverviewComboChart';
import { OverviewServiceDonut } from './OverviewServiceDonut';
import { OverviewActionWidgets } from './OverviewActionWidgets';
import { OverviewBookingConversion } from './OverviewBookingConversion';
import './overviewFigmaTheme.css';

export interface OverviewPanelProps {
  onNavigateTab?: (tab: string) => void;
}

export const OverviewPanel: React.FC<OverviewPanelProps> = ({ onNavigateTab }) => {
  const { data, isLoading, error, period, setPeriod, selectedMonth, setSelectedMonth, refresh } = useAdminOverviewData();
  const monthOptions = useMemo(() => {
    if (period === 'month') {
      const selectedMonthNumber = selectedMonth.slice(5, 7);
      return Array.from({ length: 5 }, (_, index) => {
        const year = new Date().getFullYear() - index;
        return { value: `${year}-${selectedMonthNumber}`, label: `Năm ${year}` };
      });
    }

    return Array.from({ length: 60 }, (_, index) => {
      const date = new Date();
      date.setDate(1);
      date.setMonth(date.getMonth() - index);
      const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      return { value, label: `Tháng ${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}` };
    });
  }, [period, selectedMonth]);

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat('vi-VN').format(val) + 'đ';
  };

  const formatCompactCurrency = (val: number) => {
    const formatter = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
    if (Math.abs(val) >= 1_000_000_000) return `${formatter.format(val / 1_000_000_000)} tỷ ₫`;
    if (Math.abs(val) >= 1_000_000) return `${formatter.format(val / 1_000_000)} tr ₫`;
    if (Math.abs(val) >= 1_000) return `${formatter.format(val / 1_000)} nghìn ₫`;
    return `${formatter.format(val)} ₫`;
  };

  const formatNumber = (val: number) => {
    return new Intl.NumberFormat('vi-VN').format(val);
  };

  return (
    <section className="lume-overview-container">
      {/* Top Header & Range Bar inside Overview */}
      <div className="lume-overview-header">
        <div className="lume-overview-header__title-block">
          <div className="lume-overview-header__title-row">
            <h1 className="lume-overview-header__title">Tổng quan hệ thống</h1>
            {data?.lastUpdated && (
              <span className="lume-updated-badge">
                Cập nhật lần cuối: {data.lastUpdated}
              </span>
            )}
          </div>
          <p className="lume-overview-header__subtitle">
            Theo dõi hiệu suất hoạt động, giao dịch và các vấn đề cần xử lý trên nền tảng TàGo.
          </p>
        </div>

        <div className="lume-overview-header__actions">
          <button
            type="button"
            className={`lume-refresh-btn ${isLoading ? 'is-loading' : ''}`}
            onClick={() => void refresh()}
            disabled={isLoading}
            title="Làm mới dữ liệu"
          >
            <RefreshCw size={13} />
            <span>{isLoading ? 'Đang cập nhật...' : 'Làm mới'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: '8px',
            background: '#FEE2E2',
            color: '#991B1B',
            fontSize: '13px',
            fontWeight: 600,
          }}
        >
          {error}
        </div>
      )}

      {/* Overview KPI cards */}
      {data && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
            {/* 1. Tổng booking */}
            <OverviewKpiCard
              label="Tổng booking"
              value={formatNumber(data.kpis.totalBookings.value)}
              icon={Calendar}
              iconBg="#EFF6FF"
              iconColor="#2563EB"
              onClick={() => onNavigateTab?.('bookings')}
            />

            {/* 2. GMV tổng */}
            <OverviewKpiCard
              label="Tổng GMV hệ thống"
              value={formatCompactCurrency(data.kpis.gmv.value)}
              valueTitle={formatCurrency(data.kpis.gmv.value)}
              icon={DollarSign}
              iconBg="#FFFBEB"
              iconColor="#D97706"
              onClick={() => onNavigateTab?.('revenue')}
            />

            {/* 3. Đối tác hoạt động */}
            <OverviewKpiCard
              label="Đối tác hoạt động"
              value={formatNumber(data.kpis.activePartners.value)}
              icon={Store}
              iconBg="#ECFDF5"
              iconColor="#059669"
              onClick={() => onNavigateTab?.('providers')}
            />

            <OverviewKpiCard
              label="Cửa hàng hoạt động"
              value={formatNumber(data.shopsOverview.activeShops)}
              icon={Store}
              iconBg="#ECFDF5"
              iconColor="#059669"
              onClick={() => onNavigateTab?.('providers')}
            />

            <OverviewKpiCard
              label="Sản phẩm & dịch vụ đang đăng"
              value={formatNumber(data.shopsOverview.listedProducts)}
              icon={Box}
              iconBg="#EFF6FF"
              iconColor="#2563EB"
              onClick={() => onNavigateTab?.('product-moderation')}
            />

            <OverviewKpiCard
              label="Photographer hoạt động"
              value={formatNumber(data.photographersOverview.totalPhotographers)}
              icon={Camera}
              iconBg="#F5F3FF"
              iconColor="#7C3AED"
              onClick={() => onNavigateTab?.('providers')}
            />
          </div>

          {/* Charts Row: Combo Chart + Donut Chart */}
          <div className="lume-charts-row">
            <OverviewComboChart
              period={period}
              onPeriodChange={setPeriod}
              periodLabel={data.chart.periodLabel}
              summaryBookings={data.chart.summaryBookings}
              summaryGmv={data.chart.summaryGmv}
              bookingGrowthPct={data.chart.bookingGrowthPct}
              gmvGrowthPct={data.chart.gmvGrowthPct}
              points={data.chart.points}
              selectedMonth={selectedMonth}
              onMonthChange={setSelectedMonth}
              monthOptions={monthOptions}
            />

            <OverviewServiceDonut
              total={data.services.total}
              items={data.services.items}
              selectedMonth={selectedMonth}
              onMonthChange={setSelectedMonth}
              monthOptions={monthOptions}
            />
          </div>

          <OverviewBookingConversion
            data={data.bookingConversion}
            formatNumber={formatNumber}
          />

          {/* 4 Action & Alert Widgets */}
          <OverviewActionWidgets
            tasks={data.tasks}
            topPartners={data.topPartners}
            activities={data.activities}
            alerts={data.alerts}
            onNavigateTab={onNavigateTab}
          />
        </>
      )}
    </section>
  );
};
export default OverviewPanel;
