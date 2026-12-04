import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { reviewApi, type CustomerWrittenReview } from '@/apis/reviewApi';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { AppModal } from '@/components/ui/AppModal';
import { ListPagination } from '@/components/ui/ListPagination';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/ScreenState';
import { Colors, FontFamily, Shadow } from '@/constants/theme';
import { useToast } from '@/contexts/ToastContext';
import { useBookings } from '@/hooks/useBookings';
import type { Booking, BookingItem } from '@/types/booking';
import { getApiErrorMessage } from '@/utils/apiError';
import { bookingDate, formatDate, itemImage } from '@/utils/booking';
import { getMediaUrl } from '@/utils/media';

type Reviewable = { booking: Booking; item: BookingItem };
type Filter = 'ALL' | 'PHOTO' | 'PRODUCT';
type ReviewTab = 'PENDING' | 'SUBMITTED';

export default function Screen() {
  return (
    <RequireAuth>
      <Reviews />
    </RequireAuth>
  );
}

function Reviews() {
  const { items: bookings, loading, refreshing, error, reload } = useBookings();
  const { show } = useToast();
  const [tab, setTab] = useState<ReviewTab>('PENDING');
  const [submittedReviews, setSubmittedReviews] = useState<CustomerWrittenReview[]>([]);
  const [loadingSubmitted, setLoadingSubmitted] = useState(false);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Reviewable | null>(null);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);

  const loadSubmitted = useCallback(async () => {
    setLoadingSubmitted(true);
    try {
      const list = await reviewApi.mine();
      setSubmittedReviews(Array.isArray(list) ? list : []);
    } catch {
      // Keep current list on transient error
    } finally {
      setLoadingSubmitted(false);
    }
  }, []);

  useEffect(() => {
    void loadSubmitted();
  }, [loadSubmitted]);

  const handleRefresh = useCallback(async () => {
    await Promise.all([reload(), loadSubmitted()]);
  }, [reload, loadSubmitted]);

  const all = useMemo(
    () =>
      bookings
        .filter((b) => b.status === 'COMPLETED' || b.status === 'RETURNED')
        .flatMap((booking) => booking.items.map((item) => ({ booking, item }))),
    [bookings]
  );
  const pending = all.filter((v) => !v.item.isReviewed);
  const filteredPending = pending.filter((v) => {
    if (filter === 'PHOTO' && v.item.itemType !== 'PHOTOGRAPHY_PACKAGE') return false;
    if (filter === 'PRODUCT' && v.item.itemType !== 'PRODUCT') return false;
    return !q || reviewTitle(v.item).toLowerCase().includes(q.toLowerCase());
  });
  const filteredSubmitted = submittedReviews.filter((rev) => {
    if (filter === 'PHOTO' && rev.itemType !== 'PHOTOGRAPHY_PACKAGE') return false;
    if (filter === 'PRODUCT' && rev.itemType !== 'PRODUCT') return false;
    return (
      !q ||
      `${rev.itemName} ${rev.providerName} ${rev.comment}`
        .toLowerCase()
        .includes(q.toLowerCase())
    );
  });
  const activeCount = tab === 'PENDING' ? filteredPending.length : filteredSubmitted.length;
  const totalPages = Math.max(1, Math.ceil(activeCount / 8));
  const safePage = Math.min(page, totalPages);
  const visiblePending = filteredPending.slice((safePage - 1) * 8, safePage * 8);
  const visibleSubmitted = filteredSubmitted.slice((safePage - 1) * 8, safePage * 8);

  const submit = async () => {
    if (!selected || !comment.trim()) {
      show('Vui lòng nhập nội dung nhận xét trải nghiệm', 'error');
      return;
    }
    setSaving(true);
    try {
      const product = entityId(selected.item.productId);
      const pack = entityId(selected.item.photographyPackageId);
      await reviewApi.create({
        bookingId: selected.booking._id,
        bookingItemId: selected.item._id,
        rating,
        comment: comment.trim(),
        productId: product,
        photographyPackageId: pack,
      });
      setSelected(null);
      setComment('');
      setRating(5);
      await handleRefresh();
      show('Cảm ơn bạn đã gửi đánh giá dịch vụ!', 'success');
    } catch (e) {
      show(getApiErrorMessage(e, 'Gửi đánh giá thất bại'), 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <LoadingState label="Đang tải danh sách đánh giá..." />;

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.topBar}>
        <Pressable style={s.round} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={21} color="#1B1C1C" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.eyebrow}>TRẢI NGHIỆM KHÁCH HÀNG</Text>
          <Text style={s.title}>Đánh giá dịch vụ của tôi</Text>
        </View>
      </View>

      <ScrollView
        refreshControl={
          <RefreshControl
            refreshing={refreshing || loadingSubmitted}
            onRefresh={() => void handleRefresh()}
            tintColor={Colors.primary}
          />
        }
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}>
        <View style={s.tabBar}>
          <Pressable
            onPress={() => {
              setTab('PENDING');
              setPage(1);
            }}
            style={[s.tabBtn, tab === 'PENDING' && s.tabBtnOn]}>
            <Text style={[s.tabBtnText, tab === 'PENDING' && s.tabBtnTextOn]}>
              Chờ đánh giá ({pending.length})
            </Text>
          </Pressable>
          <Pressable
            onPress={() => {
              setTab('SUBMITTED');
              setPage(1);
            }}
            style={[s.tabBtn, tab === 'SUBMITTED' && s.tabBtnOn]}>
            <Text style={[s.tabBtnText, tab === 'SUBMITTED' && s.tabBtnTextOn]}>
              Đã đánh giá ({submittedReviews.length})
            </Text>
          </Pressable>
        </View>

        <View style={s.search}>
          <Ionicons name="search-outline" size={18} color="#8F8E8E" />
          <TextInput
            value={q}
            onChangeText={(value) => {
              setQ(value);
              setPage(1);
            }}
            placeholder="Tìm dịch vụ đã trải nghiệm..."
            placeholderTextColor="#8F8E8E"
            style={s.input}
          />
        </View>

        <View style={s.filters}>
          {(
            [
              ['ALL', 'Tất cả'],
              ['PRODUCT', 'Thuê cổ phục'],
              ['PHOTO', 'Gói chụp ảnh'],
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
        </View>

        {error ? (
          <ErrorState message={error} onRetry={() => void handleRefresh()} />
        ) : tab === 'PENDING' ? (
          visiblePending.length === 0 ? (
            <EmptyState
              title="Không có dịch vụ chờ đánh giá"
              message="Sau khi hoàn tất hoặc trả đồ cho đơn thuê cổ phục / buổi chụp ảnh, bạn có thể để lại đánh giá tại đây."
            />
          ) : (
            <View style={s.list}>
              {visiblePending.map((value) => (
                <ReviewCard
                  key={value.item._id}
                  value={value}
                  onReview={() => setSelected(value)}
                />
              ))}
            </View>
          )
        ) : visibleSubmitted.length === 0 ? (
          <EmptyState
            title="Chưa có đánh giá nào đã gửi"
            message="Các nhận xét bạn đã viết cho tiệm áo dài và nhiếp ảnh gia sẽ được lưu tại đây."
          />
        ) : (
          <View style={s.list}>
            {visibleSubmitted.map((rev) => (
              <SubmittedReviewCard key={rev._id} review={rev} />
            ))}
          </View>
        )}

        <ListPagination page={safePage} totalPages={totalPages} onChange={setPage} />
      </ScrollView>

      <AppModal
        visible={Boolean(selected)}
        title="Đánh giá chất lượng dịch vụ"
        onClose={() => setSelected(null)}>
        <View style={s.modal}>
          <Text style={s.reviewing}>{selected && reviewTitle(selected.item)}</Text>
          <Text style={s.label}>MỨC ĐỘ HÀI LÒNG CỦA BẠN</Text>
          <View style={s.stars}>
            {[1, 2, 3, 4, 5].map((star) => (
              <Pressable key={star} onPress={() => setRating(star)}>
                <Ionicons
                  name={star <= rating ? 'star' : 'star-outline'}
                  size={34}
                  color="#F59E0B"
                />
              </Pressable>
            ))}
          </View>
          <AppInput
            label="Cảm nhận thực tế của bạn"
            multiline
            numberOfLines={4}
            value={comment}
            onChangeText={setComment}
            placeholder="Chất lượng cổ phục, sự nhiệt tình của tiệm hoặc nước ảnh của nhiếp ảnh gia..."
            style={s.comment}
          />
          <AppButton title="Gửi đánh giá ngay" loading={saving} onPress={() => void submit()} />
        </View>
      </AppModal>
    </SafeAreaView>
  );
}

function ReviewCard({ value, onReview }: { value: Reviewable; onReview: () => void }) {
  const { booking, item } = value;
  return (
    <View style={s.card}>
      <View style={s.cardBody}>
        <Image source={getMediaUrl(itemImage(item))} style={s.image} contentFit="cover" />
        <View style={{ flex: 1 }}>
          <Text style={s.type}>
            {item.itemType === 'PRODUCT' ? 'THUÊ CỔ PHỤC' : 'NHIẾP ẢNH DI SẢN'}
          </Text>
          <Text style={s.name}>{reviewTitle(item)}</Text>
          <Text style={s.meta}>
            Hoàn tất {formatDate(bookingDate(booking))} · #{booking.bookingCode}
          </Text>
        </View>
      </View>
      <View style={s.cardBottom}>
        <Text style={s.deadline}>CHỜ BẠN ĐÁNH GIÁ</Text>
        <Pressable onPress={onReview} style={s.button}>
          <Ionicons name="star" size={13} color="#FFFFFF" />
          <Text style={s.buttonText}>Viết đánh giá</Text>
        </Pressable>
      </View>
    </View>
  );
}

function SubmittedReviewCard({ review }: { review: CustomerWrittenReview }) {
  return (
    <View style={s.card}>
      <View style={s.cardBody}>
        <Image source={getMediaUrl(review.itemImage)} style={s.image} contentFit="cover" />
        <View style={{ flex: 1 }}>
          <Text style={s.type}>
            {review.itemType === 'PRODUCT' ? 'THUÊ CỔ PHỤC' : 'NHIẾP ẢNH DI SẢN'} · {review.providerName}
          </Text>
          <Text style={s.name}>{review.itemName}</Text>
          <Text style={s.meta}>
            #{review.bookingCode}
            {review.createdAt ? ` · ${formatDate(review.createdAt)}` : ''}
          </Text>
          <Text style={s.submittedStars}>
            {'★'.repeat(Math.max(0, Math.min(5, Math.round(review.rating))))}
            {'☆'.repeat(Math.max(0, 5 - Math.round(review.rating)))}
          </Text>
        </View>
      </View>
      {review.isHidden ? (
        <Text style={s.hiddenBadge}>Đánh giá này đang bị ẩn bởi kiểm duyệt viên</Text>
      ) : null}
      {review.comment ? <Text style={s.submittedComment}>{review.comment}</Text> : null}
      {review.reply ? (
        <View style={s.replyBox}>
          <Text style={s.replyTitle}>Phản hồi từ đối tác</Text>
          <Text style={s.replyText}>{review.reply}</Text>
        </View>
      ) : null}
    </View>
  );
}

const entityId = (value: BookingItem['productId'] | BookingItem['photographyPackageId']) =>
  typeof value === 'string' ? value : value ? value._id : undefined;

const reviewTitle = (item: BookingItem) =>
  item.itemType === 'PRODUCT'
    ? ((typeof item.productId === 'object' && item.productId
        ? item.productId.name
        : 'Cổ phục TàGo') ?? 'Cổ phục TàGo')
    : ((typeof item.photographyPackageId === 'object' && item.photographyPackageId
        ? item.photographyPackageId.name
        : item.packageSnapshot?.name) ?? 'Gói chụp ảnh');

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
    borderWidth: 1,
    borderColor: '#EFECEB',
    backgroundColor: '#FBF9F9',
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
  content: { padding: 16, paddingBottom: 38, gap: 14 },
  tabBar: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#F3ECEF',
    padding: 4,
    borderRadius: 14,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: 'center',
  },
  tabBtnOn: {
    backgroundColor: '#FFFFFF',
    ...Shadow,
  },
  tabBtnText: { fontFamily: FontFamily.bodySemiBold, fontSize: 12, color: '#6E6568' },
  tabBtnTextOn: { color: Colors.primary, fontFamily: FontFamily.bodyBold },
  submittedStars: { fontSize: 13, color: '#F59E0B', marginTop: 4 },
  submittedComment: {
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    lineHeight: 19,
    color: '#2E2A2B',
    marginTop: 10,
  },
  hiddenBadge: {
    marginTop: 8,
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 10.5,
    color: Colors.warning,
  },
  replyBox: {
    marginTop: 10,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#FAF5F7',
    borderWidth: 1,
    borderColor: '#F1E2E8',
    gap: 3,
  },
  replyTitle: { fontFamily: FontFamily.bodyBold, fontSize: 10.5, color: Colors.primary },
  replyText: { fontFamily: FontFamily.body, fontSize: 11.5, lineHeight: 17, color: '#5F5E5E' },
  subtitle: { fontFamily: FontFamily.bodySemiBold, fontSize: 12, color: '#5F5E5E' },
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
  list: { gap: 12 },
  card: {
    padding: 15,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#EFECEB',
    backgroundColor: '#FFFFFF',
    ...Shadow,
  },
  cardBody: { flexDirection: 'row', gap: 13 },
  image: {
    width: 78,
    height: 84,
    borderRadius: 14,
    backgroundColor: '#FFF0F3',
  },
  type: { fontFamily: FontFamily.bodyBold, fontSize: 9, color: Colors.primary },
  name: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 14,
    lineHeight: 19,
    color: '#1B1C1C',
    marginTop: 4,
  },
  meta: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    lineHeight: 16,
    color: '#8F8E8E',
    marginTop: 4,
  },
  cardBottom: {
    borderTopWidth: 1,
    borderTopColor: '#F5F3F3',
    marginTop: 12,
    paddingTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  deadline: { fontFamily: FontFamily.bodyBold, fontSize: 10, color: Colors.warning },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: Colors.primary,
  },
  buttonText: { fontFamily: FontFamily.bodyBold, fontSize: 11.5, color: Colors.white },
  modal: { gap: 14, paddingBottom: 15 },
  reviewing: {
    fontFamily: FontFamily.display,
    fontSize: 18,
    color: '#1B1C1C',
    textAlign: 'center',
  },
  label: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    color: '#8F8E8E',
    textAlign: 'center',
  },
  stars: { flexDirection: 'row', gap: 8, justifyContent: 'center' },
  comment: { height: 105, textAlignVertical: 'top', paddingTop: 12 },
});
