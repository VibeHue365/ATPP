import React, { useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { type Href, router, useLocalSearchParams } from 'expo-router';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ProductCard } from '@/components/product/ProductCard';
import { AppButton } from '@/components/ui/AppButton';
import { AppModal } from '@/components/ui/AppModal';
import { BrandHeader } from '@/components/ui/BrandHeader';
import { EmptyState, ErrorState } from '@/components/ui/ScreenState';
import { ProductGridSkeleton } from '@/components/ui/SkeletonCard';
import { Colors, FontFamily, Shadow } from '@/constants/theme';
import { useProductCategories, useProducts } from '@/hooks/useProducts';
import type { ProductFilters } from '@/types/product';
import { useAuth } from '@/contexts/AuthContext';
import {
  DESTINATION_CITIES,
  findDestinationByText,
  useDestination,
} from '@/contexts/DestinationContext';
import {
  getCategoryIconName,
  resolveDisplayCategories,
} from '@/utils/productLabels';

const locations = [
  { label: 'Tất cả khu vực', value: '', code: '' },
  ...DESTINATION_CITIES.map((city) => ({
    label: city.shortName,
    value: city.filterValue,
    code: city.code,
  })),
];

const sizes = [
  { label: 'Đủ size', value: '' },
  { label: 'Size S', value: 'S' },
  { label: 'Size M', value: 'M' },
  { label: 'Size L', value: 'L' },
  { label: 'Size XL', value: 'XL' },
];

const COLOR_OPTIONS: Array<{ label: string; value: string; hex?: string; border?: string }> = [
  { label: 'Tất cả màu', value: '' },
  { label: 'Đỏ', value: 'RED', hex: '#BA0049' },
  { label: 'Hồng', value: 'PINK', hex: '#F472B6' },
  { label: 'Trắng', value: 'WHITE', hex: '#FFFFFF', border: '#D1D5DB' },
  { label: 'Vàng', value: 'GOLD', hex: '#D97706' },
  { label: 'Xanh lam', value: 'BLUE', hex: '#2563EB' },
  { label: 'Xanh ngọc', value: 'GREEN', hex: '#059669' },
  { label: 'Tím', value: 'PURPLE', hex: '#7C3AED' },
  { label: 'Nâu', value: 'BROWN', hex: '#5A2E2E' },
  { label: 'Đen', value: 'BLACK', hex: '#1F2937' },
];

const MATERIAL_OPTIONS = [
  { label: 'Tất cả chất liệu', value: '' },
  { label: 'Lụa', value: 'Lụa' },
  { label: 'Gấm', value: 'Gấm' },
  { label: 'Nhung', value: 'Nhung' },
  { label: 'Voan', value: 'Voan' },
  { label: 'Ren', value: 'Ren' },
];

const PRICE_OPTIONS: Array<{ label: string; value: number | undefined }> = [
  { label: 'Tất cả mức giá', value: undefined },
  { label: 'Dưới 300k', value: 300_000 },
  { label: 'Dưới 500k', value: 500_000 },
  { label: 'Dưới 800k', value: 800_000 },
  { label: 'Dưới 1.5 triệu', value: 1_500_000 },
];

const RATING_OPTIONS: Array<{ label: string; value: number | undefined }> = [
  { label: 'Tất cả', value: undefined },
  { label: 'Từ 4.0 ★', value: 4 },
  { label: 'Từ 4.5 ★', value: 4.5 },
];

type SortMode = 'recommended' | 'newest' | 'rating_desc' | 'price_asc' | 'price_desc';

const publicSorts: Array<{ label: string; value: Exclude<ProductFilters['sort'], undefined> }> = [
  { label: 'Mới nhất', value: 'newest' },
  { label: 'Đánh giá cao', value: 'rating_desc' },
  { label: 'Giá thấp → cao', value: 'price_asc' },
  { label: 'Giá cao → thấp', value: 'price_desc' },
];

const memberSorts = [{ label: 'Gợi ý cho bạn', value: 'recommended' as const }, ...publicSorts];

export default function RentalsScreen() {
  const params = useLocalSearchParams<{ search?: string; categoryId?: string }>();
  const { isAuthenticated } = useAuth();
  const { destination, selectionVersion, selectDestination } = useDestination();
  const [draft, setDraft] = useState(params.search ?? '');
  const [search, setSearch] = useState(params.search ?? '');
  const [selectedCategoryId, setSelectedCategoryId] = useState(params.categoryId ?? '');
  const [selectedLocation, setSelectedLocation] = useState(destination.filterValue);
  const [selectedSize, setSelectedSize] = useState('');
  const [selectedColor, setSelectedColor] = useState('');
  const [selectedMaterial, setSelectedMaterial] = useState('');
  const [maxPrice, setMaxPrice] = useState<number | undefined>();
  const [minRating, setMinRating] = useState<number | undefined>();
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('recommended');
  const [page, setPage] = useState(1);
  const [refreshing, setRefreshing] = useState(false);

  const { categories: apiCategories, reload: reloadCategories } = useProductCategories();

  useEffect(() => {
    if (typeof params.search === 'string') {
      setDraft(params.search);
      setSearch(params.search);
      setPage(1);
    }
  }, [params.search]);

  useEffect(() => {
    if (typeof params.categoryId === 'string') {
      setSelectedCategoryId(params.categoryId);
      setPage(1);
    }
  }, [params.categoryId]);

  // Keep KHU VỰC synced with the global Header destination whenever it initializes or changes
  useEffect(() => {
    setSelectedLocation(destination.filterValue);
    setPage(1);
  }, [destination.code, destination.filterValue, selectionVersion]);

  const sorts: Array<{ label: string; value: SortMode }> = isAuthenticated
    ? memberSorts
    : publicSorts;
  const effectiveSort: SortMode =
    !isAuthenticated && sortMode === 'recommended' ? 'newest' : sortMode;
  // Backend /products/personalized does not support minRating or materials; fall back to /products when used
  const hasServerOnlyFilters = Boolean(minRating || selectedMaterial);
  const personalized = isAuthenticated && effectiveSort === 'recommended' && !hasServerOnlyFilters;
  const resolvedSort: ProductFilters['sort'] =
    effectiveSort === 'recommended' ? 'newest' : (effectiveSort as ProductFilters['sort']);

  const filters: ProductFilters = {
    search: search || undefined,
    categoryId: selectedCategoryId || undefined,
    providerLocation: selectedLocation || undefined,
    sizes: selectedSize ? [selectedSize] : undefined,
    colors: selectedColor ? [selectedColor] : undefined,
    materials: selectedMaterial ? [selectedMaterial] : undefined,
    maxPrice,
    minRating,
    sort: personalized ? undefined : resolvedSort,
    page,
    limit: 10,
  };

  const { products, loading, error, total, totalPages, reload } = useProducts(
    filters,
    personalized
  );

  const categoryTabs = useMemo(() => {
    const dbCategories = resolveDisplayCategories(apiCategories, products);
    return [
      { id: '', label: 'Tất cả mẫu', icon: 'sparkles-outline' as const },
      ...dbCategories.map((cat) => ({
        id: cat.id,
        label: cat.name,
        icon: getCategoryIconName(cat.slug || cat.name),
      })),
    ];
  }, [apiCategories, products]);

  const activeCity = useMemo(
    () => findDestinationByText(selectedLocation),
    [selectedLocation],
  );

  const change = (fn: () => void) => {
    setPage(1);
    fn();
  };

  const advancedFilterCount =
    (selectedColor ? 1 : 0) +
    (selectedMaterial ? 1 : 0) +
    (maxPrice !== undefined ? 1 : 0) +
    (minRating !== undefined ? 1 : 0);

  const hasActiveFilters = Boolean(
    search || selectedCategoryId || selectedLocation || selectedSize || advancedFilterCount > 0
  );

  const handleResetFilters = () => {
    setDraft('');
    setSearch('');
    setSelectedCategoryId('');
    setSelectedLocation('');
    setSelectedSize('');
    setSelectedColor('');
    setSelectedMaterial('');
    setMaxPrice(undefined);
    setMinRating(undefined);
    setPage(1);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([reload(), reloadCategories(true)]);
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.headerWrap}>
        <BrandHeader />
      </View>

      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={Colors.primary}
            colors={[Colors.primary]}
          />
        }
      >
        {/* Compact Listing Search & Utility Bar (keeps product grid immediately visible above the fold) */}
        <View style={styles.compactTopBar}>
          <View style={styles.compactTitleRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.compactTitle}>Thuê Cổ Phục & Áo Dài</Text>
              <Text style={styles.compactSubtitle} numberOfLines={1}>
                {activeCity
                  ? `Nhà may xác minh tại ${activeCity.name} · 100% Escrow`
                  : 'Nhà may xác minh trên toàn quốc · 100% Escrow'}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Danh bạ cửa hàng"
              onPress={() => router.push('/stores' as Href)}
              style={styles.storesShortcutPill}
            >
              <Ionicons name="storefront-outline" size={14} color={Colors.primary} />
              <Text style={styles.storesShortcutText}>Tiệm gần bạn</Text>
            </Pressable>
          </View>

          <View style={styles.searchRow}>
            <View style={styles.searchInputWrap}>
              <Ionicons name="search" size={18} color={Colors.primary} />
              <TextInput
                value={draft}
                onChangeText={setDraft}
                onSubmitEditing={() => change(() => setSearch(draft.trim()))}
                placeholder="Tìm Nhật Bình, Ngũ Thân, lụa tơ tằm..."
                placeholderTextColor="#665B60"
                style={styles.searchInput}
                returnKeyType="search"
              />
              {draft.length > 0 && (
                <Pressable
                  onPress={() => {
                    setDraft('');
                    if (search) change(() => setSearch(''));
                  }}
                >
                  <Ionicons name="close-circle" size={18} color="#8F8E8E" />
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tìm áo dài bằng hình ảnh"
                hitSlop={6}
                onPress={() => router.push('/visual-search' as Href)}
                style={styles.cameraButton}
              >
                <Ionicons name="camera-outline" size={17} color={Colors.primary} />
              </Pressable>
            </View>
            <Pressable
              style={styles.searchBtn}
              onPress={() => change(() => setSearch(draft.trim()))}
            >
              <Text style={styles.searchBtnText}>Tìm</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Bộ lọc nâng cao"
              style={[
                styles.advancedFilterBtn,
                advancedFilterCount > 0 && styles.advancedFilterBtnActive,
              ]}
              onPress={() => setFilterOpen(true)}
            >
              <Ionicons
                name="options-outline"
                size={18}
                color={advancedFilterCount > 0 ? '#FFFFFF' : Colors.primary}
              />
              <Text
                style={[
                  styles.advancedFilterText,
                  advancedFilterCount > 0 && { color: '#FFFFFF' },
                ]}
              >
                {advancedFilterCount > 0 ? `Lọc (${advancedFilterCount})` : 'Lọc'}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Category Tabs (Live DB Categories) */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {categoryTabs.map((item) => {
            const active = selectedCategoryId === item.id;
            return (
              <Pressable
                key={item.id || 'all'}
                onPress={() => change(() => setSelectedCategoryId(item.id))}
                style={[styles.categoryChip, active && styles.categoryChipActive]}
              >
                <Ionicons
                  name={item.icon}
                  size={15}
                  color={active ? '#FFFFFF' : Colors.primary}
                />
                <Text
                  style={[styles.categoryChipText, active && styles.categoryChipTextActive]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Filter Bar: Area + Size */}
        <View style={styles.filterPanel}>
          <View style={styles.filterGroup}>
            <Text style={styles.filterGroupLabel}>KHU VỰC:</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.inlinePills}
            >
              {locations.map((loc) => {
                const active = selectedLocation === loc.value;
                return (
                  <Pressable
                    key={loc.label}
                    onPress={() => {
                      if (loc.code) {
                        selectDestination(loc.code);
                      }
                      change(() => setSelectedLocation(loc.value));
                    }}
                    style={[styles.miniPill, active && styles.miniPillActive]}
                  >
                    <Text style={[styles.miniPillText, active && styles.miniPillTextActive]}>
                      {loc.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>

          <View style={styles.filterGroup}>
            <Text style={styles.filterGroupLabel}>KÍCH CỠ:</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.inlinePills}
            >
              {sizes.map((sz) => {
                const active = selectedSize === sz.value;
                return (
                  <Pressable
                    key={sz.label}
                    onPress={() => change(() => setSelectedSize(sz.value))}
                    style={[styles.miniPill, active && styles.miniPillActive]}
                  >
                    <Text style={[styles.miniPillText, active && styles.miniPillTextActive]}>
                      {sz.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        </View>

        {/* Results Count & Sort Selector */}
        <View style={styles.listHeader}>
          <View style={{ flex: 1 }}>
            <Text style={styles.resultCountText}>
              {total} mẫu trang phục sẵn sàng
            </Text>
            {personalized && (
              <Text style={styles.personalizedHint}>
                ✨ Được cá nhân hóa theo gu thẩm mỹ của bạn
              </Text>
            )}
          </View>

          {hasActiveFilters && (
            <Pressable style={styles.resetPill} onPress={handleResetFilters}>
              <Ionicons name="refresh" size={13} color={Colors.primary} />
              <Text style={styles.resetPillText}>Xóa lọc</Text>
            </Pressable>
          )}
        </View>

        {/* Sort Chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.sortScroll}
        >
          {sorts.map((sItem) => {
            const active = effectiveSort === sItem.value;
            return (
              <Pressable
                key={sItem.value}
                onPress={() => change(() => setSortMode(sItem.value))}
                style={[styles.sortChip, active && styles.sortChipActive]}
              >
                <Text style={[styles.sortChipText, active && styles.sortChipTextActive]}>
                  {sItem.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Product Grid */}
        {loading ? (
          <ProductGridSkeleton count={4} />
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : products.length === 0 ? (
          <EmptyState
            title={
              selectedLocation
                ? `Chưa có mẫu phù hợp tại ${activeCity?.shortName || selectedLocation}`
                : 'Chưa tìm thấy mẫu phù hợp'
            }
            message={
              selectedLocation
                ? 'Bạn có thể xem tất cả mẫu trên toàn quốc hoặc thử đổi danh mục, kích cỡ.'
                : 'Bạn hãy thử đổi từ khóa tìm kiếm hoặc chọn kích cỡ, khu vực khác.'
            }
            actionLabel={selectedLocation ? 'Xem tất cả khu vực' : undefined}
            onAction={
              selectedLocation ? () => change(() => setSelectedLocation('')) : undefined
            }
          />
        ) : (
          <View style={styles.grid}>
            {products.map((product) => (
              <ProductCard key={product._id} product={product} />
            ))}
          </View>
        )}

        {/* Pagination */}
        {!loading && totalPages > 1 && (
          <View style={styles.pagination}>
            <Pressable
              disabled={page === 1}
              onPress={() => setPage((v) => Math.max(1, v - 1))}
              style={[styles.pageButton, page === 1 && styles.disabled]}
            >
              <Ionicons name="chevron-back" size={18} color={Colors.primary} />
            </Pressable>
            <View style={styles.pageIndicator}>
              <Text style={styles.pageText}>
                Trang {page} / {totalPages}
              </Text>
            </View>
            <Pressable
              disabled={page === totalPages}
              onPress={() => setPage((v) => Math.min(totalPages, v + 1))}
              style={[styles.pageButton, page === totalPages && styles.disabled]}
            >
              <Ionicons name="chevron-forward" size={18} color={Colors.primary} />
            </Pressable>
          </View>
        )}
      </ScrollView>

      {/* Advanced Filters Modal (Color, Material, Max Price, Min Rating) */}
      <AppModal
        visible={filterOpen}
        title="Bộ lọc Áo dài & Cổ phục"
        onClose={() => setFilterOpen(false)}
      >
        <ScrollView showsVerticalScrollIndicator={false}>
          <Text style={styles.modalFilterTitle}>Màu sắc trang phục</Text>
          <View style={styles.modalChipsWrap}>
            {COLOR_OPTIONS.map((opt) => {
              const active = selectedColor === opt.value;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() => change(() => setSelectedColor(opt.value))}
                  style={[styles.modalChip, active && styles.modalChipActive]}
                >
                  {opt.hex ? (
                    <View
                      style={[
                        styles.colorDot,
                        { backgroundColor: opt.hex },
                        opt.border ? { borderWidth: 1, borderColor: opt.border } : null,
                      ]}
                    />
                  ) : null}
                  <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.modalFilterTitle}>Chất liệu vải</Text>
          <View style={styles.modalChipsWrap}>
            {MATERIAL_OPTIONS.map((opt) => {
              const active = selectedMaterial === opt.value;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() => change(() => setSelectedMaterial(opt.value))}
                  style={[styles.modalChip, active && styles.modalChipActive]}
                >
                  <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.modalFilterTitle}>Giá thuê tối đa / ngày</Text>
          <View style={styles.modalChipsWrap}>
            {PRICE_OPTIONS.map((opt) => {
              const active = maxPrice === opt.value;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() => change(() => setMaxPrice(opt.value))}
                  style={[styles.modalChip, active && styles.modalChipActive]}
                >
                  <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.modalFilterTitle}>Điểm đánh giá</Text>
          <View style={styles.modalChipsWrap}>
            {RATING_OPTIONS.map((opt) => {
              const active = minRating === opt.value;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() => change(() => setMinRating(opt.value))}
                  style={[styles.modalChip, active && styles.modalChipActive]}
                >
                  <Text style={[styles.modalChipText, active && styles.modalChipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.modalActions}>
            <AppButton
              title="Đặt lại mặc định"
              variant="secondary"
              onPress={() => {
                handleResetFilters();
              }}
            />
            <AppButton
              title={`Áp dụng (${total} mẫu)`}
              onPress={() => setFilterOpen(false)}
            />
          </View>
        </ScrollView>
      </AppModal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  headerWrap: {
    paddingHorizontal: 16,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EFECEB',
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 104,
    gap: 10,
  },
  compactTopBar: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 12,
    borderWidth: 1,
    borderColor: '#EFECEB',
    gap: 10,
    ...Shadow,
  },
  compactTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  compactTitle: {
    fontFamily: FontFamily.displayBold,
    fontSize: 18,
    color: '#1B1C1C',
  },
  compactSubtitle: {
    fontFamily: FontFamily.body,
    fontSize: 11.5,
    color: '#665B60',
    marginTop: 2,
  },
  storesShortcutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#FFF0F5',
    borderWidth: 1,
    borderColor: '#F3C4D5',
  },
  storesShortcutText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11,
    color: Colors.primary,
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 16,
    borderWidth: 1,
    borderColor: '#FFD9DE',
    gap: 10,
    ...Shadow,
  },
  heroBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  heroTagPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFF0F3',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  heroTagText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    color: Colors.primary,
    letterSpacing: 0.6,
  },
  escrowTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  escrowTagText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    color: '#059669',
  },
  heroTitle: {
    fontFamily: FontFamily.display,
    fontSize: 25,
    lineHeight: 32,
    color: '#1B1C1C',
  },
  heroSubtitle: {
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    lineHeight: 19,
    color: '#5F5E5E',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
  },
  searchInputWrap: {
    flex: 1,
    height: 46,
    backgroundColor: '#F5F3F3',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontFamily: FontFamily.body,
    fontSize: 13,
    color: '#1B1C1C',
  },
  cameraButton: {
    width: 30,
    height: 30,
    borderRadius: 99,
    backgroundColor: Colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtn: {
    height: 46,
    paddingHorizontal: 18,
    borderRadius: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#FFFFFF',
  },
  chipsScroll: {
    gap: 8,
    paddingRight: 8,
  },
  categoryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFECEB',
  },
  categoryChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  categoryChipText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12.5,
    color: '#1B1C1C',
  },
  categoryChipTextActive: {
    color: '#FFFFFF',
  },
  filterPanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: '#EFECEB',
    gap: 8,
  },
  filterGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  filterGroupLabel: {
    width: 64,
    fontFamily: FontFamily.bodyBold,
    fontSize: 11,
    color: '#665B60',
  },
  inlinePills: {
    gap: 6,
    paddingRight: 8,
  },
  miniPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#F5F3F3',
  },
  miniPillActive: {
    backgroundColor: '#FFF0F3',
    borderWidth: 1,
    borderColor: Colors.primary,
  },
  miniPillText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11.5,
    color: '#5F5E5E',
  },
  miniPillTextActive: {
    color: Colors.primary,
    fontFamily: FontFamily.bodyBold,
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
  },
  resultCountText: {
    fontFamily: FontFamily.display,
    fontSize: 19,
    color: '#1B1C1C',
  },
  personalizedHint: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11.5,
    color: Colors.primary,
    marginTop: 2,
  },
  resetPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#FFF0F3',
  },
  resetPillText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11,
    color: Colors.primary,
  },
  sortScroll: {
    gap: 8,
    paddingRight: 8,
    marginTop: -4,
  },
  sortChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFECEB',
  },
  sortChipActive: {
    borderColor: Colors.primary,
    backgroundColor: '#FFF0F3',
  },
  sortChipText: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11.5,
    color: '#5F5E5E',
  },
  sortChipTextActive: {
    fontFamily: FontFamily.bodyBold,
    color: Colors.primary,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 14,
  },
  pagination: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 14,
    marginTop: 12,
  },
  pageButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFECEB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pageIndicator: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#FFF0F3',
  },
  pageText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: Colors.primary,
  },
  disabled: {
    opacity: 0.35,
  },
  advancedFilterBtn: {
    height: 46,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: '#FFF0F3',
    borderWidth: 1,
    borderColor: '#FFD9E2',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  advancedFilterBtnActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  advancedFilterText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: Colors.primary,
  },
  modalFilterTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#1B1C1C',
    marginTop: 14,
    marginBottom: 8,
  },
  modalChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  modalChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: '#F5F3F3',
    borderWidth: 1,
    borderColor: '#EFECEB',
  },
  modalChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  modalChipText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12,
    color: '#1B1C1C',
  },
  modalChipTextActive: {
    color: '#FFFFFF',
  },
  colorDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  modalActions: {
    gap: 10,
    marginTop: 22,
    paddingBottom: 8,
  },
});
