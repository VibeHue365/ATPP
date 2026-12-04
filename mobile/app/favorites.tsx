import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { type Href, router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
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
import {
  userApi,
  type FavoriteProductSummary,
  type FavoriteProviderSummary,
} from '@/apis/userApi';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { ListPagination } from '@/components/ui/ListPagination';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/ScreenState';
import { Colors, FontFamily, Shadow } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { getMediaUrl } from '@/utils/media';

type FavoriteKind = 'PRODUCT' | 'PHOTOGRAPHER' | 'SHOP';
type Saved =
  | {
      status: 'AVAILABLE';
      kind: 'PRODUCT';
      rawTargetType: 'PRODUCT' | 'PROVIDER' | 'PHOTOGRAPHER';
      targetId: string;
      isPublic: boolean;
      data: FavoriteProductSummary;
    }
  | {
      status: 'AVAILABLE';
      kind: 'PHOTOGRAPHER' | 'SHOP';
      rawTargetType: 'PRODUCT' | 'PROVIDER' | 'PHOTOGRAPHER';
      targetId: string;
      isPublic: boolean;
      data: FavoriteProviderSummary;
    }
  | {
      status: 'UNAVAILABLE';
      kind: FavoriteKind;
      rawTargetType: 'PRODUCT' | 'PROVIDER' | 'PHOTOGRAPHER';
      targetId: string;
    };
type Filter = 'ALL' | 'PRODUCT' | 'PHOTOGRAPHER' | 'SHOP';

export default function Screen() {
  return (
    <RequireAuth>
      <Favorites />
    </RequireAuth>
  );
}

function classifyProviderFavorite(item: FavoriteProviderSummary): 'PHOTOGRAPHER' | 'SHOP' {
  const target = String(item.targetType || '').toUpperCase();
  const caps = (item.capabilities ?? []).map((c) => String(c).toUpperCase());
  const hasPhoto = caps.includes('PHOTOGRAPHY');
  const hasRental = caps.includes('AODAI_RENTAL') || caps.includes('COSTUME_RENTAL');
  if (target === 'PHOTOGRAPHER' || (hasPhoto && !hasRental)) {
    return 'PHOTOGRAPHER';
  }
  return 'SHOP';
}

function Favorites() {
  const { toggleFavorite } = useAuth();
  const [items, setItems] = useState<Saved[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [page, setPage] = useState(1);
  const [nameSort, setNameSort] = useState(false);

  const load = useCallback(async (silent = false) => {
    silent ? setRefreshing(true) : setLoading(true);
    try {
      setError(null);
      const details = await userApi.favorites();
      const productSaved: Saved[] = (details?.products ?? []).map((prod) => {
        if (prod.missing) {
          return {
            status: 'UNAVAILABLE',
            kind: 'PRODUCT',
            rawTargetType: 'PRODUCT',
            targetId: String(prod._id),
          };
        }
        return {
          status: 'AVAILABLE',
          kind: 'PRODUCT',
          rawTargetType: 'PRODUCT',
          targetId: String(prod._id),
          isPublic: prod.isPublic !== false,
          data: prod,
        };
      });
      const providerSaved: Saved[] = (details?.providers ?? []).map((prov) => {
        const rawType =
          String(prov.targetType || '').toUpperCase() === 'PHOTOGRAPHER'
            ? 'PHOTOGRAPHER'
            : 'PROVIDER';
        const kind = classifyProviderFavorite(prov);
        if (prov.missing) {
          return {
            status: 'UNAVAILABLE',
            kind,
            rawTargetType: rawType,
            targetId: String(prov._id),
          };
        }
        return {
          status: 'AVAILABLE',
          kind,
          rawTargetType: rawType,
          targetId: String(prov._id),
          isPublic: prov.isPublic !== false,
          data: prov,
        };
      });
      setItems([...productSaved, ...providerSaved]);
    } catch {
      setError('Không thể tải bộ sưu tập yêu thích');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      return undefined;
    }, [load])
  );

  const filtered = useMemo(
    () =>
      items
        .filter((item) => {
          if (filter !== 'ALL' && item.kind !== filter) return false;
          const name = savedName(item);
          return !q || name.toLowerCase().includes(q.toLowerCase());
        })
        .sort((a, b) => (nameSort ? savedName(a).localeCompare(savedName(b), 'vi') : 0)),
    [items, filter, q, nameSort]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / 8));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * 8, safePage * 8);

  const remove = async (item: Saved) => {
    await toggleFavorite(item.rawTargetType as any, item.targetId);
    setItems((v) =>
      v.filter((saved) => !(saved.kind === item.kind && saved.targetId === item.targetId))
    );
  };

  if (loading) return <LoadingState label="Đang mở bộ sưu tập yêu thích..." />;

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.topBar}>
        <Pressable onPress={() => router.back()} style={s.round}>
          <Ionicons name="chevron-back" size={21} color="#1B1C1C" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.eyebrow}>TÀGO ARCHIVE</Text>
          <Text style={s.title}>
            Bộ sưu tập yêu thích <Text style={s.total}>({items.length})</Text>
          </Text>
        </View>
      </View>

      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void load(true)}
            tintColor={Colors.primary}
          />
        }
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}>
        <View style={s.search}>
          <Ionicons name="search-outline" size={18} color="#8F8E8E" />
          <TextInput
            value={q}
            onChangeText={(value) => {
              setQ(value);
              setPage(1);
            }}
            placeholder="Tìm trong danh sách đã lưu..."
            placeholderTextColor="#8F8E8E"
            style={s.input}
          />
          <Pressable
            onPress={() => {
              setNameSort((value) => !value);
              setPage(1);
            }}>
            <Ionicons
              name="swap-vertical-outline"
              size={18}
              color={nameSort ? Colors.primary : '#8F8E8E'}
            />
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
          {(
            [
              ['ALL', `Tất cả (${items.length})`],
              ['PRODUCT', `Cổ phục (${items.filter((v) => v.kind === 'PRODUCT').length})`],
              ['PHOTOGRAPHER', `Nhiếp ảnh (${items.filter((v) => v.kind === 'PHOTOGRAPHER').length})`],
              ['SHOP', `Cửa hàng (${items.filter((v) => v.kind === 'SHOP').length})`],
            ] as [Filter, string][]
          ).map(([key, label]) => (
            <Pressable
              key={key}
              onPress={() => {
                setFilter(key);
                setPage(1);
              }}
              style={[s.chip, filter === key && s.chipOn]}>
              <Text style={[s.chipText, filter === key && s.chipTextOn]}>{label}</Text>
            </Pressable>
          ))}
        </ScrollView>

        {error ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : visible.length === 0 ? (
          <EmptyState
            title="Bộ sưu tập chưa có mục nào"
            message="Hãy nhấn biểu tượng trái tim ở các mẫu cổ phục, tiệm áo dài hoặc nhiếp ảnh gia bạn ưng ý để lưu lại so sánh và đặt lịch."
          />
        ) : (
          <View style={s.grid}>
            {visible.map((item) => (
              <SavedCard
                key={`${item.kind}-${item.targetId}`}
                item={item}
                onRemove={() => void remove(item)}
              />
            ))}
          </View>
        )}

        <ListPagination page={safePage} totalPages={totalPages} onChange={setPage} />
        {filtered.length > 0 && (
          <Text style={s.footer}>
            Hiển thị {visible.length}/{filtered.length} mục đã lưu
          </Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SavedCard({ item, onRemove }: { item: Saved; onRemove: () => void }) {
  if (item.status === 'UNAVAILABLE') return <UnavailableCard item={item} onRemove={onRemove} />;
  const isProduct = item.kind === 'PRODUCT';
  const isShop = item.kind === 'SHOP';
  const name = isProduct
    ? (item.data.name ?? 'Áo dài TàGo')
    : (item.data.businessName ?? (isShop ? 'Tiệm Áo dài TàGo' : 'Studio TàGo'));
  const image = isProduct
    ? item.data.images?.[0]
    : (item.data.media?.coverUrl ?? item.data.media?.logoUrl ?? undefined);
  const price = isProduct ? (item.data.basePrice ?? 0) : 0;
  const href = isProduct
    ? `/product/${item.targetId}`
    : isShop
      ? `/store/${item.targetId}`
      : `/photographer/${item.targetId}`;

  return (
    <Pressable
      disabled={!item.isPublic}
      onPress={() => router.push(href as Href)}
      style={[s.card, !item.isPublic && { opacity: 0.72 }]}>
      <View>
        <Image source={getMediaUrl(image)} style={s.image} contentFit="cover" />
        <View style={s.badge}>
          <Text style={s.badgeText}>
            {!item.isPublic
              ? 'TẠM ẨN'
              : isProduct
                ? 'CỔ PHỤC'
                : isShop
                  ? 'CỬA HÀNG'
                  : 'NHIẾP ẢNH'}
          </Text>
        </View>
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          style={s.heart}>
          <Ionicons name="heart" size={19} color={Colors.primary} />
        </Pressable>
      </View>
      <View style={s.cardBody}>
        <Text style={s.place}>
          {isProduct ? 'TÀGO ATELIER' : isShop ? 'TIỆM CHÍNH HÃNG' : 'STUDIO CHÍNH HÃNG'}
        </Text>
        <Text numberOfLines={2} style={s.name}>
          {name}
        </Text>
        <Text style={s.meta}>
          {!item.isPublic
            ? 'Hiện tạm ẩn khỏi gian hàng'
            : isProduct
              ? item.data.materials?.slice(0, 2).join(', ') || 'Áo dài cao cấp'
              : `★ ${item.data.rating?.averageRating?.toFixed(1) ?? '5.0'} · ${item.data.city ?? 'Huế'}`}
        </Text>
        <View style={s.priceRow}>
          <Text style={s.price}>{isProduct ? money(price) : isShop ? 'Xem gian hàng' : 'Xem gói chụp'}</Text>
          {item.isPublic && <Text style={s.link}>Xem ngay ›</Text>}
        </View>
      </View>
    </Pressable>
  );
}

function UnavailableCard({
  item,
  onRemove,
}: {
  item: Extract<Saved, { status: 'UNAVAILABLE' }>;
  onRemove: () => void;
}) {
  const isProduct = item.kind === 'PRODUCT';
  const isShop = item.kind === 'SHOP';
  return (
    <View style={s.card}>
      <View style={s.unavailableImage}>
        <Ionicons name="alert-circle-outline" size={34} color="#8F8E8E" />
        <View style={s.badge}>
          <Text style={s.badgeText}>
            {isProduct ? 'CỔ PHỤC' : isShop ? 'CỬA HÀNG' : 'NHIẾP ẢNH'}
          </Text>
        </View>
      </View>
      <View style={s.cardBody}>
        <Text style={s.place}>KHÔNG CÒN KHẢ DỤNG</Text>
        <Text numberOfLines={2} style={s.name}>
          {isProduct
            ? 'Sản phẩm đã ngừng hiển thị'
            : isShop
              ? 'Cửa hàng đã ngừng hiển thị'
              : 'Studio đã ngừng hiển thị'}
        </Text>
        <Text style={s.meta}>Mục này không còn được công khai trên hệ thống.</Text>
        <Pressable onPress={onRemove} style={s.removeUnavailable}>
          <Ionicons name="trash-outline" size={14} color="#FFFFFF" />
          <Text style={s.removeUnavailableText}>Xóa khỏi yêu thích</Text>
        </Pressable>
      </View>
    </View>
  );
}

const money = (v: number) => new Intl.NumberFormat('vi-VN').format(v) + 'đ';
const savedName = (item: Saved) =>
  item.status === 'UNAVAILABLE'
    ? item.kind === 'PRODUCT'
      ? 'Sản phẩm không còn khả dụng'
      : 'Đối tác không còn khả dụng'
    : item.kind === 'PRODUCT'
      ? (item.data.name ?? '')
      : (item.data.businessName ?? '');

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FBF9F9' },
  topBar: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EFECEB',
  },
  round: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#FBF9F9',
    borderWidth: 1,
    borderColor: '#EFECEB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9,
    letterSpacing: 1.2,
    color: Colors.primary,
  },
  title: { fontFamily: FontFamily.display, fontSize: 21, color: '#1B1C1C' },
  total: { fontFamily: FontFamily.bodyBold, fontSize: 14, color: Colors.primary },
  content: { padding: 16, paddingBottom: 38, gap: 14 },
  search: {
    height: 46,
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 14,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 13,
    gap: 8,
    ...Shadow,
  },
  input: { flex: 1, fontFamily: FontFamily.body, fontSize: 12.5, color: '#1B1C1C' },
  filters: { flexDirection: 'row', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#EFECEB',
    backgroundColor: '#FFFFFF',
  },
  chipOn: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontFamily: FontFamily.bodySemiBold, fontSize: 11.5, color: '#5F5E5E' },
  chipTextOn: { color: Colors.white },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
  },
  card: {
    width: '48%',
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFECEB',
    ...Shadow,
  },
  image: { width: '100%', height: 180, backgroundColor: '#FFF0F3' },
  unavailableImage: {
    width: '100%',
    height: 180,
    backgroundColor: '#FFF0F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeUnavailable: {
    marginTop: 12,
    minHeight: 34,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  removeUnavailableText: { fontFamily: FontFamily.bodyBold, fontSize: 11, color: '#FFFFFF' },
  badge: {
    position: 'absolute',
    left: 10,
    top: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(27,28,28,0.75)',
  },
  badgeText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 8.5,
    letterSpacing: 0.5,
    color: '#FFFFFF',
  },
  heart: {
    position: 'absolute',
    right: 10,
    top: 10,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardBody: { padding: 12 },
  place: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 8.5,
    letterSpacing: 0.5,
    color: '#8F8E8E',
  },
  name: {
    fontFamily: FontFamily.display,
    fontSize: 15,
    lineHeight: 20,
    color: '#1B1C1C',
    marginTop: 4,
    minHeight: 40,
  },
  meta: { fontFamily: FontFamily.body, fontSize: 10.5, color: '#5F5E5E', marginTop: 4 },
  priceRow: {
    borderTopWidth: 1,
    borderTopColor: '#F5F3F3',
    marginTop: 10,
    paddingTop: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  price: { fontFamily: FontFamily.bodyBold, fontSize: 14, color: Colors.primary },
  link: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11,
    color: Colors.primary,
  },
  footer: { fontFamily: FontFamily.body, fontSize: 11, color: '#8F8E8E', textAlign: 'center' },
});
