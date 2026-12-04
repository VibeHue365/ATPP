import { useState } from 'react';
import { useAdminTransactions } from '../hooks/useAdminTransactions';
import { useAdminStats } from '../hooks/useAdminStats';
import { MetricCard, TransactionTable, RevenueLineChart } from './AdminAnalyticsShared';
import { formatCurrency } from '../utils/adminAnalyticsUtils';

import { AdminReloadButton } from '../../../pages/admin/components/AdminReloadButton';

export function RevenuePanel() {
  const [period, setPeriod] = useState<'week' | 'month' | 'year'>('month');
  const stats = useAdminStats(period);
  const transactions = useAdminTransactions();
  const total = stats.data?.revenue?.total ?? 0;
  const commission = stats.data?.revenue?.commission ?? 0;

  return (
    <section className="admin-dashboard-panel">
      <div className="admin-dashboard-panel__toolbar">
        <AdminReloadButton
          onClick={() => { void stats.refresh(); void transactions.refresh(); }}
          isLoading={stats.isLoading || transactions.loading}
        />
      </div>
      {(stats.error || transactions.error) && <p className="admin-dashboard-panel__error" role="alert">{stats.error || transactions.error}</p>}

      {stats.isLoading && !stats.data ? <p className='admin-dashboard-panel__loading'>Đang tải báo cáo doanh thu…</p> : <>

      <div className="admin-analytics-metrics admin-analytics-metrics--three">
        <MetricCard label="Doanh số ròng" value={formatCurrency(total)} detail="Thanh toán thành công trừ hoàn tiền" tone="burgundy" />
        <MetricCard label="Doanh thu hệ thống" value={formatCurrency(commission)} detail="Theo commission và phí trong settlement" tone="gold" />
        <MetricCard label="Còn lại sau phí" value={formatCurrency(Math.max(0, total - commission))} detail="Tham chiếu; đối soát payout theo settlement" tone="olive" />
      </div>

      <RevenueLineChart
        title="BIỂU ĐỒ TĂNG TRƯỞNG DOANH THU HỆ THỐNG (VNĐ)"
        period={period}
        onPeriodChange={setPeriod}
        growth={stats.data?.revenue?.growth ?? []}
      />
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
