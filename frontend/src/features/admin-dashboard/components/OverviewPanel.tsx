import React, { useMemo } from 'react';
import {
  AlertTriangle,
  Box,
  Camera,
  Calendar,
  CalendarRange,
  DollarSign,
  FileCheck,
  RefreshCw,
  RotateCcw,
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

  const dateRangeLabel = useMemo(() => {
    const [yearValue, monthValue] = selectedMonth.split('-').map(Number);
    if (!yearValue || !monthValue) return '';

    if (period === 'month') {
      return `01/01/${yearValue} - 31/12/${yearValue}`;
    }

    const month = String(monthValue).padStart(2, '0');
    const lastDay = new Date(yearValue, monthValue, 0).getDate();
    return `01/${month}/${yearValue} - ${lastDay}/${month}/${yearValue}`;
  }, [period, selectedMonth]);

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
          <div className="lume-daterange-picker" title="Khoảng thời gian thống kê">
            <CalendarRange size={15} color="#4A121A" />
            <span>{dateRangeLabel}</span>
          </div>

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

      {/* 9 compact KPI cards */}
      {data && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5">
            {/* 1. Tổng booking */}
            <OverviewKpiCard
              label="Tổng booking"
              value={formatNumber(data.kpis.totalBookings.value)}
              growth={data.kpis.totalBookings.growth}
              growthType="up-green"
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
              growth={data.kpis.gmv.growth}
              growthType="up-green"
              icon={DollarSign}
              iconBg="#FFFBEB"
              iconColor="#D97706"
              onClick={() => onNavigateTab?.('revenue')}
            />

            {/* 3. Đối tác hoạt động */}
            <OverviewKpiCard
              label="Đối tác hoạt động"
              value={formatNumber(data.kpis.activePartners.value)}
              growth={data.kpis.activePartners.growth}
              growthType="up-green"
              icon={Store}
              iconBg="#ECFDF5"
              iconColor="#059669"
              onClick={() => onNavigateTab?.('providers')}
            />

            {/* 4. Chờ phê duyệt */}
            <OverviewKpiCard
              label="Chờ phê duyệt"
              value={formatNumber(data.kpis.pendingApprovals.total)}
              growth={data.kpis.pendingApprovals.growth}
              growthType="up-red"
              // No month-over-month figure exists for a queue (the API always sent 0): show what it is instead.
              hideGrowth
              growthDesc="đang chờ Admin xử lý"
              breakdown={`${data.kpis.pendingApprovals.partners} hồ sơ đối tác · ${data.kpis.pendingApprovals.products} sản phẩm · ${data.kpis.pendingApprovals.combos} dịch vụ`}
              icon={FileCheck}
              iconBg="#FEF2F2"
              iconColor="#DC2626"
              onClick={() => onNavigateTab?.('verifications')}
            />

            {/* 5. Hoàn tiền chờ xử lý */}
            <OverviewKpiCard
              label="Hoàn tiền chờ xử lý"
              value={formatNumber(data.kpis.pendingRefunds.value)}
              growth={data.kpis.pendingRefunds.growth}
              growthType="up-green"
              hideGrowth
              growthDesc="yêu cầu hoàn tiền đang chờ"
              icon={RotateCcw}
              iconBg="#FEF2F2"
              iconColor="#DC2626"
              onClick={() => onNavigateTab?.('refunds')}
            />

            {/* 6. Tranh chấp đang mở */}
            <OverviewKpiCard
              label="Tranh chấp đang mở"
              value={formatNumber(data.kpis.openDisputes.value)}
              growth={data.kpis.openDisputes.growth}
              growthType="up-red"
              hideGrowth
              growthDesc="tranh chấp chưa giải quyết"
              icon={AlertTriangle}
              iconBg="#FEF2F2"
              iconColor="#DC2626"
              onClick={() => onNavigateTab?.('disputes')}
            />

            <OverviewKpiCard
              label="Cửa hàng hoạt động"
              value={formatNumber(data.shopsOverview.activeShops)}
              growth={0}
              growthType="up-green"
              growthDesc="Shop cho thuê áo dài"
              hideGrowth
              icon={Store}
              iconBg="#ECFDF5"
              iconColor="#059669"
              onClick={() => onNavigateTab?.('providers')}
            />

            <OverviewKpiCard
              label="Sản phẩm đang đăng"
              value={formatNumber(data.shopsOverview.listedProducts)}
              growth={0}
              growthType="up-green"
              growthDesc="Sản phẩm active"
              hideGrowth
              icon={Box}
              iconBg="#EFF6FF"
              iconColor="#2563EB"
              onClick={() => onNavigateTab?.('product-moderation')}
            />

            <OverviewKpiCard
              label="Photographer hoạt động"
              value={formatNumber(data.photographersOverview.totalPhotographers)}
              growth={0}
              growthType="up-green"
              growthDesc={`${formatNumber(data.photographersOverview.completedShoots)} buổi chụp hoàn thành`}
              hideGrowth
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
