import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { providerApi } from '@/apis/providerApi';
import { FontFamily } from '@/constants/theme';
import { useToast } from '@/contexts/ToastContext';
import { getApiErrorMessage } from '@/utils/apiError';
import {
  formatOverdueDuration,
  getBookingOverdueMinutes,
  isBookingOverdue,
  isPhotographyItem,
} from '@/utils/rentalState';

interface ProviderOverdueSectionProps {
  order: any;
  onOrderUpdated?: () => void;
}

type ActivePanel = 'NONE' | 'REVERSE' | 'LOST' | 'SIMULATE';

const SIMULATE_OPTIONS: Array<{ hours: number; title: string; subtitle: string }> = [
  {
    hours: 1,
    title: 'Trễ 1 giờ (T+1h)',
    subtitle: 'Chuyển OVERDUE & tính phạt quá hạn, chưa khóa tài khoản',
  },
  {
    hours: 3,
    title: 'Trễ 3 giờ (T+3h)',
    subtitle: 'Phạt chạm trần 50% cọc + khóa quyền đặt đơn mới (T+2h)',
  },
  {
    hours: 25,
    title: 'Trễ 25 giờ (T+25h)',
    subtitle: 'Bật đề xuất xác nhận Mất đồ (LOST_ITEM) trên Dashboard',
  },
];

const DOMINO_STATUS_LABELS: Record<string, string> = {
  DETECTED: 'Phát hiện xung đột lịch thuê ca trước',
  SWAPPED: 'Hệ thống đã tự động đổi sang chiếc áo dự phòng cùng mẫu',
  OFFERED: 'Đang chờ khách hàng chọn mẫu thay thế hoặc hoàn tiền 100%',
  ACCEPTED_ALTERNATIVE: 'Khách hàng đã đồng ý đổi sang mẫu áo thay thế',
  REFUNDED: 'Đơn đã hủy & hoàn 100% tiền cho khách do trễ lịch ca trước',
  DISMISSED: 'Đã bỏ qua cảnh báo xung đột Domino',
};

export function ProviderOverdueSection({
  order,
  onOrderUpdated,
}: ProviderOverdueSectionProps) {
  const { show } = useToast();
  const [panel, setPanel] = useState<ActivePanel>('NONE');
  const [busy, setBusy] = useState(false);
  const [contactAttemptsText, setContactAttemptsText] = useState('3');
  const [lostReason, setLostReason] = useState('');
  const [selectedSimHours, setSelectedSimHours] = useState<number>(1);

  if (!order?._id) return null;

  const status = String(order.status || '').toUpperCase();
  const tracking = order.overdueTracking || {};
  const domino = order.dominoRecovery;
  const currentlyOverdue = isBookingOverdue(order);
  const minutesOverdue = getBookingOverdueMinutes(order);

  const itemsDeposit = Array.isArray(order.items)
    ? order.items.reduce(
        (sum: number, it: any) =>
          sum + (isPhotographyItem(it) ? 0 : Number(it?.depositAmount || 0) * Number(it?.quantity || 1)),
        0,
      )
    : 0;
  const depositTotal = Number(
    order.depositTotal ?? order.pricingSummary?.depositTotal ?? itemsDeposit ?? 0,
  );
  const perIntervalFee = Math.max(1000, Math.round((depositTotal || 100000) * 0.1));
  const maxLateFeeCap = Number(
    tracking.maxLateFeeCap ?? Math.floor((depositTotal || 100000) * 0.5),
  );
  const lateFee = Math.min(
    Number(tracking.calculatedLateFee ?? order.pricingSummary?.lateFee ?? 0),
    depositTotal > 0 ? depositTotal : maxLateFeeCap,
  );
  const remainingRefund = Math.max(0, depositTotal - lateFee);

  const isTerminal = [
    'COMPLETED',
    'CANCELLED',
    'REFUNDED',
    'PARTIALLY_REFUNDED',
    'LOST_ITEM',
  ].includes(status);

  const wasSettledOverdue =
    !currentlyOverdue &&
    status !== 'LOST_ITEM' &&
    (Boolean(tracking.reversedAt) ||
      Boolean(tracking.isOverdue) ||
      Number(tracking.calculatedLateFee ?? order.pricingSummary?.lateFee ?? 0) > 0);

  const canSimulate =
    [
      'DEPOSIT_PAID',
      'CONFIRMED',
      'PICKUP_PENDING',
      'PICKED_UP',
      'OVERDUE',
      'RETURN_PENDING',
      'IN_PROGRESS',
      'COMBO_PHOTOS_APPROVED',
    ].includes(status) && !isTerminal;

  const togglePanel = (next: ActivePanel) => {
    setPanel((cur) => (cur === next ? 'NONE' : next));
  };

  const handleConfirmReverse = async () => {
    setBusy(true);
    try {
      const res = await providerApi.reverseOverdue(order._id);
      const deducted = Number(res?.lateFeeDeducted ?? lateFee);
      const refunded = Number(res?.depositRefunded ?? remainingRefund);
      show(
        `Đã đối soát quá hạn! Cộng ví Shop +${deducted.toLocaleString('vi-VN')}đ, hoàn cọc dư ${refunded.toLocaleString('vi-VN')}đ cho khách.`,
        'success',
      );
      setPanel('NONE');
      onOrderUpdated?.();
    } catch (err) {
      show(getApiErrorMessage(err, 'Không thể đối soát đơn quá hạn'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmLost = async () => {
    const attempts = Number(contactAttemptsText.trim() || 0);
    if (!Number.isFinite(attempts) || attempts < 3) {
      show(
        'Theo quy chế sàn TàGo, Shop phải liên hệ khách tối thiểu 3 lần trước khi xác nhận mất đồ.',
        'error',
      );
      return;
    }

    setBusy(true);
    try {
      await providerApi.confirmLostItem(order._id, {
        contactAttempts: Math.floor(attempts),
        reason:
          lostReason.trim() ||
          'Khách hàng không trả áo dài quá 24h và không thể liên lạc được.',
      });
      show(
        'Đã xác nhận mất trang phục (LOST_ITEM) và tịch thu toàn bộ tiền cọc vào ví Shop!',
        'success',
      );
      setPanel('NONE');
      onOrderUpdated?.();
    } catch (err) {
      show(getApiErrorMessage(err, 'Không thể xác nhận mất đồ'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunSimulate = async () => {
    setBusy(true);
    try {
      const res = await providerApi.simulateOverdue(order._id, selectedSimHours);
      const simFee = Number(res?.overdueTracking?.calculatedLateFee ?? 0);
      show(
        `Đã kích hoạt QUÁ HẠN (trễ ${selectedSimHours}h). Phí phạt hiện tại: ${simFee.toLocaleString('vi-VN')}đ.`,
        'info',
      );
      setPanel('NONE');
      onOrderUpdated?.();
    } catch (err) {
      show(getApiErrorMessage(err, 'Không thể giả lập quá hạn lúc này'), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.wrap}>
      {/* 1. Active Overdue Card & Resolution Actions */}
      {currentlyOverdue && (
        <View style={styles.overdueCard}>
          <View style={styles.overdueHeader}>
            <View style={styles.overdueTitleRow}>
              <Ionicons name="alarm" size={18} color="#DC2626" />
              <Text style={styles.overdueTitle}>QUÁ HẠN TRẢ TRANG PHỤC</Text>
            </View>
            <View style={styles.durationPill}>
              <Text style={styles.durationPillText}>
                Trễ {formatOverdueDuration(minutesOverdue)}
              </Text>
            </View>
          </View>

          <View style={styles.feeBox}>
            <View style={styles.feeRow}>
              <Text style={styles.feeLabel}>Tiền cọc gốc đang ký quỹ:</Text>
              <Text style={styles.feeValue}>{depositTotal.toLocaleString('vi-VN')}đ</Text>
            </View>
            <View style={styles.feeRow}>
              <Text style={styles.feeLabel}>Phạt lũy tiến (+10% cọc / 30p):</Text>
              <Text style={styles.feeRate}>
                +{perIntervalFee.toLocaleString('vi-VN')}đ/30p (trần {maxLateFeeCap.toLocaleString('vi-VN')}đ)
              </Text>
            </View>
            <View style={styles.feeRow}>
              <Text style={styles.feeLabelDanger}>Phạt quá hạn tạm tính:</Text>
              <Text style={styles.feeValueDanger}>-{lateFee.toLocaleString('vi-VN')}đ</Text>
            </View>
            <View style={styles.feeDivider} />
            <View style={styles.feeRow}>
              <Text style={styles.feeLabelStrong}>Dự kiến hoàn cọc dư cho khách:</Text>
              <Text style={styles.feeValueSuccess}>
                {remainingRefund.toLocaleString('vi-VN')}đ
              </Text>
            </View>
          </View>

          <View style={styles.sanctionsBox}>
            <Text style={styles.sanctionText}>
              •{' '}
              {tracking.accountRestrictedAt
                ? 'Tài khoản khách đã bị tạm khóa quyền đặt đơn mới (Mốc T+2h).'
                : 'Khách trễ quá 2 giờ sẽ tự động bị tạm khóa quyền đặt đơn mới (T+2h).'}
            </Text>
            {tracking.lostItemProposedAt ? (
              <Text style={styles.sanctionTextStrong}>
                • Đã quá hạn 24 giờ (T+24h): Đủ điều kiện xác nhận Mất đồ (LOST_ITEM) nếu liên hệ bất thành.
              </Text>
            ) : null}
          </View>

          <View style={styles.actionRow}>
            <Pressable
              style={({ pressed }) => [
                styles.settleBtn,
                panel === 'REVERSE' && styles.btnSelected,
                pressed && styles.pressed,
              ]}
              onPress={() => togglePanel('REVERSE')}
              disabled={busy}
            >
              <Ionicons name="cash-outline" size={16} color="#FFFFFF" />
              <Text style={styles.settleBtnText}>Đối soát & Hoàn cọc dư</Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.lostBtn,
                panel === 'LOST' && styles.btnSelected,
                pressed && styles.pressed,
              ]}
              onPress={() => togglePanel('LOST')}
              disabled={busy}
            >
              <Ionicons name="alert-circle-outline" size={16} color="#DC2626" />
              <Text style={styles.lostBtnText}>Xác nhận Mất đồ</Text>
            </Pressable>
          </View>

          {panel === 'REVERSE' && (
            <View style={styles.inlinePanel}>
              <Text style={styles.panelTitle}>Xác nhận đối soát quá hạn & hoàn cọc dư</Text>
              <Text style={styles.panelDesc}>
                Hệ thống sẽ hoàn tất đơn, cộng +{lateFee.toLocaleString('vi-VN')}đ tiền phạt vào Ví & Quyết toán Shop, đồng thời hoàn {remainingRefund.toLocaleString('vi-VN')}đ cọc dư về khách hàng.
              </Text>
              <View style={styles.panelBtnRow}>
                <Pressable
                  style={styles.panelCancelBtn}
                  onPress={() => setPanel('NONE')}
                  disabled={busy}
                >
                  <Text style={styles.panelCancelText}>Đóng</Text>
                </Pressable>
                <Pressable
                  style={styles.panelConfirmAmberBtn}
                  onPress={() => void handleConfirmReverse()}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.panelConfirmText}>Xác nhận đối soát ngay</Text>
                  )}
                </Pressable>
              </View>
            </View>
          )}

          {panel === 'LOST' && (
            <View style={styles.inlinePanel}>
              <Text style={styles.panelTitleDanger}>Xác nhận mất trang phục (LOST_ITEM)</Text>
              <Text style={styles.panelDesc}>
                • Tịch thu 100% cọc ({depositTotal.toLocaleString('vi-VN')}đ) chuyển vào ví Shop.{'\n'}
                • Khóa vĩnh viễn tài khoản khách vi phạm (Blacklist) & ẩn trang phục khỏi kho.
              </Text>
              <Text style={styles.inputLabel}>Số lần liên hệ khách thất bại (tối thiểu 3)</Text>
              <TextInput
                value={contactAttemptsText}
                onChangeText={setContactAttemptsText}
                keyboardType="number-pad"
                placeholder="3"
                placeholderTextColor="#9CA3AF"
                style={styles.input}
              />
              <Text style={styles.inputLabel}>Lý do / Ghi chú biên bản</Text>
              <TextInput
                value={lostReason}
                onChangeText={setLostReason}
                multiline
                placeholder="VD: Gọi 3 lần thuê bao không liên lạc được, quá 24h không trả áo."
                placeholderTextColor="#9CA3AF"
                style={[styles.input, styles.textArea]}
              />
              <View style={styles.panelBtnRow}>
                <Pressable
                  style={styles.panelCancelBtn}
                  onPress={() => setPanel('NONE')}
                  disabled={busy}
                >
                  <Text style={styles.panelCancelText}>Hủy</Text>
                </Pressable>
                <Pressable
                  style={styles.panelConfirmRedBtn}
                  onPress={() => void handleConfirmLost()}
                  disabled={busy}
                >
                  {busy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.panelConfirmText}>Xác nhận Mất đồ</Text>
                  )}
                </Pressable>
              </View>
            </View>
          )}
        </View>
      )}

      {/* 2. Lost Item Completed Card */}
      {status === 'LOST_ITEM' && (
        <View style={styles.lostSummaryCard}>
          <View style={styles.overdueTitleRow}>
            <Ionicons name="close-circle" size={18} color="#FECACA" />
            <Text style={styles.lostSummaryTitle}>ĐƠN ĐÃ XÁC NHẬN MẤT TRANG PHỤC (LOST_ITEM)</Text>
          </View>
          <Text style={styles.lostSummaryText}>
            • Tiền cọc bồi hoàn vào ví Shop:{' '}
            {Number(tracking.walletCreditedAmount ?? depositTotal).toLocaleString('vi-VN')}đ{'\n'}
            • Số lần liên hệ ghi nhận: {tracking.contactAttemptsCount ?? 3} lần{'\n'}
            • Ghi chú: {tracking.notes || 'Khách hàng không hoàn trả đồ và mất liên lạc.'}
          </Text>
        </View>
      )}

      {/* 3. Settled Overdue Financial Card */}
      {wasSettledOverdue && (
        <View style={styles.settledCard}>
          <View style={styles.overdueTitleRow}>
            <Ionicons name="checkmark-done-circle" size={18} color="#B45309" />
            <Text style={styles.settledTitle}>ĐÃ ĐỐI SOÁT PHÍ QUÁ HẠN TRẢ ÁO</Text>
          </View>
          <Text style={styles.settledText}>
            • Phí trễ hạn đã khấu trừ & cộng vào ví Shop:{' '}
            <Text style={{ fontFamily: FontFamily.bodyBold, color: '#059669' }}>
              +{lateFee.toLocaleString('vi-VN')}đ
            </Text>
            {'\n'}• Tiền cọc dư đã hoàn lại cho khách:{' '}
            <Text style={{ fontFamily: FontFamily.bodyBold, color: '#1E293B' }}>
              {Number(tracking.depositRefundedAmount ?? remainingRefund).toLocaleString('vi-VN')}đ
            </Text>
          </Text>
        </View>
      )}

      {/* 4. Domino Recovery Conflict Notice */}
      {domino?.hasConflict && (
        <View style={styles.dominoCard}>
          <View style={styles.overdueTitleRow}>
            <Ionicons name="git-branch-outline" size={16} color="#92400E" />
            <Text style={styles.dominoTitle}>DOMINO RECOVERY · ĐIỀU PHỐI LỊCH TRÙNG</Text>
          </View>
          <Text style={styles.dominoText}>
            {DOMINO_STATUS_LABELS[domino.status || 'DETECTED'] ||
              'Đơn chịu ảnh hưởng từ lượt thuê trễ hạn trước đó.'}
            {domino.sourceOverdueBookingCode
              ? ` (Đơn nguồn: #${domino.sourceOverdueBookingCode})`
              : ''}
          </Text>
        </View>
      )}

      {/* 5. Demo Overdue Simulator */}
      {canSimulate && (
        <View style={styles.simContainer}>
          <Pressable
            style={({ pressed }) => [styles.simHeaderBtn, pressed && styles.pressed]}
            onPress={() => togglePanel('SIMULATE')}
          >
            <View style={styles.overdueTitleRow}>
              <Ionicons name="flash" size={15} color="#B45309" />
              <Text style={styles.simHeaderText}>Demo: Giả lập đơn quá hạn</Text>
            </View>
            <Ionicons
              name={panel === 'SIMULATE' ? 'chevron-up' : 'chevron-down'}
              size={16}
              color="#B45309"
            />
          </Pressable>

          {panel === 'SIMULATE' && (
            <View style={styles.simBody}>
              <Text style={styles.simHint}>
                Chọn mốc thời gian trễ để kiểm thử nhanh luồng phạt lũy tiến & Domino Recovery:
              </Text>
              {SIMULATE_OPTIONS.map((opt) => {
                const active = selectedSimHours === opt.hours;
                return (
                  <Pressable
                    key={opt.hours}
                    style={[styles.simOption, active && styles.simOptionActive]}
                    onPress={() => setSelectedSimHours(opt.hours)}
                  >
                    <Ionicons
                      name={active ? 'radio-button-on' : 'radio-button-off'}
                      size={16}
                      color={active ? '#B45309' : '#64748B'}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.simOptionTitle}>{opt.title}</Text>
                      <Text style={styles.simOptionSub}>{opt.subtitle}</Text>
                    </View>
                  </Pressable>
                );
              })}

              <Pressable
                style={styles.simRunBtn}
                onPress={() => void handleRunSimulate()}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.simRunBtnText}>Chạy giả lập ngay</Text>
                )}
              </Pressable>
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
    opacity: 0.78,
  },
  overdueCard: {
    backgroundColor: '#FEF2F2',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    gap: 10,
  },
  overdueHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  overdueTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  overdueTitle: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#991B1B',
    letterSpacing: 0.3,
  },
  durationPill: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  durationPillText: {
    fontSize: 11,
    fontFamily: FontFamily.bodyBold,
    color: '#B91C1C',
  },
  feeBox: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 10,
    gap: 5,
    borderWidth: 1,
    borderColor: '#FEE2E2',
  },
  feeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  feeLabel: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#475569',
    flex: 1,
  },
  feeValue: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#0F172A',
  },
  feeRate: {
    fontSize: 11,
    fontFamily: FontFamily.bodySemiBold,
    color: '#B45309',
  },
  feeLabelDanger: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#DC2626',
    flex: 1,
  },
  feeValueDanger: {
    fontSize: 13,
    fontFamily: FontFamily.bodyBold,
    color: '#DC2626',
  },
  feeDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 2,
  },
  feeLabelStrong: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#0F172A',
    flex: 1,
  },
  feeValueSuccess: {
    fontSize: 13,
    fontFamily: FontFamily.bodyBold,
    color: '#059669',
  },
  sanctionsBox: {
    gap: 3,
  },
  sanctionText: {
    fontSize: 11,
    fontFamily: FontFamily.bodyMedium,
    color: '#7F1D1D',
    lineHeight: 16,
  },
  sanctionTextStrong: {
    fontSize: 11,
    fontFamily: FontFamily.bodyBold,
    color: '#991B1B',
    lineHeight: 16,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  settleBtn: {
    flex: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#D97706',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 11,
  },
  settleBtnText: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#FFFFFF',
  },
  lostBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 11,
  },
  lostBtnText: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#DC2626',
  },
  btnSelected: {
    opacity: 0.9,
  },
  inlinePanel: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  panelTitle: {
    fontSize: 13,
    fontFamily: FontFamily.bodyBold,
    color: '#92400E',
  },
  panelTitleDanger: {
    fontSize: 13,
    fontFamily: FontFamily.bodyBold,
    color: '#991B1B',
  },
  panelDesc: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#475569',
    lineHeight: 17,
  },
  inputLabel: {
    fontSize: 11,
    fontFamily: FontFamily.bodyBold,
    color: '#1E293B',
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 12.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#0F172A',
  },
  textArea: {
    minHeight: 62,
    textAlignVertical: 'top',
  },
  panelBtnRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  panelCancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelCancelText: {
    fontSize: 12,
    fontFamily: FontFamily.bodySemiBold,
    color: '#475569',
  },
  panelConfirmAmberBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#D97706',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelConfirmRedBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelConfirmText: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#FFFFFF',
  },
  lostSummaryCard: {
    backgroundColor: '#450A0A',
    borderRadius: 16,
    padding: 14,
    gap: 6,
  },
  lostSummaryTitle: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#FECACA',
    flex: 1,
  },
  lostSummaryText: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#FCA5A5',
    lineHeight: 17,
  },
  settledCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FCD34D',
    gap: 6,
  },
  settledTitle: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#92400E',
  },
  settledText: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#78350F',
    lineHeight: 17,
  },
  dominoCard: {
    backgroundColor: '#FFFBEB',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 4,
  },
  dominoTitle: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyBold,
    color: '#92400E',
  },
  dominoText: {
    fontSize: 11.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#78350F',
    lineHeight: 16,
  },
  simContainer: {
    backgroundColor: '#FFFBEB',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#FDE68A',
    overflow: 'hidden',
  },
  simHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  simHeaderText: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#B45309',
  },
  simBody: {
    paddingHorizontal: 12,
    paddingBottom: 12,
    gap: 8,
  },
  simHint: {
    fontSize: 11,
    fontFamily: FontFamily.bodyMedium,
    color: '#78350F',
    lineHeight: 15,
  },
  simOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 9,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  simOptionActive: {
    borderColor: '#D97706',
    backgroundColor: '#FEF3C7',
  },
  simOptionTitle: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#1E293B',
  },
  simOptionSub: {
    fontSize: 10.5,
    fontFamily: FontFamily.bodyMedium,
    color: '#64748B',
    marginTop: 1,
  },
  simRunBtn: {
    backgroundColor: '#B45309',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  simRunBtnText: {
    fontSize: 12,
    fontFamily: FontFamily.bodyBold,
    color: '#FFFFFF',
  },
});
