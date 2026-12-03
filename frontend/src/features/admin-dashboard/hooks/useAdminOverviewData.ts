import { useCallback, useEffect, useState } from 'react';
import { adminStatsApi } from '../api/adminStatsApi';
import type { AdminStats, BookingConversionMetrics, PhotographerOverviewMetrics, ShopsOverviewMetrics } from '../types';

export interface OverviewChartPoint {
  day: string;
  label?: string;
  fullLabel?: string;
  bookings: number;
  gmv?: number;
  gmvMillions: number;
}

export interface ServiceShareItem {
  id: string;
  name: string;
  count: number;
  percentage: number;
  color: string;
}

export interface PartnerRanking {
  rank: number;
  name: string;
  bookings: number;
  avatar: string;
}

export interface PendingTaskItem {
  id: string;
  title: string;
  count: number;
  tab: string;
  variant: 'red' | 'amber';
}

export interface ActivityFeedItem {
  id: string;
  type: 'booking' | 'product' | 'refund' | 'verification' | 'dispute';
  actor: string;
  action: string;
  timeAgo: string;
}

export interface SystemAlertItem {
  id: string;
  title: string;
  count: number;
  severity: 'warning' | 'critical';
}

export interface AdminOverviewData {
  lastUpdated: string;
  kpis: {
    totalBookings: { value: number; growth: number };
    gmv: { value: number; growth: number };
    activePartners: { value: number; growth: number };
    pendingApprovals: {
      total: number;
      growth: number;
      partners: number;
      products: number;
      combos: number;
    };
    pendingRefunds: { value: number; growth: number };
    openDisputes: { value: number; growth: number };
  };
  chart: {
    period: 'day' | 'week' | 'month';
    periodLabel?: string;
    summaryBookings: number;
    summaryGmv: number;
    bookingGrowthPct?: number;
    gmvGrowthPct?: number;
    points: OverviewChartPoint[];
  };
  services: {
    total: number;
    items: ServiceShareItem[];
  };
  tasks: PendingTaskItem[];
  topPartners: PartnerRanking[];
  activities: ActivityFeedItem[];
  alerts: {
    warnings: SystemAlertItem[];
    critical: SystemAlertItem[];
  };
  bookingConversion: BookingConversionMetrics;
  shopsOverview: ShopsOverviewMetrics;
  photographersOverview: PhotographerOverviewMetrics;
}

const OVERVIEW_CACHE_TTL_MS = 60_000;
const overviewCache = new Map<string, { data: AdminOverviewData; loadedAt: number }>();

export function useAdminOverviewData() {
  const now = new Date();
  const initialMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('day');
  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const cached = overviewCache.get(`day:${initialMonth}`);
  const [isLoading, setIsLoading] = useState(!cached);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<AdminOverviewData | null>(cached?.data ?? null);

  const fetchOverview = useCallback(async (force = false) => {
    const cacheKey = `${period}:${selectedMonth}`;
    const cachedResult = overviewCache.get(cacheKey);
    if (!force && cachedResult && Date.now() - cachedResult.loadedAt < OVERVIEW_CACHE_TTL_MS) {
      setData(cachedResult.data);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const [backendStats, bookingConversion, shopsOverview, photographersOverview]: [
        AdminStats,
        BookingConversionMetrics,
        ShopsOverviewMetrics,
        PhotographerOverviewMetrics,
      ] = await Promise.all([
        adminStatsApi.get(period, selectedMonth),
        adminStatsApi.getBookingConversion(period, selectedMonth),
        adminStatsApi.getShopsOverview(),
        adminStatsApi.getPhotographersOverview(),
      ]);
      const totalBookingsCount = backendStats.bookings?.total ?? 0;
      const totalRevenue = backendStats.revenue?.total ?? 0;
      const totalPartners =
        (backendStats.shops?.total ?? 0) + (backendStats.photographers?.total ?? 0);

      const now = new Date();
      const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')} - ${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;

      const pendingVerifsCount = backendStats.operational?.pendingVerifications ?? 0;
      const openDisputesCount = backendStats.operational?.openDisputes ?? 0;

      const kpis = backendStats.kpis ?? {
        totalBookings: { value: totalBookingsCount, growth: 0 },
        gmv: { value: totalRevenue, growth: 0 },
        activePartners: { value: totalPartners, growth: 0 },
        pendingApprovals: {
          total: pendingVerifsCount,
          growth: 0,
          partners: pendingVerifsCount,
          products: 0,
          combos: 0,
        },
        pendingRefunds: { value: 0, growth: 0 },
        openDisputes: { value: openDisputesCount, growth: 0 },
      };

      const chartPoints =
        backendStats.chart?.points && backendStats.chart.points.length > 0
          ? backendStats.chart.points
          : [];

      const services = backendStats.services ?? {
        total: totalBookingsCount,
        items: [
          { id: 'rental', name: 'Thuê áo dài', count: 0, percentage: 0, color: '#4A121A' },
          { id: 'photo', name: 'Chụp ảnh', count: 0, percentage: 0, color: '#E06D75' },
          { id: 'combo', name: 'Combo trọn gói', count: 0, percentage: 0, color: '#F4A6AC' },
          { id: 'other', name: 'Dịch vụ khác', count: 0, percentage: 0, color: '#D1D5DB' },
        ],
      };

      const tasks = backendStats.tasks ?? [];
      const topPartners = backendStats.topPartners ?? [];
      const activities = backendStats.activities ?? [];
      const alerts = backendStats.alerts ?? {
        warnings: [],
        critical: [],
      };

      const nextData: AdminOverviewData = {
        lastUpdated: timeStr,
        kpis,
        chart: {
          period,
          periodLabel: backendStats.chart?.periodLabel,
          summaryBookings: backendStats.chart?.summaryBookings ?? totalBookingsCount,
          summaryGmv: backendStats.chart?.summaryGmv ?? totalRevenue,
          bookingGrowthPct: backendStats.chart?.bookingGrowthPct ?? kpis.totalBookings.growth,
          gmvGrowthPct: backendStats.chart?.gmvGrowthPct ?? kpis.gmv.growth,
          points: chartPoints,
        },
        services,
        tasks,
        topPartners,
        activities,
        alerts,
        bookingConversion,
        shopsOverview,
        photographersOverview,
      };
      overviewCache.set(cacheKey, { data: nextData, loadedAt: Date.now() });
      setData(nextData);
    } catch (err: any) {
      console.error('[useAdminOverviewData] Error fetching:', err);
      setError(err?.message || 'Không thể tải số liệu tổng quan');
    } finally {
      setIsLoading(false);
    }
  }, [period, selectedMonth]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  return {
    data,
    isLoading,
    error,
    period,
    setPeriod,
    selectedMonth,
    setSelectedMonth,
    refresh: () => fetchOverview(true),
  };
}
