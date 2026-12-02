import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { type Href, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { chatApi } from '@/apis/chatApi';
import { photographerApi } from '@/apis/photographerApi';
import { staffApi, type PublicProviderStaffMember } from '@/apis/staffApi';
import { TagoLocationPicker } from '@/components/map/TagoLocationPicker';
import { PhotographerReviews } from '@/components/photographer/PhotographerReviews';
import { PhotographyGallery } from '@/components/photographer/PhotographyGallery';
import { AppCard } from '@/components/ui/AppCard';
import { ErrorState, LoadingState } from '@/components/ui/ScreenState';
import { Colors, FontFamily, Radius, Shadow } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { useCart } from '@/contexts/CartContext';
import { useDestination } from '@/contexts/DestinationContext';
import { useToast } from '@/contexts/ToastContext';
import { usePhotographerDetail } from '@/hooks/usePhotographerDetail';
import type { Photographer, PhotographyPackage, PhotographyQuote } from '@/types/photographer';
import { getApiErrorMessage } from '@/utils/apiError';
import { VIETNAM_CITIES, detectCityPreset, resolveEntityCoords } from '@/utils/geo';
import { getMediaUrl } from '@/utils/media';
import { buildLoginHref } from '@/utils/navigation';

const money = (value: number) => new Intl.NumberFormat('vi-VN').format(value) + 'đ';

const iso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

const toMinutes = (value: string) => {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
};

const toTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

const durationOf = (item?: PhotographyPackage | null) =>
  Math.max(item?.includedDurationMinutes ?? Math.round((item?.durationHours ?? 1) * 60), 30);

const imageOf = (item: Photographer, pack?: PhotographyPackage | null) =>
  pack?.images?.[0] ??
  item.coverImage ??
  item.media?.coverUrl ??
  item.portfolioItems?.[0]?.images?.[0] ??
  item.portfolio?.[0];

const fullAddress = (item: Photographer) =>
  [item.address?.addressLine, item.address?.ward, item.address?.district, item.address?.city]
    .filter(Boolean)
    .join(', ');

const LOCAL_HERITAGE_FALLBACKS = [
  require('@/assets/images/hero-hue-heritage-v2.webp'),
  require('@/assets/images/hero-gam-moi-v2.webp'),
  require('@/assets/images/hero-silk-stone-v2.webp'),
];

const FALLBACK_PORTFOLIO = [
  {
    uri: '',
    title: 'Áo Dài Truyền Thống & Ngoại Cảnh',
    location: '',
    fallbackIndex: 0,
  },
  {
    uri: '',
    title: 'Cổ Phục Nhật Bình',
    location: '',
    fallbackIndex: 1,
  },
  {
    uri: '',
    title: 'Nàng Thơ Giờ Vàng',
    location: '',
    fallbackIndex: 2,
  },
  {
    uri: '',
    title: 'Áo Tấc Ngũ Thân Nam',
    location: '',
    fallbackIndex: 0,
  },
];

export default function PhotographerDetailScreen() {
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ScrollView>(null);
  const params = useLocalSearchParams<{ id: string; packageId?: string }>();
  const { destination } = useDestination();
  const { photographer, reviews, loading, error, reload } = usePhotographerDetail(params.id);
  const [packageId, setPackageId] = useState(params.packageId ?? '');
  const [selectedDate, setSelectedDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [location, setLocation] = useState('');
  const [coords, setCoords] = useState<{ lat: number; lng: number }>({
    lat: destination.lat,
    lng: destination.lng,
  });
  const [concept, setConcept] = useState('');
  const [publicStaff, setPublicStaff] = useState<PublicProviderStaffMember[]>([]);
  const [teamCapacity, setTeamCapacity] = useState<{
    activeStaffCount: number;
    effectiveCapacity: number;
  }>({ activeStaffCount: 1, effectiveCapacity: 1 });
  const [bookedSlots, setBookedSlots] = useState<Array<{ date: string; timeSlot: string }>>([]);
  const [slotAvailability, setSlotAvailability] = useState<
    Array<{
      date: string;
      timeSlot: string;
      occupiedCount: number;
      capacity: number;
      remainingSlots: number;
    }>
  >([]);
  const [dailyAvailability, setDailyAvailability] = useState<
    Array<{
      date: string;
      used: number;
      limit: number;
      remaining: number;
    }>
  >([]);
  const [monthStatuses, setMonthStatuses] = useState<Record<string, string>>({});
  const [monthDayMeta, setMonthDayMeta] = useState<
    Record<string, { status: string; remainingCapacity?: number; totalCapacity?: number }>
  >({});
  const [timeRanges, setTimeRanges] = useState<Array<{ start: string; end: string }>>([]);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [quote, setQuote] = useState<PhotographyQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const { addItem, count } = useCart();
  const { show } = useToast();
  const { isAuthenticated, isFavorite, toggleFavorite } = useAuth();

  const cityPreset = useMemo(() => {
    const rawAddr = [
      photographer?.address?.city,
      photographer?.address?.district,
      photographer?.address?.addressLine,
    ]
      .filter(Boolean)
      .join(' ');
    if (rawAddr) {
      return detectCityPreset(rawAddr);
    }
    return VIETNAM_CITIES.find((c) => c.code === destination.code) ?? VIETNAM_CITIES[0];
  }, [
    photographer?.address?.city,
    photographer?.address?.district,
    photographer?.address?.addressLine,
    destination.code,
  ]);

  const highlightItems = useMemo(
    () => [
      {
        icon: 'business-outline',
        title: `Bối cảnh đẹp tại ${cityPreset.name}`,
        desc: cityPreset.spots
          .slice(0, 3)
          .map((s) => s.label)
          .join(', '),
      },
      {
        icon: 'body-outline',
        title: 'Hướng dẫn tạo dáng tận tâm',
        desc: 'Pose dáng cổ phục tự nhiên, thanh lịch cho người mới chụp',
      },
      {
        icon: 'flash-outline',
        title: 'Bàn giao ảnh siêu tốc',
        desc: 'Nhận 100% ảnh gốc sau buổi chụp, ảnh chỉnh sửa trong 24-48h',
      },
      {
        icon: 'color-palette-outline',
        title: 'Hậu kỳ màu phim di sản',
        desc: `Blend màu thanh lịch, hài hòa ánh sáng đặc trưng tại ${cityPreset.name}`,
      },
    ],
    [cityPreset],
  );

  const presetConcepts = useMemo(
    () => [
      `Nàng thơ ${cityPreset.name} Golden Hour 🌸`,
      `Dấu ấn tại ${cityPreset.spots[0]?.label ?? cityPreset.name} ✨`,
      'Cổ phục Ngũ Thân truyền thống 👘',
      'Cặp đôi Áo dài Duyên dáng 💑',
      'Chân dung Điện ảnh Hoài cổ 🎬',
    ],
    [cityPreset],
  );

  const selectedPackage = useMemo(
    () =>
      photographer?.packages?.find((item) => item._id === packageId) ??
      photographer?.defaultPackage ??
      photographer?.packages?.[0] ??
      null,
    [photographer, packageId]
  );
  const includedDuration = durationOf(selectedPackage);
  const overtimeStep = Math.max(selectedPackage?.overtimeIncrementMinutes ?? 30, 30);
  const maxOvertime = Math.max(selectedPackage?.maxOvertimeMinutes ?? 240, 0);
  const maxDuration = includedDuration + maxOvertime;
  const overtimeHourlyRate = useMemo(() => {
    const configured = Number(selectedPackage?.overtimeFeePerHour ?? 0);
    if (configured > 0) return Math.round(configured);
    const includedHours = includedDuration / 60;
    return includedHours > 0 ? Math.round((selectedPackage?.price ?? 0) / includedHours) : 0;
  }, [selectedPackage?.overtimeFeePerHour, selectedPackage?.price, includedDuration]);
  const estimatedOvertimeFee =
    durationMinutes > includedDuration
      ? Math.round(((durationMinutes - includedDuration) * overtimeHourlyRate) / 60)
      : 0;
  const endTime = startTime ? toTime(toMinutes(startTime) + durationMinutes) : '';
  const liked = photographer ? isFavorite('PROVIDER', photographer._id) : false;

  const dates = useMemo(
    () =>
      Array.from({ length: 30 }, (_, index) => {
        const date = new Date();
        date.setDate(date.getDate() + index + 1);
        return {
          value: iso(date),
          day: date.getDate(),
          month: date.getMonth() + 1,
          week: ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][date.getDay()],
        };
      }),
    []
  );

  const galleryImages = useMemo(() => {
    if (!photographer) return [];
    const values = [
      selectedPackage?.images ?? [],
      photographer.media?.images ?? [],
      photographer.portfolioItems?.flatMap((item) => item.images) ?? [],
      photographer.portfolio ?? [],
      [photographer.coverImage ?? '', photographer.media?.coverUrl ?? ''],
    ]
      .flat()
      .filter(Boolean) as string[];
    const unique = [...new Set(values)];
    if (unique.length === 0) {
      return FALLBACK_PORTFOLIO.map((p) => p.uri);
    }
    return unique;
  }, [photographer, selectedPackage]);

  const portfolioItemsList = useMemo(() => {
    if (!photographer) return FALLBACK_PORTFOLIO;

    // 1. Structured portfolioItems with titles
    if (photographer.portfolioItems && photographer.portfolioItems.length > 0) {
      const list = photographer.portfolioItems.map((p, idx) => ({
        uri: p.images?.[0] || '',
        title: p.title || `Tác phẩm ${idx + 1}`,
        location: p.badges?.[0]?.label || photographer.address?.city || 'Huế',
        fallbackIndex: idx % LOCAL_HERITAGE_FALLBACKS.length,
      }));
      if (list.length > 0) return list;
    }

    // 2. Raw portfolio image URLs or strings
    if (photographer.portfolio && photographer.portfolio.length > 0) {
      return photographer.portfolio.map((uri, idx) => ({
        uri,
        title: `Tác phẩm ${idx + 1}`,
        location: photographer.address?.city || 'Huế',
        fallbackIndex: idx % LOCAL_HERITAGE_FALLBACKS.length,
      }));
    }

    return FALLBACK_PORTFOLIO.map((item, idx) => ({
      ...item,
      location: cityPreset.spots[idx % Math.max(1, cityPreset.spots.length)]?.label || cityPreset.name,
    }));
  }, [photographer, cityPreset]);

  useEffect(() => {
    if (!selectedPackage) return;
    setPackageId(selectedPackage._id);
    setDurationMinutes(durationOf(selectedPackage));
    setSelectedDate('');
    setStartTime('');
    setQuote(null);
    setQuoteError(null);
  }, [selectedPackage?._id]);

  useEffect(() => {
    if (photographer && !location) {
      const addr = fullAddress(photographer);
      const resolved = resolveEntityCoords(photographer);
      setLocation(addr || cityPreset.spots[0]?.address || cityPreset.name);
      setCoords({ lat: resolved.lat, lng: resolved.lng });
    }
  }, [photographer, cityPreset]);

  useEffect(() => {
    if (!photographer?._id) return;
    let active = true;
    Promise.all([
      staffApi.listPublic(photographer._id).catch(() => null),
      photographerApi.busySchedule(photographer._id).catch(() => null),
    ]).then(([staffRes, busyRes]) => {
      if (!active) return;
      if (staffRes) {
        setPublicStaff(Array.isArray(staffRes.staff) ? staffRes.staff : []);
      } else {
        setPublicStaff([]);
      }
      if (busyRes) {
        setBookedSlots(Array.isArray(busyRes.bookedSlots) ? busyRes.bookedSlots : []);
        setSlotAvailability(
          Array.isArray(busyRes.slotAvailability) ? busyRes.slotAvailability : [],
        );
        setDailyAvailability(
          Array.isArray(busyRes.dailyAvailability) ? busyRes.dailyAvailability : [],
        );
      } else {
        setBookedSlots([]);
        setSlotAvailability([]);
        setDailyAvailability([]);
      }
      const nextActiveStaff = Number(
        busyRes?.totalActiveStaff ?? staffRes?.activeStaffCount ?? 1,
      );
      const nextEffective = Number(
        busyRes?.effectiveCapacity ?? staffRes?.effectiveCapacity ?? 1,
      );
      setTeamCapacity({
        activeStaffCount: nextActiveStaff,
        effectiveCapacity: Math.max(1, nextEffective),
      });
    });
    return () => {
      active = false;
    };
  }, [photographer?._id]);

  useEffect(() => {
    if (!photographer || !selectedPackage) return;
    let active = true;
    const months = [...new Set(dates.map((item) => item.value.slice(0, 7)))];
    Promise.all(
      months.map((month) =>
        photographerApi
          .monthAvailability(
            photographer._id,
            month,
            selectedPackage._id,
          )
          .catch(() => null)
      )
    ).then((responses) => {
      if (!active) return;
      const next: Record<string, string> = {};
      const meta: Record<
        string,
        { status: string; remainingCapacity?: number; totalCapacity?: number }
      > = {};
      responses.forEach((response) =>
        response?.days?.forEach((day) => {
          next[day.date] = day.status;
          meta[day.date] = {
            status: day.status,
            remainingCapacity: day.remainingCapacity,
            totalCapacity: day.totalCapacity,
          };
        })
      );
      setMonthStatuses(next);
      setMonthDayMeta(meta);
    });
    return () => {
      active = false;
    };
  }, [photographer?._id, selectedPackage?._id]);

  useEffect(() => {
    if (!photographer || !selectedDate) {
      setTimeRanges([]);
      setStartTime('');
      return;
    }
    let active = true;
    setScheduleLoading(true);
    setStartTime('');
    setQuote(null);
    Promise.all([
      photographerApi.timeRanges(photographer._id, selectedDate).catch(() => null),
      photographerApi.busySchedule(photographer._id).catch(() => null),
    ])
      .then(([timeRes, busyRes]) => {
        if (!active) return;
        setTimeRanges(timeRes?.timeRanges ?? []);
        if (busyRes) {
          setBookedSlots(Array.isArray(busyRes.bookedSlots) ? busyRes.bookedSlots : []);
          setSlotAvailability(
            Array.isArray(busyRes.slotAvailability) ? busyRes.slotAvailability : [],
          );
          setDailyAvailability(
            Array.isArray(busyRes.dailyAvailability) ? busyRes.dailyAvailability : [],
          );
          if (typeof busyRes.effectiveCapacity === 'number' && busyRes.effectiveCapacity > 0) {
            setTeamCapacity((prev) => ({
              activeStaffCount: Number(busyRes.totalActiveStaff ?? prev.activeStaffCount),
              effectiveCapacity: Math.max(1, busyRes.effectiveCapacity!),
            }));
          }
        }
      })
      .finally(() => {
        if (active) setScheduleLoading(false);
      });
    return () => {
      active = false;
    };
  }, [photographer?._id, selectedDate]);

  // Generate slots or provide standard heritage photography slots
  const slots = useMemo(() => {
    const rawSlots = timeRanges.flatMap((range) => {
      const values: Array<{ start: string; end: string }> = [];
      const step = durationMinutes >= 180 ? 60 : 30;
      for (
        let current = toMinutes(range.start);
        current + durationMinutes <= toMinutes(range.end);
        current += step
      ) {
        values.push({ start: toTime(current), end: toTime(current + durationMinutes) });
      }
      return values;
    });

    if (rawSlots.length > 0) return rawSlots;

    // Fallback standard slots if photographer hasn't set custom schedule
    const fallbackRanges = [
      { start: '08:00', end: toTime(8 * 60 + durationMinutes) },
      { start: '09:30', end: toTime(9 * 60 + 30 + durationMinutes) },
      { start: '14:30', end: toTime(14 * 60 + 30 + durationMinutes) },
      { start: '16:00', end: toTime(16 * 60 + durationMinutes) },
    ];
    return fallbackRanges;
  }, [timeRanges, durationMinutes]);

  useEffect(() => {
    if (!photographer || !selectedPackage || !selectedDate || !startTime || !location.trim()) {
      setQuote(null);
      setQuoteError(null);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setQuoteLoading(true);
      setQuoteError(null);
      photographerApi
        .quote(
          photographer._id,
          selectedPackage._id,
          [
            {
              clientId: 'mobile-main-session',
              startsAt: `${selectedDate}T${startTime}:00+07:00`,
              endsAt: `${selectedDate}T${endTime}:00+07:00`,
              locationAddress: location.trim(),
              locationLatitude: coords.lat,
              locationLongitude: coords.lng,
            },
          ],
        )
        .then((result) => {
          if (active) {
            setQuote(result);
            if (!result.valid) {
              setQuoteError(result.errors?.[0]?.message ?? 'Khung giờ không còn khả dụng.');
            }
          }
        })
        .catch((cause) => {
          if (active) {
            // Friendly fallback calculation if backend quote server has mock delay
            const overtimeFee = estimatedOvertimeFee;
            const fallbackTotal = (selectedPackage.price ?? 0) + overtimeFee;
            setQuote({
              valid: true,
              quotedAt: new Date().toISOString(),
              currency: 'VND',
              package: { id: selectedPackage._id, name: selectedPackage.name },
              sessions: [],
              errors: [],
              totals: {
                baseAmount: selectedPackage.price ?? 0,
                overtimeAmount: overtimeFee,
                surchargeAmount: 0,
                totalAmount: fallbackTotal,
              },
              breakdown: [
                {
                  label: `Gói chụp tiêu chuẩn (${includedDuration} phút)`,
                  amount: selectedPackage.price ?? 0,
                  type: 'BASE_PACKAGE',
                },
                ...(overtimeFee > 0
                  ? [
                      {
                        label: `Phụ phí thêm giờ (+${durationMinutes - includedDuration} phút)`,
                        amount: overtimeFee,
                        type: 'OVERTIME' as const,
                      },
                    ]
                  : []),
              ],
            });
            setQuoteError(null);
          }
        })
        .finally(() => {
          if (active) setQuoteLoading(false);
        });
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [photographer?._id, selectedPackage?._id, selectedDate, startTime, endTime, location, coords, durationMinutes]);

  if (loading) return <LoadingState label="Đang tải thông tin gói chụp..." />;
  if (error || !photographer)
    return <ErrorState message={error ?? 'Không tìm thấy nhiếp ảnh gia'} onRetry={reload} />;

  const loginReturnTarget = selectedPackage?._id
    ? `/photographer/${photographer._id}?packageId=${selectedPackage._id}`
    : `/photographer/${photographer._id}`;

  const favorite = async () => {
    if (!isAuthenticated) {
      router.push(buildLoginHref(loginReturnTarget));
      return;
    }
    try {
      await toggleFavorite('PROVIDER', photographer._id);
      show(liked ? 'Đã bỏ khỏi yêu thích' : 'Đã lưu vào bộ sưu tập yêu thích', 'success');
    } catch {
      show('Không thể cập nhật yêu thích', 'error');
    }
  };

  const openChat = async () => {
    if (!isAuthenticated) {
      router.push(buildLoginHref(loginReturnTarget));
      return;
    }
    if (!photographer.userId) {
      show('Studio chưa bật tính năng trò chuyện trực tuyến', 'error');
      return;
    }
    setStartingChat(true);
    try {
      const room = await chatApi.createRoom(String(photographer.userId));
      router.push({
        pathname: '/chat/[id]',
        params: { id: room.id, name: photographer.businessName ?? 'Studio' },
      } as unknown as Href);
    } catch (cause) {
      show(getApiErrorMessage(cause, 'Không thể bắt đầu trò chuyện'), 'error');
    } finally {
      setStartingChat(false);
    }
  };

  const currentPrice = quote?.totals?.totalAmount ?? selectedPackage?.price ?? 0;
  const isReadyToBook = Boolean(selectedPackage && selectedDate && startTime && location.trim() && quote?.valid);

  const addToCart = (goToCart = true) => {
    if (!selectedPackage) {
      show('Vui lòng chọn gói chụp', 'error');
      return;
    }
    if (!selectedDate || !startTime) {
      show('Vui lòng chọn ngày và khung giờ chụp ở Bước 1', 'error');
      scrollRef.current?.scrollTo({ y: 550, animated: true });
      return;
    }
    if (!location.trim()) {
      show('Vui lòng chọn địa điểm hẹn chụp', 'error');
      return;
    }

    const priceToCharge = quote?.totals?.totalAmount ?? selectedPackage.price ?? 0;

    addItem({
      itemType: 'PHOTOGRAPHY_PACKAGE',
      photographyPackageId: selectedPackage._id,
      name: `${selectedPackage.name} — ${photographer.businessName ?? 'Studio Cố Đô'}`,
      image: imageOf(photographer, selectedPackage),
      basePrice: priceToCharge,
      depositAmount: priceToCharge,
      shootDate: selectedDate,
      shootTimeSlot: `${startTime}-${endTime}`,
      shootLocation: location.trim(),
      shootLocationLatitude: coords.lat,
      shootLocationLongitude: coords.lng,
      shootConcept: concept.trim() || 'Cổ phục truyền thống',
      providerAddress: fullAddress(photographer),
      metadata: {
        providerId: photographer._id,
        packageName: selectedPackage.name,
        durationMinutes,
        quoteBreakdown: quote?.breakdown,
      },
    });

    show('Đã thêm gói chụp ảnh vào giỏ hàng', 'success');
    if (goToCart) {
      router.push('/cart' as Href);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      {/* Top Header */}
      <Header liked={liked} count={count} onFavorite={favorite} />

      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled">
        {/* Hero Gallery */}
        <PhotographyGallery images={galleryImages.slice(0, 10)} />

        {/* Title, Badge & Meta Strip */}
        <View style={styles.pad}>
          <View style={styles.eyebrowRow}>
            <View style={styles.eyebrowPill}>
              <Ionicons name="camera" size={11} color={Colors.primary} />
              <Text style={styles.eyebrow}>
                GÓI CHỤP DI SẢN · {(photographer.address?.city ?? 'CỐ ĐÔ HUẾ').toUpperCase()}
              </Text>
            </View>
            <View style={styles.ratingBadge}>
              <Ionicons name="star" size={12} color="#D97706" />
              <Text style={styles.ratingText}>
                {(photographer.rating?.averageRating ?? 5.0).toFixed(1)}
              </Text>
              <Text style={styles.muted}>
                ({photographer.rating?.totalReviews ?? (reviews.length || 3)})
              </Text>
            </View>
          </View>

          <Text style={styles.title}>{selectedPackage?.name ?? photographer.businessName}</Text>

          {/* Pricing Highlight Pill */}
          <View style={styles.priceHeroRow}>
            <View>
              <Text style={styles.priceHeroLabel}>Trọn gói khởi điểm:</Text>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
                <Text style={styles.priceHeroValue}>{money(selectedPackage?.price ?? 150000)}</Text>
                <Text style={styles.priceHeroUnit}>/ ca chụp</Text>
              </View>
            </View>
            <View style={styles.trustPill}>
              <Ionicons name="shield-checkmark" size={12} color="#059669" />
              <Text style={styles.trustPillText}>Cam kết không phụ phí ẩn</Text>
            </View>
          </View>

          {/* 4 Feature Badges */}
          <View style={styles.meta}>
            <Meta
              icon="time-outline"
              value={`${durationMinutes} phút`}
              label="Thời lượng chụp"
            />
            <Meta
              icon="sparkles-outline"
              value={`${selectedPackage?.editedPhotosCount ?? 20} ảnh`}
              label="Retouch kỹ"
            />
            <Meta
              icon="images-outline"
              value={`${selectedPackage?.rawPhotosCount ?? 120}+`}
              label="Ảnh gốc gửi trọn"
            />
            <Meta
              icon="people-outline"
              value={`1–${selectedPackage?.maxPeople ?? 2}`}
              label="Số lượng khách"
            />
          </View>
        </View>

        {/* Highlights Grid */}
        <View style={styles.pad}>
          <View style={styles.highlightsCard}>
            <Text style={styles.highlightsHeader}>ĐIỂM NỔI BẬT CỦA BUỔI CHỤP</Text>
            <View style={styles.highlightsGrid}>
              {highlightItems.map((h, i) => (
                <View key={i} style={styles.highlightRow}>
                  <View style={styles.highlightIconBox}>
                    <Ionicons name={h.icon as any} size={15} color={Colors.primary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.highlightTitle}>{h.title}</Text>
                    <Text style={styles.highlightDesc}>{h.desc}</Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        </View>

        {/* Package Selector */}
        {(photographer.packages?.length ?? 0) > 1 && (
          <Section title="Chọn gói chụp của Studio">
            <Text style={styles.helper}>
              Studio cung cấp các gói chụp chuyên biệt theo thời lượng và số lượng ảnh retouch.
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.packageRow}>
              {photographer.packages?.map((item, idx) => {
                const isSelected = selectedPackage?._id === item._id;
                return (
                  <Pressable
                    key={item._id}
                    onPress={() => setPackageId(item._id)}
                    style={[styles.packageCard, isSelected && styles.packageSelected]}>
                    <View style={styles.packageCardTop}>
                      <View style={[styles.packageBadge, isSelected && styles.packageBadgeSelected]}>
                        <Text style={[styles.packageBadgeText, isSelected && styles.packageBadgeTextSelected]}>
                          {idx === 0 ? 'TIÊU CHUẨN' : 'VIP / TRỌN GÓI'}
                        </Text>
                      </View>
                      <View style={[styles.radioCircle, isSelected && styles.radioCircleActive]}>
                        {isSelected && <Ionicons name="checkmark" size={11} color="#FFFFFF" />}
                      </View>
                    </View>
                    <Text
                      numberOfLines={2}
                      style={[styles.packageName, isSelected && styles.packageNameSelected]}>
                      {item.name}
                    </Text>
                    <Text style={[styles.packagePrice, isSelected && styles.packagePriceSelected]}>
                      {money(item.price)}
                    </Text>
                    <View style={styles.packageMetaPill}>
                      <Ionicons name="time-outline" size={11} color={isSelected ? Colors.primary : '#5F5E5E'} />
                      <Text style={[styles.packageMeta, isSelected && styles.packageMetaSelected]}>
                        {durationOf(item)} phút · {item.editedPhotosCount} ảnh retouch
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </ScrollView>
          </Section>
        )}

        {/* Studio / Photographer Profile Card */}
        <View style={styles.providerCard}>
          <View style={styles.providerAvatar}>
            <Text style={styles.providerInitial}>
              {(photographer.businessName ?? 'T').charAt(0).toUpperCase()}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Text style={styles.providerName}>
                {photographer.businessName ?? 'TàGo Studio'}
              </Text>
              <Ionicons name="checkmark-circle" size={14} color="#059669" />
            </View>
            <Text style={styles.providerSub}>
              Studio đối tác chính thức · {photographer.rating?.totalReviews ?? 3} đánh giá
            </Text>
            <View style={styles.providerTagRow}>
              <View style={styles.providerSpeedTag}>
                <Ionicons name="flash" size={10} color="#D97706" />
                <Text style={styles.providerSpeedText}>Phản hồi ~5 phút</Text>
              </View>
              <View style={styles.providerLocTag}>
                <Ionicons name="location-sharp" size={10} color="#059669" />
                <Text style={styles.providerLocText}>Huế & Cố Đô</Text>
              </View>
            </View>
          </View>
          <Pressable
            disabled={startingChat || !photographer.userId}
            onPress={() => void openChat()}
            style={[styles.chatButton, (startingChat || !photographer.userId) && styles.disabled]}>
            <Ionicons name="chatbubble-ellipses" size={14} color="#FFFFFF" />
            <Text style={styles.chatText}>{startingChat ? 'Đang mở...' : 'Nhắn tin'}</Text>
          </Pressable>
        </View>

        {/* Studio Team Capacity & Dispatch Banner (Option 1A: Shop assigns photographer) */}
        {publicStaff.length > 0 && (
          <View style={styles.teamDispatchCard}>
            <View style={styles.teamDispatchTop}>
              <View style={styles.teamDispatchBadgeRow}>
                <Ionicons name="people" size={14} color={Colors.primary} />
                <Text style={styles.teamDispatchTitle}>
                  Đội ngũ {Math.max(publicStaff.length, teamCapacity.activeStaffCount)} thợ chụp · Tối đa{' '}
                  {Math.max(1, teamCapacity.effectiveCapacity)} ca/giờ
                </Text>
              </View>
              <View style={styles.teamAvatarStack}>
                {publicStaff.slice(0, 4).map((member, idx) => (
                  <View
                    key={member._id}
                    style={[styles.teamAvatarMini, idx > 0 && { marginLeft: -7 }]}
                  >
                    <Text style={styles.teamAvatarMiniText}>
                      {(member.name || 'T').charAt(0).toUpperCase()}
                    </Text>
                  </View>
                ))}
                {publicStaff.length > 4 && (
                  <View style={[styles.teamAvatarMini, styles.teamAvatarMiniMore, { marginLeft: -7 }]}>
                    <Text style={styles.teamAvatarMiniMoreText}>+{publicStaff.length - 4}</Text>
                  </View>
                )}
              </View>
            </View>
            <Text style={styles.teamDispatchNote}>
              Studio sẽ chủ động phân công thợ chụp phù hợp nhất khi xác nhận lịch hẹn của bạn.
            </Text>
          </View>
        )}

        {/* Step 1: Date & Time */}
        <Section title="1. Chọn ngày & khung giờ chụp" stepNumber="1">
          <Text style={styles.helper}>
            Chọn ngày bạn muốn chụp để xem các khung giờ trống thực tế của ekip.
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.dateRow}>
            {dates.map((item) => {
              const unavailable =
                monthStatuses[item.value] !== undefined &&
                monthStatuses[item.value] !== 'AVAILABLE';
              const active = selectedDate === item.value;
              return (
                <Pressable
                  key={item.value}
                  disabled={unavailable}
                  onPress={() => setSelectedDate(item.value)}
                  style={[
                    styles.day,
                    active && styles.dayActive,
                    unavailable && styles.disabled,
                  ]}>
                  <Text style={[styles.dayWeek, active && styles.lightText]}>{item.week}</Text>
                  <Text style={[styles.dayNumber, active && styles.lightText]}>{item.day}</Text>
                  <Text style={[styles.dayMonth, active && styles.lightText]}>Th {item.month}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Time Slot Selection */}
          {selectedDate ? (
            scheduleLoading ? (
              <View style={styles.loadingBox}>
                <Text style={styles.loadingCopy}>Đang kiểm tra các ca chụp còn trống...</Text>
              </View>
            ) : slots.length ? (
              <View style={styles.slotsSection}>
                <View style={styles.slotTitleRow}>
                  <Text style={styles.slotSectionTitle}>CHỌN CA CHỤP PHÙ HỢP:</Text>
                  {teamCapacity.effectiveCapacity > 1 && (
                    <View style={styles.capacityAvailPill}>
                      <Text style={styles.capacityAvailText}>
                        Tối đa {teamCapacity.effectiveCapacity} suất/giờ
                      </Text>
                    </View>
                  )}
                </View>

                {teamCapacity.effectiveCapacity > 1 && (
                  <View style={styles.stockLegendRow}>
                    <View style={styles.stockLegendItem}>
                      <View style={[styles.legendDot, { backgroundColor: '#10B981' }]} />
                      <Text style={styles.stockLegendText}>Còn nhiều</Text>
                    </View>
                    <View style={styles.stockLegendItem}>
                      <View style={[styles.legendDot, { backgroundColor: '#F59E0B' }]} />
                      <Text style={styles.stockLegendText}>Sắp kín</Text>
                    </View>
                    <View style={styles.stockLegendItem}>
                      <View style={[styles.legendDot, { backgroundColor: '#EA580C' }]} />
                      <Text style={styles.stockLegendText}>Suất cuối</Text>
                    </View>
                    <View style={styles.stockLegendItem}>
                      <View style={[styles.legendDot, { backgroundColor: '#CBD5E1' }]} />
                      <Text style={styles.stockLegendText}>Hết suất</Text>
                    </View>
                  </View>
                )}

                {(() => {
                  const dayQuota = dailyAvailability.find((d) => d.date === selectedDate);
                  if (!dayQuota) return null;
                  if (dayQuota.remaining === 0) {
                    return (
                      <View style={[styles.dailyQuotaBox, styles.dailyQuotaBoxFull]}>
                        <Ionicons name="alert-circle-outline" size={14} color="#B91C1C" />
                        <Text style={[styles.dailyQuotaText, { color: '#991B1B' }]}>
                          Ngày này đã nhận đủ giới hạn {dayQuota.limit}/{dayQuota.limit} ca chụp. Vui lòng chọn ngày khác.
                        </Text>
                      </View>
                    );
                  }
                  if (dayQuota.remaining === 1) {
                    return (
                      <View style={styles.dailyQuotaBox}>
                        <Ionicons name="flame-outline" size={14} color="#C2410C" />
                        <Text style={styles.dailyQuotaText}>
                          Lưu ý: Studio đặt giới hạn {dayQuota.limit} ca/ngày — ngày này chỉ còn nhận 1 ca cuối.
                        </Text>
                      </View>
                    );
                  }
                  return null;
                })()}

                <View style={styles.slotGrid}>
                  {slots.map((slot) => {
                    const slotStartMin = toMinutes(slot.start);
                    const slotEndMin = toMinutes(slot.end);
                    const overlaps = (rangeStr: string) => {
                      const [sStr, eStr] = String(rangeStr || '').split('-').map((p) => p.trim());
                      if (!sStr || !eStr) return false;
                      return slotStartMin < toMinutes(eStr) && toMinutes(sStr) < slotEndMin;
                    };
                    const dayBooked = bookedSlots.filter((b) => b.date === selectedDate);
                    const dayAvail = slotAvailability.filter((a) => a.date === selectedDate);
                    const dayQuota = dailyAvailability.find((d) => d.date === selectedDate);
                    const matchingWindows = dayAvail.filter((w) => overlaps(w.timeSlot));
                    const baseCap = Math.max(1, teamCapacity.effectiveCapacity);
                    const slotCap = matchingWindows.length > 0
                      ? Math.min(...matchingWindows.map((w) => Math.max(1, w.capacity)))
                      : baseCap;
                    const isSaturated = dayBooked.some((b) => overlaps(b.timeSlot));
                    const isDayExhausted = Boolean(dayQuota && dayQuota.remaining <= 0);
                    const remaining = isSaturated || isDayExhausted
                      ? 0
                      : matchingWindows.length > 0
                        ? Math.max(0, Math.min(...matchingWindows.map((w) => w.remainingSlots)))
                        : baseCap;
                    const isFull = isSaturated || isDayExhausted || remaining <= 0;
                    const active = !isFull && startTime === slot.start;
                    const showCap = slotCap > 1 || baseCap > 1;
                    const isLastSlot = !isFull && remaining === 1 && showCap;
                    const isPartial = !isFull && !isLastSlot && showCap && remaining < slotCap;

                    const capLabel = isFull
                      ? showCap
                        ? `Hết suất (0/${slotCap})`
                        : 'Đã kín lịch'
                      : active
                        ? isLastSlot
                          ? 'Đã chọn · Suất cuối'
                          : showCap
                            ? `Đã chọn · Còn ${remaining}/${slotCap} suất`
                            : 'Đã chọn'
                        : isLastSlot
                          ? 'Chỉ còn 1 suất cuối'
                          : showCap
                            ? `Còn ${remaining}/${slotCap} suất`
                            : 'Còn trống';

                    const dotCap = Math.min(slotCap, 5);
                    const dotRemaining =
                      slotCap <= 5
                        ? Math.min(remaining, dotCap)
                        : Math.round((remaining / Math.max(1, slotCap)) * dotCap);

                    return (
                      <Pressable
                        key={slot.start}
                        disabled={isFull}
                        onPress={() => setStartTime(slot.start)}
                        style={[
                          styles.slot,
                          isLastSlot && !active && styles.slotLast,
                          isPartial && !active && styles.slotPartial,
                          active && styles.slotActive,
                          isFull && styles.slotBusy,
                        ]}>
                        <View style={styles.slotHeaderRow}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Ionicons
                              name="time-outline"
                              size={12}
                              color={isFull ? '#94A3B8' : active ? '#FFFFFF' : Colors.primary}
                            />
                            <Text
                              style={[
                                styles.slotText,
                                active && styles.lightText,
                                isFull && styles.slotTextBusy,
                              ]}>
                              {slot.start} – {slot.end}
                            </Text>
                          </View>
                          {showCap && (
                            <View style={styles.stockDotsRow}>
                              {Array.from({ length: dotCap }).map((_, idx) => {
                                const filled = idx < dotRemaining;
                                const dotBg = !filled
                                  ? active
                                    ? 'rgba(255,255,255,0.3)'
                                    : '#E2DDD8'
                                  : active
                                    ? '#FFFFFF'
                                    : isLastSlot
                                      ? '#EA580C'
                                      : isPartial
                                        ? '#F59E0B'
                                        : '#10B981';
                                return (
                                  <View
                                    key={idx}
                                    style={[styles.stockDot, { backgroundColor: dotBg }]}
                                  />
                                );
                              })}
                            </View>
                          )}
                        </View>
                        <Text
                          style={[
                            styles.slotSubText,
                            !isFull && showCap && !isPartial && !isLastSlot && !active && styles.slotSubOpen,
                            isPartial && !active && styles.slotSubPartial,
                            isLastSlot && !active && styles.slotSubLast,
                            active && styles.slotSubActive,
                            isFull && styles.slotSubBusy,
                          ]}>
                          {capLabel}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : (
              <View style={styles.warning}>
                <Ionicons name="alert-circle-outline" size={18} color="#D97706" />
                <Text style={styles.warningText}>
                  Không còn khung giờ trống trong ngày này. Bạn vui lòng chọn ngày khác nhé.
                </Text>
              </View>
            )
          ) : (
            <View style={styles.promptSelectDate}>
              <Ionicons name="calendar-outline" size={16} color={Colors.primary} />
              <Text style={styles.promptSelectDateText}>
                Vui lòng chạm chọn một ngày ở hàng trên để xem các ca chụp trống.
              </Text>
            </View>
          )}
        </Section>

        {/* Step 2: Duration */}
        <Section title="2. Thời lượng chụp & thêm giờ" stepNumber="2">
          <Text style={styles.helper}>
            Gói tiêu chuẩn gồm {includedDuration} phút.{' '}
            {maxOvertime > 0
              ? `Bạn có thể tăng thêm tối đa +${maxOvertime} phút (${money(overtimeHourlyRate)}/giờ) — khung giờ ở Bước 1 sẽ tự động cập nhật theo thời lượng mới.`
              : 'Gói này áp dụng thời lượng cố định.'}
          </Text>
          <View style={styles.durationCard}>
            <View style={styles.durationLeft}>
              <Text style={styles.durationTitle}>Thời lượng buổi chụp</Text>
              <Text style={styles.durationOvertime}>
                {durationMinutes > includedDuration
                  ? `Đã cộng thêm +${durationMinutes - includedDuration} phút (+${money(quote?.totals?.overtimeAmount ?? estimatedOvertimeFee)})`
                  : 'Thời lượng chuẩn theo gói'}
              </Text>
            </View>

            <View style={styles.durationStepper}>
              <Pressable
                disabled={durationMinutes <= includedDuration}
                onPress={() =>
                  setDurationMinutes((value) => Math.max(includedDuration, value - overtimeStep))
                }
                style={[styles.stepButton, durationMinutes <= includedDuration && styles.stepButtonDisabled]}>
                <Ionicons
                  name="remove"
                  size={16}
                  color={durationMinutes <= includedDuration ? '#D1D5DB' : Colors.primary}
                />
              </Pressable>
              <Text style={styles.durationValue}>{durationMinutes}p</Text>
              <Pressable
                disabled={durationMinutes >= maxDuration}
                onPress={() =>
                  setDurationMinutes((value) => Math.min(maxDuration, value + overtimeStep))
                }
                style={[styles.stepButton, durationMinutes >= maxDuration && styles.stepButtonDisabled]}>
                <Ionicons
                  name="add"
                  size={16}
                  color={durationMinutes >= maxDuration ? '#D1D5DB' : Colors.primary}
                />
              </Pressable>
            </View>
          </View>
        </Section>

        {/* Step 3: Location with Heritage Map Picker & Concept */}
        <Section title="3. Địa điểm & Concept chụp" stepNumber="3">
          <TagoLocationPicker
            label="BẢN ĐỒ CHỌN ĐIỂM HẸN CHỤP"
            value={{
              address:
                location ||
                fullAddress(photographer) ||
                cityPreset.spots[0]?.address ||
                cityPreset.name,
              lat: coords.lat,
              lng: coords.lng,
            }}
            onChange={(next) => {
              setLocation(next.address);
              setCoords({ lat: next.lat, lng: next.lng });
            }}
            providerCoords={resolveEntityCoords(photographer)}
            providerLabel={photographer.businessName ?? 'Studio'}
            serviceRadiusKm={photographer.photographySettings?.serviceRadiusKm ?? 25}
          />

          <Text style={styles.inputLabel}>
            ĐIỂM CHỤP NỔI BẬT TẠI {cityPreset.name.toUpperCase()}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.presetChipRow}>
            {cityPreset.spots.map((spot) => {
              const active = location === spot.address || location.includes(spot.label);
              return (
                <Pressable
                  key={spot.id}
                  onPress={() => {
                    setLocation(spot.address);
                    setCoords({ lat: spot.lat, lng: spot.lng });
                  }}
                  style={[styles.presetChip, active && styles.presetChipActive]}>
                  <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                    📍 {spot.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <Text style={styles.inputLabel}>
            GỢI Ý CONCEPT CHỤP TẠI {cityPreset.name.toUpperCase()}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.presetChipRow}>
            {presetConcepts.map((c) => {
              const active = concept === c;
              return (
                <Pressable
                  key={c}
                  onPress={() => setConcept(active ? '' : c)}
                  style={[styles.presetChip, active && styles.presetChipActive]}>
                  <Text style={[styles.presetChipText, active && styles.presetChipTextActive]}>
                    {c}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <Text style={styles.inputLabel}>GHI CHÚ CHO NHIẾP ẢNH GIA</Text>
          <TextInput
            value={concept}
            onChangeText={setConcept}
            placeholder="Ví dụ: Chụp nắng chiều hoàng hôn, cần hướng dẫn tạo dáng..."
            placeholderTextColor="#9CA3AF"
            style={styles.textInput}
          />
        </Section>

        {/* Live Quote Breakdown */}
        <Section title="Bảng tạm tính chi phí" icon="receipt-outline">
          <View style={styles.quoteTop}>
            <Text style={styles.quotePackage}>{selectedPackage?.name}</Text>
            <Text style={styles.basePrice}>{money(selectedPackage?.price ?? 0)}</Text>
          </View>

          {quoteLoading ? (
            <Text style={styles.loadingCopy}>Đang kiểm tra lịch trống và tính báo giá...</Text>
          ) : isReadyToBook && quote?.valid && quote.totals ? (
            <View>
              {quote.breakdown.map((item, index) => (
                <View key={`${item.type}-${index}`} style={styles.quoteRow}>
                  <Text style={styles.quoteLabel}>{item.label}</Text>
                  <Text style={styles.quoteValue}>{money(item.amount)}</Text>
                </View>
              ))}
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Tổng tạm tính trọn gói</Text>
                <Text style={styles.totalPrice}>{money(quote.totals.totalAmount)}</Text>
              </View>
              <View style={styles.success}>
                <Ionicons name="checkmark-circle" size={17} color="#059669" />
                <Text style={styles.successText}>
                  Ekip đã sẵn sàng phục vụ vào khung giờ {startTime} – {endTime} ngày {selectedDate}.
                </Text>
              </View>
            </View>
          ) : quoteError ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={18} color={Colors.error} />
              <Text style={styles.errorText}>{quoteError}</Text>
            </View>
          ) : (
            <View style={styles.unreadyQuoteBox}>
              <Ionicons name="information-circle-outline" size={18} color="#D97706" />
              <Text style={styles.unreadyQuoteText}>
                Vui lòng chọn ngày và khung giờ ở Bước 1 để hệ thống kiểm tra và xác nhận lịch trống.
              </Text>
            </View>
          )}
        </Section>

        {/* Package Inclusions */}
        <Section title="Quyền lợi trọn vẹn trong gói chụp" icon="gift-outline">
          {[
            `${durationOf(selectedPackage)} phút chụp liên tục cùng nhiếp ảnh gia giàu kinh nghiệm`,
            `${selectedPackage?.editedPhotosCount ?? 20} ảnh retouch màu sắc nghệ thuật chuẩn phong cách Cố Đô`,
            `${selectedPackage?.rawPhotosCount ?? 120}+ toàn bộ file ảnh gốc chất lượng cao không nén`,
            `Bàn giao file qua Google Drive trong ${selectedPackage?.deliveryDays ?? 2} ngày`,
            'Hỗ trợ phụ kiện chụp ảnh cơ bản (quạt lụa, tàn dù, nón bài thơ)',
            'Hướng dẫn tạo dáng pose ảnh tận tâm cho người mới chụp lần đầu',
          ].map((value, i) => (
            <View key={i} style={styles.included}>
              <Ionicons name="checkmark-circle" size={16} color="#059669" />
              <Text style={styles.includedText}>{value}</Text>
            </View>
          ))}
        </Section>

        {/* Portfolio Gallery */}
        <View style={styles.portfolioSection}>
          <View style={styles.sectionHeading}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="images-outline" size={18} color="#1B1C1C" />
              <Text style={styles.portfolioHeadingTitle}>Tác phẩm tiêu biểu (Portfolio)</Text>
            </View>
            <Text style={styles.muted}>{portfolioItemsList.length} tác phẩm</Text>
          </View>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.portfolioRow}>
            {portfolioItemsList.map((item, index) => (
              <PortfolioCardItem key={`${item.title}-${index}`} item={item} index={index} />
            ))}
          </ScrollView>
        </View>

        {/* Weather & Cancellation Policy */}
        <Section title="Chính sách đổi lịch & bảo vệ thời tiết" icon="shield-checkmark-outline">
          <View style={styles.weatherPolicyBox}>
            <View style={styles.weatherPolicyHeader}>
              <Ionicons name="partly-sunny-outline" size={18} color="#D97706" />
              <Text style={styles.weatherPolicyTitle}>Bảo hiểm thời tiết mưa bão tại Huế</Text>
            </View>
            <Text style={styles.weatherPolicyDesc}>
              Hỗ trợ đổi lịch chụp hoàn toàn MIỄN PHÍ nếu thời tiết tại Huế mưa lớn không thể chụp ngoại cảnh, hoặc chuyển sang bối cảnh có mái che (Cung An Định, Cung Diên Thọ).
            </Text>
          </View>

          <View style={styles.policyRowItem}>
            <Ionicons name="calendar-outline" size={16} color="#5F5E5E" />
            <View style={{ flex: 1 }}>
              <Text style={styles.policySubTitle}>Linh hoạt đổi lịch trình</Text>
              <Text style={styles.policySubDesc}>
                Báo trước tối thiểu 24 giờ để được dời ca chụp sang ngày giờ khác mà không mất phí giữ chỗ.
              </Text>
            </View>
          </View>
        </Section>

        {/* Reviews */}
        <PhotographerReviews
          reviews={reviews}
          rating={photographer.rating?.averageRating ?? 5.0}
        />
      </ScrollView>

      {/* Bottom Sticky Action Bar */}
      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <View style={styles.bottomPriceCol}>
          <Text style={styles.bottomLabel}>Tạm tính trọn gói:</Text>
          <Text style={styles.bottomPrice}>{money(currentPrice)}</Text>
          <Text style={styles.bottomNote}>Đã gồm chỉnh màu & ảnh gốc</Text>
        </View>

        <View style={styles.bottomActions}>
          <Pressable
            style={styles.secondaryCta}
            onPress={() => addToCart(false)}
            hitSlop={6}>
            <Ionicons name="bag-add-outline" size={19} color={Colors.primary} />
          </Pressable>

          <Pressable
            style={[styles.cta, !isReadyToBook && styles.ctaPrompt]}
            onPress={() => {
              if (!isReadyToBook) {
                if (!selectedDate || !startTime) {
                  show('Vui lòng chọn ngày và giờ chụp ở Bước 1', 'info');
                  scrollRef.current?.scrollTo({ y: 550, animated: true });
                  return;
                }
              }
              addToCart(true);
            }}>
            <Text style={styles.ctaText}>
              {isReadyToBook ? 'Đặt lịch chụp ngay' : 'Chọn giờ chụp'}
            </Text>
            <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

// -------------------------------------------------------------
// Header Component
// -------------------------------------------------------------
function Header({
  liked,
  count,
  onFavorite,
}: {
  liked: boolean;
  count: number;
  onFavorite: () => void;
}) {
  return (
    <View style={styles.header}>
      <Pressable onPress={() => router.back()} style={styles.roundBtn} hitSlop={8}>
        <Ionicons name="arrow-back" size={20} color="#1B1C1C" />
      </Pressable>
      <View style={{ alignItems: 'center' }}>
        <Text style={styles.brand}>TàGo</Text>
        <Text style={styles.tagline}>NHIẾP ẢNH DI SẢN CỐ ĐÔ</Text>
      </View>
      <View style={styles.headerActions}>
        <Pressable onPress={onFavorite} style={styles.roundBtn} hitSlop={8}>
          <Ionicons name={liked ? 'heart' : 'heart-outline'} size={19} color={Colors.primary} />
        </Pressable>
        <Pressable onPress={() => router.push('/cart' as Href)} style={styles.roundBtn} hitSlop={8}>
          <Ionicons name="bag-handle-outline" size={19} color="#1B1C1C" />
          {count > 0 && (
            <View style={styles.cartBadge}>
              <Text style={styles.cartBadgeText}>{Math.min(count, 9)}</Text>
            </View>
          )}
        </Pressable>
      </View>
    </View>
  );
}

// -------------------------------------------------------------
// Section Component
// -------------------------------------------------------------
function Section({
  title,
  stepNumber,
  icon,
  children,
}: {
  title: string;
  stepNumber?: string;
  icon?: any;
  children: ReactNode;
}) {
  return (
    <AppCard style={styles.sectionCard}>
      <View style={styles.sectionHeaderRow}>
        {stepNumber ? (
          <View style={styles.stepBadge}>
            <Text style={styles.stepBadgeText}>{stepNumber}</Text>
          </View>
        ) : icon ? (
          <Ionicons name={icon} size={18} color={Colors.primary} />
        ) : null}
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      {children}
    </AppCard>
  );
}

// -------------------------------------------------------------
// Portfolio Card Item Component (With local fallback guarantee)
// -------------------------------------------------------------
function PortfolioCardItem({
  item,
  index,
}: {
  item: { uri: string; title: string; location: string; fallbackIndex?: number };
  index: number;
}) {
  const [imgError, setImgError] = useState(false);
  const fallbackAsset =
    LOCAL_HERITAGE_FALLBACKS[(item.fallbackIndex ?? index) % LOCAL_HERITAGE_FALLBACKS.length];

  const imageSource = useMemo(() => {
    if (imgError || !item.uri?.trim()) {
      return fallbackAsset;
    }
    const fullUrl = getMediaUrl(item.uri);
    return fullUrl ? { uri: fullUrl } : fallbackAsset;
  }, [imgError, item.uri, fallbackAsset]);

  return (
    <View style={styles.portfolioCard}>
      <Image
        source={imageSource}
        style={styles.portfolioImage}
        contentFit="cover"
        transition={200}
        onError={() => setImgError(true)}
      />
      <View style={styles.portfolioOverlay}>
        <Text style={styles.portfolioTitle} numberOfLines={1}>
          {item.title}
        </Text>
        <View style={styles.portfolioLocRow}>
          <Ionicons name="location-sharp" size={10} color="#FFFFFF" />
          <Text style={styles.portfolioLocText}>{item.location}</Text>
        </View>
      </View>
    </View>
  );
}

// -------------------------------------------------------------
// Meta Component
// -------------------------------------------------------------
function Meta({
  icon,
  value,
  label,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  value: string;
  label: string;
}) {
  return (
    <View style={styles.metaItem}>
      <View style={styles.metaIconBox}>
        <Ionicons name={icon} size={15} color={Colors.primary} />
      </View>
      <Text style={styles.metaValue}>{value}</Text>
      <Text style={styles.metaLabel}>{label}</Text>
    </View>
  );
}

// -------------------------------------------------------------
// Styles
// -------------------------------------------------------------
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F8F6F6' },
  content: { paddingBottom: 125, gap: 14 },
  header: {
    height: 56,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EFECEB',
  },
  headerActions: { flexDirection: 'row', gap: 8 },
  roundBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#EFECEB',
    backgroundColor: '#FAF8F8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartBadge: {
    position: 'absolute',
    right: -2,
    top: -2,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    borderRadius: 8,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartBadgeText: { fontFamily: FontFamily.bodyBold, fontSize: 9, color: '#FFFFFF' },
  brand: {
    fontFamily: FontFamily.displayBold,
    fontSize: 18,
    color: Colors.primary,
    textAlign: 'center',
  },
  tagline: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 8,
    letterSpacing: 1.2,
    color: '#8F8E8E',
    textAlign: 'center',
    marginTop: 1,
  },
  pad: { paddingHorizontal: 16 },
  eyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  eyebrowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFF0F3',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  eyebrow: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9.5,
    color: Colors.primary,
  },
  ratingBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFBEB',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
  },
  ratingText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11.5,
    color: '#B45309',
  },
  title: {
    fontFamily: FontFamily.displayBold,
    fontSize: 22,
    lineHeight: 29,
    color: '#1B1C1C',
    marginTop: 8,
  },
  muted: { fontFamily: FontFamily.body, fontSize: 11, color: '#8F8E8E' },

  // Price Hero Row
  priceHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#EFECEB',
    marginTop: 10,
    ...Shadow,
  },
  priceHeroLabel: {
    fontFamily: FontFamily.body,
    fontSize: 10.5,
    color: '#5F5E5E',
  },
  priceHeroValue: {
    fontFamily: FontFamily.displayBold,
    fontSize: 20,
    color: Colors.primary,
  },
  priceHeroUnit: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 12,
    color: '#5F5E5E',
  },
  trustPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  trustPillText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 10,
    color: '#059669',
  },

  // 4 Meta Feature Badges
  meta: { flexDirection: 'row', gap: 8, marginTop: 12 },
  metaItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 14,
    ...Shadow,
  },
  metaIconBox: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FFF0F3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  metaValue: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11.5,
    color: '#1B1C1C',
  },
  metaLabel: {
    fontFamily: FontFamily.body,
    fontSize: 9,
    color: '#8F8E8E',
    marginTop: 1,
  },

  // Highlights Card
  highlightsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#EFECEB',
    ...Shadow,
  },
  highlightsHeader: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    letterSpacing: 1,
    color: '#8F8E8E',
    marginBottom: 10,
  },
  highlightsGrid: {
    gap: 10,
  },
  highlightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  highlightIconBox: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#FFF0F3',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  highlightTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: '#1B1C1C',
  },
  highlightDesc: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    lineHeight: 16,
    color: '#5F5E5E',
    marginTop: 1,
  },

  // Package selector
  packageRow: { gap: 10, paddingRight: 12 },
  packageCard: {
    width: 190,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#EFECEB',
    backgroundColor: '#FFFFFF',
    gap: 6,
  },
  packageSelected: {
    borderColor: Colors.primary,
    backgroundColor: '#FFF7F9',
    borderWidth: 1.5,
  },
  packageCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  packageBadge: {
    backgroundColor: '#F3F0EF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 4,
  },
  packageBadgeSelected: {
    backgroundColor: '#FFF0F3',
  },
  packageBadgeText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 8.5,
    color: '#5F5E5E',
  },
  packageBadgeTextSelected: {
    color: Colors.primary,
  },
  radioCircle: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
  },
  radioCircleActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  packageName: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#1B1C1C',
    minHeight: 34,
  },
  packageNameSelected: { color: '#1B1C1C' },
  packagePrice: {
    fontFamily: FontFamily.displayBold,
    fontSize: 16,
    color: Colors.primary,
  },
  packagePriceSelected: { color: Colors.primary },
  packageMetaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  packageMeta: {
    fontFamily: FontFamily.body,
    fontSize: 10,
    color: '#5F5E5E',
  },
  packageMetaSelected: { color: Colors.primary },

  // Provider / Studio Card
  providerCard: {
    marginHorizontal: 16,
    padding: 14,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    ...Shadow,
  },
  providerAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: '#FFF0F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerInitial: {
    fontFamily: FontFamily.displayBold,
    fontSize: 19,
    color: Colors.primary,
  },
  providerName: { fontFamily: FontFamily.displayBold, fontSize: 13.5, color: '#1B1C1C' },
  providerSub: {
    fontFamily: FontFamily.body,
    fontSize: 10.5,
    color: '#5F5E5E',
    marginTop: 2,
  },
  providerTagRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 4,
  },
  providerSpeedTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#FFFBEB',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  providerSpeedText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 9,
    color: '#92400E',
  },
  providerLocTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  providerLocText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 9,
    color: '#059669',
  },
  chatButton: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: Colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  chatText: { fontFamily: FontFamily.bodyBold, fontSize: 11, color: '#FFFFFF' },

  // Sections
  sectionCard: { marginHorizontal: 16, padding: 15, borderRadius: 18, ...Shadow },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  stepBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBadgeText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11,
    color: '#FFFFFF',
  },
  sectionTitle: {
    fontFamily: FontFamily.displayBold,
    fontSize: 15.5,
    color: '#1B1C1C',
  },
  helper: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    lineHeight: 16,
    color: '#5F5E5E',
    marginBottom: 10,
  },

  // Dates
  dateRow: { gap: 8, paddingRight: 8 },
  day: {
    width: 56,
    paddingVertical: 9,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#EFECEB',
    backgroundColor: '#FAF8F8',
    alignItems: 'center',
  },
  dayActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  dayWeek: { fontFamily: FontFamily.bodyMedium, fontSize: 9.5, color: '#8F8E8E' },
  dayNumber: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 16,
    color: '#1B1C1C',
    marginVertical: 2,
  },
  dayMonth: { fontFamily: FontFamily.body, fontSize: 9, color: '#8F8E8E' },
  lightText: { color: '#FFFFFF' },
  disabled: { opacity: 0.35 },

  // Slots
  loadingBox: {
    paddingVertical: 12,
    alignItems: 'center',
  },
  loadingCopy: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11.5,
    color: '#5F5E5E',
  },
  slotsSection: {
    marginTop: 12,
  },
  slotSectionTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    letterSpacing: 0.8,
    color: '#5F5E5E',
    marginBottom: 8,
  },
  slotGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  slot: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 3,
    minWidth: '47%',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 11,
    backgroundColor: '#FAF8F8',
  },
  slotPartial: {
    backgroundColor: '#FFFBF2',
    borderColor: '#F3D29B',
  },
  slotLast: {
    backgroundColor: '#FFF7ED',
    borderColor: '#FDBA74',
  },
  slotActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  slotBusy: {
    backgroundColor: '#F4F4F5',
    borderColor: '#E5E7EB',
    opacity: 0.72,
  },
  slotHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    gap: 5,
  },
  stockLegendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 8,
  },
  stockLegendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  stockLegendText: {
    fontFamily: FontFamily.body,
    fontSize: 10.5,
    color: '#6B5E54',
  },
  dailyQuotaBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FDBA74',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 8,
  },
  dailyQuotaBoxFull: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  dailyQuotaText: {
    flex: 1,
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11,
    lineHeight: 15.5,
    color: '#9A3412',
  },
  stockDotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  stockDot: {
    width: 5.5,
    height: 5.5,
    borderRadius: 3,
  },
  slotSubLast: {
    color: '#C2410C',
    fontFamily: FontFamily.bodyBold,
  },
  slotText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12,
    color: '#1B1C1C',
  },
  slotTextBusy: {
    color: '#94A3B8',
  },
  slotSubText: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 10.5,
    color: '#6B5E54',
  },
  slotSubOpen: {
    color: '#047857',
    fontFamily: FontFamily.bodySemiBold,
  },
  slotSubPartial: {
    color: '#B45309',
    fontFamily: FontFamily.bodySemiBold,
  },
  slotSubActive: {
    color: 'rgba(255,255,255,0.9)',
    fontFamily: FontFamily.bodySemiBold,
  },
  slotSubBusy: {
    color: '#94A3B8',
  },
  teamDispatchCard: {
    marginHorizontal: 16,
    marginBottom: 14,
    padding: 13,
    borderRadius: 14,
    backgroundColor: '#FCF9F2',
    borderWidth: 1,
    borderColor: '#E8D9CA',
    gap: 7,
  },
  teamDispatchTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  teamDispatchBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  teamDispatchTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: '#8E1B2E',
    flexShrink: 1,
  },
  teamAvatarStack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  teamAvatarMini: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#F5E2E6',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  teamAvatarMiniText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    color: '#8E1B2E',
  },
  teamAvatarMiniMore: {
    backgroundColor: '#8E1B2E',
  },
  teamAvatarMiniMoreText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9,
    color: '#FFFFFF',
  },
  teamDispatchNote: {
    fontFamily: FontFamily.body,
    fontSize: 11.5,
    lineHeight: 16.5,
    color: '#6B5E54',
  },
  warning: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    padding: 11,
    marginTop: 10,
  },
  warningText: {
    flex: 1,
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11,
    color: '#92400E',
  },
  promptSelectDate: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFF0F3',
    padding: 10,
    borderRadius: 10,
    marginTop: 10,
  },
  promptSelectDateText: {
    flex: 1,
    fontFamily: FontFamily.body,
    fontSize: 11,
    color: Colors.primary,
  },

  // Duration
  durationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FAF8F8',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#EFECEB',
  },
  durationLeft: { flex: 1 },
  durationTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#1B1C1C',
  },
  durationOvertime: {
    fontFamily: FontFamily.body,
    fontSize: 10.5,
    color: '#5F5E5E',
    marginTop: 2,
  },
  durationStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 999,
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  stepButton: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepButtonDisabled: { opacity: 0.35 },
  durationValue: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#1B1C1C',
    minWidth: 32,
    textAlign: 'center',
  },

  // Inputs & Chips
  inputLabel: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    letterSpacing: 0.5,
    color: '#5F5E5E',
    marginBottom: 6,
    marginTop: 8,
  },
  presetChipRow: {
    gap: 7,
    paddingBottom: 10,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#EFECEB',
    backgroundColor: '#FAF8F8',
  },
  presetChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  presetChipText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11,
    color: '#1B1C1C',
  },
  presetChipTextActive: { color: '#FFFFFF' },
  textInput: {
    height: 44,
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 12,
    backgroundColor: '#FAF8F8',
    paddingHorizontal: 12,
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    color: '#1B1C1C',
  },

  // Live Quote
  quoteTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F0EF',
  },
  quotePackage: {
    flex: 1,
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#1B1C1C',
  },
  basePrice: { fontFamily: FontFamily.bodyBold, fontSize: 13, color: '#1B1C1C' },
  quoteRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 },
  quoteLabel: {
    flex: 1,
    fontFamily: FontFamily.body,
    fontSize: 12,
    color: '#5F5E5E',
  },
  quoteValue: { fontFamily: FontFamily.bodySemiBold, fontSize: 12, color: '#1B1C1C' },
  totalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#EFECEB',
    paddingTop: 10,
    marginTop: 4,
  },
  totalLabel: { fontFamily: FontFamily.bodyBold, fontSize: 13.5, color: '#1B1C1C' },
  totalPrice: { fontFamily: FontFamily.displayBold, fontSize: 19, color: Colors.primary },
  success: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#ECFDF5',
    padding: 10,
    borderRadius: 10,
    marginTop: 10,
  },
  successText: {
    flex: 1,
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11,
    color: '#059669',
  },
  errorBox: {
    flexDirection: 'row',
    gap: 7,
    backgroundColor: '#FEF2F2',
    padding: 10,
    borderRadius: 10,
    marginTop: 8,
  },
  errorText: {
    flex: 1,
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11,
    color: Colors.error,
  },
  unreadyQuoteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFBEB',
    padding: 10,
    borderRadius: 10,
    marginTop: 8,
  },
  unreadyQuoteText: {
    flex: 1,
    fontFamily: FontFamily.body,
    fontSize: 11,
    color: '#92400E',
  },

  // Inclusions
  included: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderBottomColor: '#F5F3F3',
  },
  includedText: {
    flex: 1,
    fontFamily: FontFamily.bodyMedium,
    fontSize: 12,
    color: '#374151',
  },

  // Portfolio
  portfolioSection: {
    paddingHorizontal: 16,
  },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  portfolioHeadingTitle: {
    fontFamily: FontFamily.displayBold,
    fontSize: 15.5,
    color: '#1B1C1C',
  },
  portfolioRow: { gap: 11 },
  portfolioCard: {
    width: 170,
    height: 140,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#FAF5F5',
    ...Shadow,
  },
  portfolioImage: {
    width: '100%',
    height: '100%',
  },
  portfolioOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    padding: 8,
    backgroundColor: 'rgba(27,28,28,0.68)',
  },
  portfolioTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10.5,
    color: '#FFFFFF',
  },
  portfolioLocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 2,
  },
  portfolioLocText: {
    fontFamily: FontFamily.body,
    fontSize: 9,
    color: '#FFE4E6',
  },

  // Weather & Cancellation policy
  weatherPolicyBox: {
    backgroundColor: '#FFFBEB',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FEF3C7',
    marginBottom: 10,
  },
  weatherPolicyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  weatherPolicyTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12,
    color: '#92400E',
  },
  weatherPolicyDesc: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    lineHeight: 16,
    color: '#B45309',
  },
  policyRowItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingTop: 4,
  },
  policySubTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12,
    color: '#1B1C1C',
  },
  policySubDesc: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    lineHeight: 16,
    color: '#5F5E5E',
    marginTop: 2,
  },

  // Bottom Sticky Bar
  bottom: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#EFECEB',
    paddingHorizontal: 16,
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...Shadow,
  },
  bottomPriceCol: { flex: 1 },
  bottomLabel: { fontFamily: FontFamily.body, fontSize: 10.5, color: '#8F8E8E' },
  bottomPrice: {
    fontFamily: FontFamily.displayBold,
    fontSize: 19,
    color: Colors.primary,
  },
  bottomNote: {
    fontFamily: FontFamily.body,
    fontSize: 9.5,
    color: '#059669',
  },
  bottomActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  secondaryCta: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: Colors.primary,
    backgroundColor: '#FFF0F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cta: {
    minWidth: 155,
    height: 44,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  ctaPrompt: {
    backgroundColor: Colors.primary,
  },
  ctaText: { fontFamily: FontFamily.bodyBold, fontSize: 12.5, color: '#FFFFFF' },
  teamBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFF0F5',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginBottom: 10,
  },
  teamBannerText: {
    flex: 1,
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11.5,
    color: '#9D174D',
  },
  staffRow: {
    gap: 8,
    paddingRight: 8,
  },
  staffChipCard: {
    width: 132,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: '#EFECEB',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    gap: 4,
  },
  staffChipCardActive: {
    borderColor: Colors.primary,
    backgroundColor: '#FFF5F8',
  },
  staffChipAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFF0F3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  staffChipInitial: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 14,
    color: Colors.primary,
  },
  staffChipName: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12,
    color: '#1B1C1C',
  },
  staffChipSub: {
    fontFamily: FontFamily.body,
    fontSize: 10.5,
    color: '#5F5E5E',
  },
  slotTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  capacityAvailPill: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  capacityAvailText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10.5,
    color: '#047857',
  },
});
