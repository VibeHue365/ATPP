import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppModal } from '@/components/ui/AppModal';
import { FontFamily } from '@/constants/theme';
import {
  DEFAULT_PROVIDER_ORDER_FILTERS,
  PROVIDER_ATTENTION_OPTIONS,
  PROVIDER_SERVICE_TYPE_OPTIONS,
  PROVIDER_SORT_OPTIONS,
  PROVIDER_TIME_RANGE_OPTIONS,
  filterAndSortProviderOrders,
  type ProviderAdvancedOrderFilters,
} from '@/utils/providerOrderFilters';
import type { OrderFilterKey } from '@/utils/rentalState';

interface ProviderOrderFilterModalProps {
  visible: boolean;
  orders: any[];
  activeTab: OrderFilterKey;
  searchQuery: string;
  filters: ProviderAdvancedOrderFilters;
  onApply: (next: ProviderAdvancedOrderFilters) => void;
  onClose: () => void;
}

export function ProviderOrderFilterModal({
  visible,
  orders,
  activeTab,
  searchQuery,
  filters,
  onApply,
  onClose,
}: ProviderOrderFilterModalProps) {
  const [draft, setDraft] = useState<ProviderAdvancedOrderFilters>(filters);

  useEffect(() => {
    if (visible) {
      setDraft(filters);
    }
  }, [visible, filters]);

  const previewCount = useMemo(
    () =>
      filterAndSortProviderOrders(orders, {
        activeTab,
        searchQuery,
        advanced: draft,
      }).length,
    [orders, activeTab, searchQuery, draft],
  );

  const handleReset = () => {
    setDraft(DEFAULT_PROVIDER_ORDER_FILTERS);
  };

  return (
    <AppModal
      visible={visible}
      title="Bộ lọc & Sắp xếp đơn"
      onClose={onClose}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* 1. Sort Order */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>SẮP XẾP THEO</Text>
          <View style={styles.chipWrap}>
            {PROVIDER_SORT_OPTIONS.map((opt) => {
              const active = draft.sortBy === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => setDraft((cur) => ({ ...cur, sortBy: opt.key }))}
                >
                  {active && (
                    <Ionicons name="checkmark-circle" size={14} color="#FFFFFF" />
                  )}
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* 2. Service Type */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>LOẠI DỊCH VỤ</Text>
          <View style={styles.chipWrap}>
            {PROVIDER_SERVICE_TYPE_OPTIONS.map((opt) => {
              const active = draft.serviceType === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    setDraft((cur) => ({ ...cur, serviceType: opt.key }))
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* 3. Time Range */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>THỜI GIAN LỊCH HẸN / TẠO ĐƠN</Text>
          <View style={styles.chipWrap}>
            {PROVIDER_TIME_RANGE_OPTIONS.map((opt) => {
              const active = draft.timeRange === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    setDraft((cur) => ({ ...cur, timeRange: opt.key }))
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* 4. Operational Attention Flags */}
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>TÌNH HUỐNG CẦN CHÚ Ý</Text>
          <View style={styles.chipWrap}>
            {PROVIDER_ATTENTION_OPTIONS.map((opt) => {
              const active = draft.attentionFilter === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    setDraft((cur) => ({ ...cur, attentionFilter: opt.key }))
                  }
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Pressable
          style={({ pressed }) => [styles.resetBtn, pressed && styles.pressed]}
          onPress={handleReset}
        >
          <Ionicons name="refresh-outline" size={16} color="#475569" />
          <Text style={styles.resetBtnText}>Đặt lại</Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.applyBtn, pressed && styles.pressed]}
          onPress={() => {
            onApply(draft);
            onClose();
          }}
        >
          <Text style={styles.applyBtnText}>Áp dụng ({previewCount} đơn)</Text>
        </Pressable>
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    gap: 16,
    paddingBottom: 14,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontFamily: FontFamily.bodyBold,
    color: '#64748B',
    letterSpacing: 0.6,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chipActive: {
    backgroundColor: '#8C1D40',
    borderColor: '#8C1D40',
  },
  chipText: {
    fontSize: 12.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#334155',
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontFamily: FontFamily.bodyBold,
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#ECEEF1',
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 16,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  resetBtnText: {
    fontSize: 13,
    fontFamily: FontFamily.bodySemiBold,
    color: '#475569',
  },
  applyBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#8C1D40',
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnText: {
    fontSize: 13.5,
    fontFamily: FontFamily.bodyBold,
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.82,
  },
});
