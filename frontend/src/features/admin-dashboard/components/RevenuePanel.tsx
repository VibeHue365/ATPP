import { useMemo } from 'react';
import { useAdminTransactions } from '../hooks/useAdminTransactions';
import { useAdminStats } from '../hooks/useAdminStats';
import { MetricCard, TransactionTable } from './AdminAnalyticsShared';
import { OverviewComboChart } from './OverviewComboChart';
import { useAdminOverviewData } from '../hooks/useAdminOverviewData';
import './overviewFigmaTheme.css';
import { formatCurrency } from '../utils/adminAnalyticsUtils';

import { AdminReloadButton } from '../../../pages/admin/components/AdminReloadButton';

export function RevenuePanel() {
  const stats = useAdminStats('month');
  const overview = useAdminOverviewData();
  const transactions = useAdminTransactions();
  const total = stats.data?.revenue?.total ?? 0;
  const commission = stats.data?.revenue?.commission ?? 0;
  const partnerNet = Math.max(0, total - commission);
  const effectiveRate = total > 0 ? Number(((commission / total) * 100).toFixed(1)) : null;
  const partnerRate = effectiveRate != null ? Number((100 - effectiveRate).toFixed(1)) : null;
  const rate = total > 0 ? commission / total : 0;
  const points = overview.data?.chart.points ?? [];
  const commissionPoints = points.map((point) => {
    const value = Math.round((point.gmv ?? point.gmvMillions * 1_000_000) * rate);
    return { ...point, gmv: value, gmvMillions: value / 1_000_000 };
  });
  const monthOptions = useMemo(() => {
    if (overview.period === 'month') {
      const month = overview.selectedMonth.slice(5, 7);
      return Array.from({ length: 5 }, (_, index) => {
        const year = new Date().getFullYear() - index;
        return { value: `${year}-${month}`, label: `Năm ${year}` };
      });
    }
    return Array.from({ length: 60 }, (_, index) => {
      const date = new Date();
      date.setDate(1);
      date.setMonth(date.getMonth() - index);
      return { value: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`, label: `Tháng ${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}` };
    });
  }, [overview.period, overview.selectedMonth]);
  const chartProps = {
    period: overview.period, onPeriodChange: overview.setPeriod,
    periodLabel: overview.data?.chart.periodLabel,
    summaryBookings: 0, selectedMonth: overview.selectedMonth,
    onMonthChange: overview.setSelectedMonth, monthOptions,
  };

  return (
    <section className="admin-dashboard-panel">
      <div className="admin-dashboard-panel__toolbar">
        <AdminReloadButton
          onClick={() => { void stats.refresh(); void transactions.refresh(); void overview.refresh(); }}
          isLoading={stats.isLoading || transactions.loading || overview.isLoading}
        />
      </div>
      {(stats.error || transactions.error || overview.error) && <p className="admin-dashboard-panel__error" role="alert">{stats.error || transactions.error || overview.error}</p>}

      {stats.isLoading && !stats.data ? <p className='admin-dashboard-panel__loading'>Đang tải báo cáo doanh thu…</p> : <>

      <div className="admin-analytics-metrics admin-analytics-metrics--three">
        <MetricCard label="Tổng doanh số giao dịch" value={formatCurrency(total)} detail="Cập nhật tự động từ PayOS" tone="burgundy" />
        <MetricCard
          label="Doanh thu hệ thống (Hoa hồng)"
          value={formatCurrency(commission)}
          detail={effectiveRate != null ? `Tỷ lệ hoa hồng thực tế: ${effectiveRate}% tổng doanh số` : 'Khấu trừ theo chính sách hoa hồng hiện hành'}
          tone="gold"
        />
        <MetricCard
          label="Đối tác thực nhận"
          value={formatCurrency(partnerNet)}
          detail={partnerRate != null ? `Chiếm ${partnerRate}% tổng doanh số chi trả đối tác` : 'Doanh thu chi trả đối tác'}
          tone="olive"
        />
      </div>

      <OverviewComboChart {...chartProps} points={points}
        summaryGmv={overview.data?.chart.summaryGmv ?? 0}
        revenueOnly={{ title: 'Doanh số giao dịch', label: 'Doanh số', description: 'Giá trị giao dịch theo thời gian' }} />
      <OverviewComboChart {...chartProps} points={commissionPoints}
        summaryGmv={commissionPoints.reduce((sum, point) => sum + point.gmv, 0)}
        revenueOnly={{ title: 'Hoa hồng nền tảng', label: 'Hoa hồng ước tính', description: 'Ước tính theo tỷ lệ hoa hồng hiện hành' }} />
      <TransactionTable
        title="Lịch sử giao dịch thanh toán"
        items={transactions.data?.items ?? []}
        footer={
          <footer className="admin-analytics-pagination">
            <button type="button" disabled={transactions.page <= 1 || transactions.loading} onClick={() => transactions.setPage(transactions.page - 1)}>Trước</button>
            <span>Trang {transactions.page}/{transactions.data?.totalPages ?? 1}</span>
            <button type="button" disabled={transactions.page >= (transactions.data?.totalPages ?? 1) || transactions.loading} onClick={() => transactions.setPage(transactions.page + 1)}>Sau</button>
          </footer>
        }
      />
      </>}
    </section>
  );
}
