import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { bookingApi } from '@/apis/bookingApi';
import { productApi } from '@/apis/productApi';
import { FontFamily } from '@/constants/theme';
import { useToast } from '@/contexts/ToastContext';
import type { Booking } from '@/types/booking';
import type { Product } from '@/types/product';
import { getApiErrorMessage } from '@/utils/apiError';
import { getMediaUrl } from '@/utils/media';
import {
  formatOverdueDuration,
  getBookingDueSoonInfo,
  getBookingOverdueMinutes,
  isBookingOverdue,
  isProductItem,
} from '@/utils/rentalState';

interface CustomerOverdueDominoSectionProps {
  booking: Booking;
  storeName?: string;
  storeAddress?: string;
  canRequestReturn?: boolean;
  onRequestReturn?: () => void;
  onRefresh?: () => Promise<void> | void;
}

type ConfirmChoice =
  | { action: 'SELECT_ALTERNATIVE'; product: Product }
  | { action: 'REFUND_100%' }
  | null;

export function CustomerOverdueDominoSection({
  booking,
  storeName = 'Cửa hàng đối tác',
  storeAddress,
  canRequestReturn = false,
  onRequestReturn,
  onRefresh,
}: CustomerOverdueDominoSectionProps) {
  const { show } = useToast();
  const [alternatives, setAlternatives] = useState<Product[]>([]);
  const [loadingAlts, setLoadingAlts] = useState(false);
  const [confirmChoice, setConfirmChoice] = useState<ConfirmChoice>(null);
  const [submitting, setSubmitting] = useState(false);

  const domino = booking.dominoRecovery;
  const altIdsKey = Array.isArray(domino?.alternativeProductIds)
    ? domino.alternativeProductIds.join(',')
    : '';

  useEffect(() => {
    if (domino?.status !== 'OFFERED' || !altIdsKey) {
      setAlternatives([]);
      return;
    }
    const ids = altIdsKey.split(',').filter(Boolean);
    let cancelled = false;
    setLoadingAlts(true);

    Promise.all(ids.map((id) => productApi.detail(id).catch(() => null)))
      .then((list) => {
        if (!cancelled) {
          setAlternatives(list.filter((item): item is Product => Boolean(item)));
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingAlts(false);
      });

    return () => {
      cancelled = true;
    };
  }, [domino?.status, altIdsKey]);

  const bStatus = String(booking.status || '').toUpperCase();
  const tracking = booking.overdueTracking;
  const itemsDeposit = Array.isArray(booking.items)
    ? booking.items.reduce(
        (sum, it) =>
          sum + (isProductItem(it) ? Number(it.depositAmount || 0) * Number(it.quantity || 1) : 0),
        0,
      )
    : 0;
  const depositFee = Number(booking.pricingSummary?.depositTotal ?? itemsDeposit ?? 0);
  const perIntervalFee = Math.max(1000, Math.round((depositFee || 100000) * 0.1));
  const resolvedLateFee = Math.min(
    Number(tracking?.calculatedLateFee ?? booking.pricingSummary?.lateFee ?? 0),
    depositFee > 0 ? depositFee : Number(tracking?.maxLateFeeCap ?? 0),
  );
  const maxLateFeeCap = Number(
    tracking?.maxLateFeeCap ?? Math.floor((depositFee || 100000) * 0.5),
  );
  const overdueNow = isBookingOverdue(booking);
  const minutesOverdue = getBookingOverdueMinutes(booking);
  const dueSoon = getBookingDueSoonInfo(booking);

  const isCompletedOrReturned = ['COMPLETED', 'RETURNED'].includes(bStatus);
  const wasSettledOverdue =
    isCompletedOrReturned && (Boolean(tracking?.isOverdue) || resolvedLateFee > 0);
  const resolvedDepositRefund =
    typeof tracking?.depositRefundedAmount === 'number' && tracking.depositRefundedAmount > 0
      ? tracking.depositRefundedAmount
      : Math.max(0, depositFee - resolvedLateFee);

  const executeDominoChoice = async () => {
    if (!confirmChoice) return;
    setSubmitting(true);
    try {
      if (confirmChoice.action === 'SELECT_ALTERNATIVE') {
        await bookingApi.resolveDominoChoice(booking._id, {
          action: 'SELECT_ALTERNATIVE',
          alternativeProductId: confirmChoice.product._id,
        });
        show(
          `Đã đổi sang mẫu "${confirmChoice.product.name}" miễn phí thành công!`,
          'success',
        );
      } else {
        await bookingApi.resolveDominoChoice(booking._id, {
          action: 'REFUND_100%',
        });
        show('Đã hủy đơn và hoàn trả 100% tiền cọc + phí thuê cho bạn.', 'success');
      }
      setConfirmChoice(null);
      await onRefresh?.();
    } catch (err) {
      show(getApiErrorMessage(err, 'Không thể xử lý yêu cầu Domino Recovery'), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (
    !dueSoon &&
    !overdueNow &&
    !wasSettledOverdue &&
    bStatus !== 'LOST_ITEM' &&
    !domino?.hasConflict
  ) {
    return null;
  }

  return (
    <View style={styles.wrap}>
      {/* 1. Reminder Before Return Deadline (<= 24h) */}
      {dueSoon && (
        <View style={styles.dueSoonCard}>
          <View style={styles.headerRow}>
            <View style={styles.titleRow}>
              <Ionicons name="time-outline" size={18} color="#B45309" />
              <Text style={styles.dueSoonTitle}>NHẮC HẠN TRẢ CỔ PHỤC</Text>
            </View>
            <View style={styles.dueSoonPill}>
              <Text style={styles.dueSoonPillText}>
                {dueSoon.hoursLeft >= 1
                  ? `Còn ${Math.ceil(dueSoon.hoursLeft)} giờ`
                  : `Còn ${dueSoon.minutesLeft} phút`}
              </Text>
            </View>
          </View>
          <Text style={styles.dueSoonBody}>
            Đơn #{booking.bookingCode} sắp đến hạn hoàn trả để nhận lại 100% tiền cọc (
            {depositFee.toLocaleString('vi-VN')}đ) và tránh phát sinh phí trễ hạn.
          </Text>
          {canRequestReturn && onRequestReturn ? (
            <Pressable
              style={({ pressed }) => [styles.dueSoonBtn, pressed && styles.pressed]}
              onPress={onRequestReturn}
            >
              <Ionicons name="return-up-back-outline" size={16} color="#FFFFFF" />
              <Text style={styles.dueSoonBtnText}>Gửi yêu cầu trả áo ngay</Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {/* 2. Active Overdue Alert Banner */}
      {overdueNow && (
        <View style={styles.overdueCard}>
          <View style={styles.headerRow}>
            <View style={styles.titleRow}>
              <Ionicons name="warning" size={18} color="#DC2626" />
              <Text style={styles.overdueTitle}>ĐƠN THUÊ ÁO DÀI ĐANG QUÁ HẠN TRẢ</Text>
            </View>
            <View style={styles.overduePill}>
              <Text style={styles.overduePillText}>
                Trễ {formatOverdueDuration(minutesOverdue)}
              </Text>
            </View>
          </View>

          <View style={styles.overdueDetails}>
            <Text style={styles.overdueLine}>
              • <Text style={styles.boldText}>Phí quá hạn:</Text> Tính lũy tiến{' '}
              <Text style={styles.boldText}>+10% tiền cọc / 30 phút</Text> (+
              {perIntervalFee.toLocaleString('vi-VN')}đ/30p). Phạt hiện tại:{' '}
              <Text style={styles.dangerMoney}>
                {resolvedLateFee.toLocaleString('vi-VN')}đ
              </Text>{' '}
              (áp trần 50% cọc: {maxLateFeeCap.toLocaleString('vi-VN')}đ).
            </Text>
            <Text style={styles.overdueLine}>
              • <Text style={styles.boldText}>Chế tài hệ thống:</Text>{' '}
              {tracking?.accountRestrictedAt ? (
                <Text style={styles.dangerMoney}>
                  Tài khoản của bạn đã bị tạm khóa quyền đặt đơn mới (Mốc T+2h).
                </Text>
              ) : (
                'Tài khoản sẽ tự động tạm khóa quyền đặt đơn mới nếu trễ quá 2 giờ.'
              )}
            </Text>
            <Text style={styles.overdueLine}>
              • Vui lòng mang áo đến trả tại <Text style={styles.boldText}>{storeName}</Text>
              {storeAddress ? ` (${storeAddress})` : ''} để hoàn tất đối soát cọc.
            </Text>
          </View>

          {canRequestReturn && onRequestReturn ? (
            <Pressable
              style={({ pressed }) => [styles.overdueReturnBtn, pressed && styles.pressed]}
              onPress={onRequestReturn}
            >
              <Ionicons name="camera-outline" size={16} color="#FFFFFF" />
              <Text style={styles.overdueReturnBtnText}>Gửi yêu cầu trả áo ngay</Text>
            </Pressable>
          ) : null}
        </View>
      )}

      {/* 3. Post-return Overdue Settlement Breakdown */}
      {wasSettledOverdue && (
        <View style={styles.settledCard}>
          <View style={styles.headerRow}>
            <View style={styles.titleRow}>
              <Ionicons name="receipt-outline" size={18} color="#B45309" />
              <Text style={styles.settledTitle}>ĐỐI SOÁT PHÍ QUÁ HẠN TRẢ ÁO</Text>
            </View>
            {minutesOverdue > 0 && (
              <View style={styles.dueSoonPill}>
                <Text style={styles.dueSoonPillText}>
                  Trễ {formatOverdueDuration(minutesOverdue)}
                </Text>
              </View>
            )}
          </View>
          <Text style={styles.settledText}>
            • Do trả đồ quá hạn, hệ thống{' '}
            {bStatus === 'COMPLETED' ? 'đã khấu trừ' : 'sẽ khấu trừ'} phí phạt{' '}
            <Text style={{ fontFamily: FontFamily.bodyBold, color: '#B45309' }}>
              -{resolvedLateFee.toLocaleString('vi-VN')}đ
            </Text>{' '}
            từ tiền cọc ({depositFee.toLocaleString('vi-VN')}đ).
          </Text>
          <Text style={styles.settledText}>
            • Tiền cọc còn lại {bStatus === 'COMPLETED' ? 'đã hoàn trả' : 'sẽ hoàn trả'} cho bạn:{' '}
            <Text style={{ fontFamily: FontFamily.bodyBold, color: '#059669' }}>
              {resolvedDepositRefund.toLocaleString('vi-VN')}đ
            </Text>
            .
          </Text>
        </View>
      )}

      {/* 4. Lost Item Sanctions Card */}
      {bStatus === 'LOST_ITEM' && (
        <View style={styles.lostCard}>
          <View style={styles.titleRow}>
            <Ionicons name="close-circle" size={19} color="#F87171" />
            <Text style={styles.lostTitle}>
              ĐƠN HÀNG ĐÃ XÁC NHẬN MẤT TRANG PHỤC (LOST_ITEM)
            </Text>
          </View>
          <Text style={styles.lostBody}>
            Do trang phục quá hạn và không thể liên lạc, toàn bộ tiền cọc của bạn đã được chuyển
            cho cửa hàng để bồi hoàn giá trị trang phục theo quy chế vận hành TàGo.
          </Text>
        </View>
      )}

      {/* 5. Domino Recovery Card for Customer B */}
      {domino?.hasConflict && (
        <View
          style={[
            styles.dominoCard,
            (domino.status === 'SWAPPED' || domino.status === 'ACCEPTED_ALTERNATIVE') &&
              styles.dominoCardSuccess,
            domino.status === 'REFUNDED' && styles.dominoCardNeutral,
          ]}
        >
          <View style={styles.titleRow}>
            <Ionicons
              name="sparkles"
              size={17}
              color={
                domino.status === 'SWAPPED' || domino.status === 'ACCEPTED_ALTERNATIVE'
                  ? '#16A34A'
                  : domino.status === 'REFUNDED'
                    ? '#475569'
                    : '#D97706'
              }
            />
            <Text
              style={[
                styles.dominoTitle,
                (domino.status === 'SWAPPED' || domino.status === 'ACCEPTED_ALTERNATIVE') && {
                  color: '#166534',
                },
                domino.status === 'REFUNDED' && { color: '#334155' },
              ]}
            >
              THÔNG BÁO DOMINO RECOVERY
            </Text>
          </View>

          {domino.status === 'SWAPPED' && (
            <Text style={[styles.dominoBody, { color: '#15803D' }]}>
              Hệ thống đã tự động điều phối cho bạn một chiếc áo dài dự phòng cùng mẫu & size trống
              lịch do ca thuê trước trả muộn, đảm bảo lịch hẹn của bạn diễn ra đúng giờ.
            </Text>
          )}

          {domino.status === 'ACCEPTED_ALTERNATIVE' && (
            <Text style={[styles.dominoBody, { color: '#15803D' }]}>
              Bạn đã đồng ý đổi sang mẫu trang phục thay thế miễn phí. Cửa hàng đang chuẩn bị áo mới
              theo đúng lịch hẹn.
            </Text>
          )}

          {domino.status === 'REFUNDED' && (
            <Text style={[styles.dominoBody, { color: '#475569' }]}>
              Đơn hàng đã được hủy và hoàn trả 100% tiền cọc và phí thuê do ảnh hưởng từ ca trước.
            </Text>
          )}

          {domino.status === 'OFFERED' && (
            <View style={{ gap: 10 }}>
              <Text style={styles.dominoBody}>
                Do khách thuê ca trước trễ hạn trả trang phục, TàGo gửi tới bạn 2 phương án hỗ trợ
                ưu tiên:
              </Text>

              {loadingAlts ? (
                <ActivityIndicator size="small" color="#D97706" />
              ) : alternatives.length > 0 ? (
                <View style={{ gap: 6 }}>
                  <Text style={styles.altSectionHeading}>
                    Phương án 1: Đổi sang mẫu áo dài tương đương (Miễn phí)
                  </Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.altList}
                  >
                    {alternatives.map((alt) => (
                      <View key={alt._id} style={styles.altCard}>
                        {alt.images?.[0] ? (
                          <Image
                            source={getMediaUrl(alt.images[0])}
                            style={styles.altThumb}
                            contentFit="cover"
                          />
                        ) : (
                          <View style={[styles.altThumb, styles.altThumbFallback]}>
                            <Ionicons name="shirt-outline" size={22} color="#BA0049" />
                          </View>
                        )}
                        <Text style={styles.altName} numberOfLines={2}>
                          {alt.name}
                        </Text>
                        <Text style={styles.altPrice}>
                          {(alt.discountedPrice ?? alt.basePrice ?? 0).toLocaleString('vi-VN')}đ
                        </Text>
                        <Pressable
                          style={({ pressed }) => [styles.altSelectBtn, pressed && styles.pressed]}
                          disabled={submitting}
                          onPress={() =>
                            setConfirmChoice({ action: 'SELECT_ALTERNATIVE', product: alt })
                          }
                        >
                          <Text style={styles.altSelectBtnText}>Đổi mẫu này</Text>
                        </Pressable>
                      </View>
                    ))}
                  </ScrollView>
                </View>
              ) : null}

              <Pressable
                style={({ pressed }) => [styles.refundBtn, pressed && styles.pressed]}
                disabled={submitting}
                onPress={() => setConfirmChoice({ action: 'REFUND_100%' })}
              >
                <Ionicons name="cash-outline" size={16} color="#DC2626" />
                <Text style={styles.refundBtnText}>
                  Phương án 2: Hủy đơn & Nhận hoàn tiền 100%
                </Text>
              </Pressable>

              {confirmChoice && (
                <View style={styles.confirmBox}>
                  <Text style={styles.confirmTitle}>
                    {confirmChoice.action === 'SELECT_ALTERNATIVE'
                      ? `Xác nhận đổi sang "${confirmChoice.product.name}"?`
                      : 'Xác nhận hủy đơn & hoàn tiền 100%?'}
                  </Text>
                  <Text style={styles.confirmDesc}>
                    {confirmChoice.action === 'SELECT_ALTERNATIVE'
                      ? 'Đơn hàng sẽ chuyển sang mẫu trang phục mới mà không phát sinh thêm chi phí.'
                      : 'Hệ thống sẽ hoàn 100% tiền cọc và tiền thuê đã thanh toán về tài khoản của bạn.'}
                  </Text>
                  <View style={styles.confirmActions}>
                    <Pressable
                      style={styles.confirmCancelBtn}
                      onPress={() => setConfirmChoice(null)}
                      disabled={submitting}
                    >
                      <Text style={styles.confirmCancelText}>Xem lại</Text>
                    </Pressable>
                    <Pressable
                      style={[
                        styles.confirmOkBtn,
                        confirmChoice.action === 'REFUND_100%' && { backgroundColor: '#DC2626' },
                      ]}
                      onPress={() => void executeDominoChoice()}
                      disabled={submitting}
                    >
                      {submitting ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.confirmOkText}>
                          {confirmChoice.action === 'SELECT_ALTERNATIVE'
                            ? 'Đồng ý đổi mẫu'
                            : 'Xác nhận hoàn tiền'}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 10,
  },
  pressed: {
    opacity: 0.82,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  dueSoonCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.2,
    borderColor: '#FCD34D',
    gap: 8,
  },
  dueSoonTitle: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#92400E',
  },
  dueSoonPill: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  dueSoonPillText: {
    fontSize: 11,
    fontFamily: FontFamily.bodyBold,
    color: '#B45309',
  },
  dueSoonBody: {
    fontSize: 12,
    fontFamily: FontFamily.bodyMedium,
    color: '#78350F',
    lineHeight: 17,
  },
  dueSoonBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#D97706',
    borderRadius: 11,
    paddingVertical: 10,
  },
  dueSoonBtnText: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#FFFFFF',
  },
  overdueCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    gap: 10,
  },
  overdueTitle: {
    fontSize: 12.5,
    fontFamily: FontFamily.bodyBold,
    color: '#991B1B',
    flex: 1,
  },
  overduePill: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  overduePillText: {
    fontSize: 11,
    fontFamily: FontFamily.bodyBold,
    color: '#B91C1C',
  },
  overdueDetails: {
    gap: 5,
  },
  overdueLine: {
    fontSize: 12,
    fontFamily: FontFamily.bodyMedium,
    color: '#450A0A',
    lineHeight: 18,
  },
  boldText: {
    fontFamily: FontFamily.bodyBold,
  },
  dangerMoney: {
    fontFamily: FontFamily.bodyBold,
    color: '#DC2626',
  },
  overdueReturnBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#DC2626',
    borderRadius: 12,
    paddingVertical: 11,
  },
  overdueReturnBtnText: {
    fontSize: 12.5,
    fontFamily: FontFamily.bodyBold,
    color: '#FFFFFF',
  },
  settledCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.2,
    borderColor: '#FCD34D',
    gap: 6,
  },
  settledTitle: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#92400E',
  },
  settledText: {
    fontSize: 12,
    fontFamily: FontFamily.bodyMedium,
    color: '#78350F',
    lineHeight: 18,
  },
  lostCard: {
    backgroundColor: '#450A0A',
    borderRadius: 16,
    padding: 14,
    gap: 6,
  },
  lostTitle: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#FECACA',
    flex: 1,
  },
  lostBody: {
    fontSize: 12,
    fontFamily: FontFamily.bodyMedium,
    color: '#FCA5A5',
    lineHeight: 18,
  },
  dominoCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#FCD34D',
    gap: 8,
  },
  dominoCardSuccess: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
  },
  dominoCardNeutral: {
    backgroundColor: '#F8FAFC',
    borderColor: '#CBD5E1',
  },
  dominoTitle: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#92400E',
    flex: 1,
  },
  dominoBody: {
    fontSize: 12,
    fontFamily: FontFamily.bodyMedium,
    color: '#78350F',
    lineHeight: 17,
  },
  altSectionHeading: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyBold,
    color: '#92400E',
  },
  altList: {
    gap: 10,
    paddingVertical: 2,
  },
  altCard: {
    width: 148,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 8,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    gap: 5,
  },
  altThumb: {
    width: '100%',
    height: 92,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
  },
  altThumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFF0F3',
  },
  altName: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyBold,
    color: '#1E293B',
    minHeight: 30,
  },
  altPrice: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyBold,
    color: '#BA0049',
  },
  altSelectBtn: {
    backgroundColor: '#881337',
    borderRadius: 8,
    paddingVertical: 7,
    alignItems: 'center',
  },
  altSelectBtnText: {
    fontSize: 11,
    fontFamily: FontFamily.bodyBold,
    color: '#FFFFFF',
  },
  refundBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  refundBtnText: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#DC2626',
  },
  confirmBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 6,
  },
  confirmTitle: {
    fontSize: 12.5,
    fontFamily: FontFamily.bodyBold,
    color: '#0F172A',
  },
  confirmDesc: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#475569',
    lineHeight: 16,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  confirmCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmCancelText: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodySemiBold,
    color: '#475569',
  },
  confirmOkBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: '#881337',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmOkText: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyBold,
    color: '#FFFFFF',
  },
});
