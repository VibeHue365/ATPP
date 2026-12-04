import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { Colors, FontFamily, Radius } from '@/constants/theme';
import {
  formatIdentityAuditAction,
  formatIdentityOcrStatus,
  formatRetentionCountdown,
  identityApi,
  type IdentityAuditLogEntry,
  type IdentityDocumentSummary,
  type IdentityPurpose,
} from '@/apis/identityApi';

const REVEAL_DURATION_SEC = 30;

const OCR_WARNING_LABELS: Record<string, string> = {
  OCR_SERVICE_UNAVAILABLE: 'OCR tự động tạm ngoại tuyến — đối chiếu trực tiếp bằng mắt',
  OCR_SERVICE_UNCONFIGURED: 'Chưa bật máy chủ OCR — đối chiếu trực tiếp bằng mắt',
  OCR_ID_NUMBER_NOT_FOUND: 'Chưa nhận diện rõ 12 số CCCD từ ảnh',
  OWNER_NAME_MISMATCH: 'Họ tên trên CCCD chưa khớp tên đơn hàng',
  IMAGE_BLURRY: 'Ảnh hơi mờ',
  IMAGE_TOO_DARK: 'Ảnh thiếu sáng',
  IMAGE_TOO_BRIGHT: 'Ảnh bị lóa sáng',
  OCR_LOW_CONFIDENCE: 'Độ tin cậy OCR thấp',
};

export interface IdentityCardSecureViewerProps {
  purpose: IdentityPurpose;
  contextId: string;
  viewerRole: 'CUSTOMER' | 'PROVIDER';
  bookingCode?: string | null;
  refreshTrigger?: number | string;
  onSummaryChange?: (summary: IdentityDocumentSummary | null) => void;
  onRequestUpload?: () => void;
  onDeleted?: () => void;
}

export function IdentityCardSecureViewer({
  purpose,
  contextId,
  viewerRole,
  bookingCode,
  refreshTrigger,
  onSummaryChange,
  onRequestUpload,
  onDeleted,
}: IdentityCardSecureViewerProps) {
  const [summary, setSummary] = useState<IdentityDocumentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [revealing, setRevealing] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [revealSecondsLeft, setRevealSecondsLeft] = useState(0);
  const [frontDataUri, setFrontDataUri] = useState<string | null>(null);
  const [backDataUri, setBackDataUri] = useState<string | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);

  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLogs, setAuditLogs] = useState<IdentityAuditLogEntry[]>([]);
  const [purging, setPurging] = useState(false);

  const onSummaryRef = useRef(onSummaryChange);
  onSummaryRef.current = onSummaryChange;

  const hideAndWipe = useCallback(() => {
    setRevealed(false);
    setRevealSecondsLeft(0);
    setFrontDataUri(null);
    setBackDataUri(null);
  }, []);

  const loadSummary = useCallback(async () => {
    if (!contextId) {
      setSummary(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await identityApi.getByContext(purpose, contextId);
      setSummary(data);
      onSummaryRef.current?.(data);
    } catch {
      setSummary(null);
      onSummaryRef.current?.(null);
    } finally {
      setLoading(false);
    }
  }, [purpose, contextId]);

  useEffect(() => {
    hideAndWipe();
    setAuditOpen(false);
    setAuditLogs([]);
    setViewError(null);
    void loadSummary();
    return () => {
      hideAndWipe();
    };
  }, [loadSummary, refreshTrigger, hideAndWipe]);

  useEffect(() => {
    if (!revealed) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') {
        hideAndWipe();
      }
    });
    return () => {
      sub.remove();
    };
  }, [revealed, hideAndWipe]);

  useEffect(() => {
    if (!revealed || revealSecondsLeft <= 0) {
      if (revealed && revealSecondsLeft <= 0) {
        hideAndWipe();
      }
      return;
    }
    const timer = setTimeout(() => {
      setRevealSecondsLeft((s) => s - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [revealed, revealSecondsLeft, hideAndWipe]);

  const handleReveal = async () => {
    if (!summary) return;
    setRevealing(true);
    setViewError(null);
    try {
      const bookingFallback =
        !summary.documentId && purpose === 'BOOKING_HANDOVER'
          ? contextId
          : undefined;
      const [frontUri, backUri] = await Promise.all([
        summary.hasFrontImage
          ? identityApi.fetchSecureImageDataUri({
              documentId: summary.documentId,
              bookingIdFallback: bookingFallback,
              side: 'front',
            })
          : Promise.resolve(null),
        summary.hasBackImage
          ? identityApi.fetchSecureImageDataUri({
              documentId: summary.documentId,
              bookingIdFallback: bookingFallback,
              side: 'back',
            })
          : Promise.resolve(null),
      ]);
      setFrontDataUri(frontUri);
      setBackDataUri(backUri);
      setRevealed(true);
      setRevealSecondsLeft(REVEAL_DURATION_SEC);
      if (auditOpen && summary.documentId) {
        void loadAuditLogs(summary.documentId);
      }
    } catch (err: any) {
      setViewError(err?.message || 'Không thể mở ảnh CCCD đối soát.');
      if (err?.status === 410) {
        void loadSummary();
      }
    } finally {
      setRevealing(false);
    }
  };

  const loadAuditLogs = async (docId: string) => {
    setAuditLoading(true);
    try {
      const rows = await identityApi.getAuditLogs(docId);
      setAuditLogs(Array.isArray(rows) ? rows : []);
    } catch {
      setAuditLogs([]);
    } finally {
      setAuditLoading(false);
    }
  };

  const toggleAuditLogs = () => {
    if (!summary?.documentId) return;
    const next = !auditOpen;
    setAuditOpen(next);
    if (next) {
      void loadAuditLogs(summary.documentId);
    }
  };

  const handleEarlyPurge = () => {
    if (!summary?.documentId) return;
    Alert.alert(
      'Xóa vĩnh viễn ảnh CCCD ngay?',
      'Hệ thống sẽ thực hiện Crypto-Shredding (hủy khóa giải mã DEK và xóa file ảnh gốc ngay lập tức). Nhật ký đối soát và số CCCD đã che vẫn được lưu phục vụ kiểm tra.',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa vĩnh viễn',
          style: 'destructive',
          onPress: async () => {
            setPurging(true);
            try {
              const res = await identityApi.purgeEarly(summary.documentId!);
              hideAndWipe();
              await loadSummary();
              if (auditOpen && summary.documentId) {
                await loadAuditLogs(summary.documentId);
              }
              Alert.alert(
                'Đã xóa dữ liệu CCCD',
                res?.message || 'Ảnh CCCD và khóa giải mã đã bị hủy vĩnh viễn.',
              );
              onDeleted?.();
            } catch (err: any) {
              Alert.alert(
                'Không thể xóa lúc này',
                err?.response?.data?.message ||
                  err?.message ||
                  'Hồ sơ đang được bảo vệ hoặc có lỗi xảy ra.',
              );
            } finally {
              setPurging(false);
            }
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <View style={styles.card}>
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={Colors.primary} />
          <Text style={styles.loadingText}>
            Đang kiểm tra trạng thái kho CCCD bảo mật...
          </Text>
        </View>
      </View>
    );
  }

  if (!summary || (!summary.hasIdentityCard && summary.retention.status !== 'PURGED')) {
    return (
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <Ionicons name="shield-outline" size={18} color={Colors.warning} />
          <Text style={styles.cardTitle}>
            CCCD / Định danh bàn giao{bookingCode ? ` • #${bookingCode}` : ''}
          </Text>
        </View>
        <Text style={styles.emptyText}>
          {viewerRole === 'CUSTOMER'
            ? 'Bạn chưa tải lên CCCD cho đơn thuê này. Vui lòng tải lên trước khi xác nhận đã nhận cổ phục.'
            : 'Khách hàng chưa tải lên ảnh CCCD đối soát cho đơn này.'}
        </Text>
        {viewerRole === 'CUSTOMER' && onRequestUpload && (
          <Pressable style={styles.primaryOutlineBtn} onPress={onRequestUpload}>
            <Ionicons name="cloud-upload-outline" size={16} color={Colors.primary} />
            <Text style={styles.primaryOutlineBtnText}>Tải lên CCCD bảo mật</Text>
          </Pressable>
        )}
      </View>
    );
  }

  const retentionStatus = summary.retention.status;
  const isPurged = retentionStatus === 'PURGED';
  const isLegalHold = retentionStatus === 'LEGAL_HOLD';
  const ocrMeta = formatIdentityOcrStatus(summary.ocrStatus);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <Ionicons
          name={isPurged ? 'shield-checkmark-outline' : 'lock-closed-outline'}
          size={18}
          color={isPurged ? '#475569' : isLegalHold ? '#B45309' : '#059669'}
        />
        <Text style={styles.cardTitle}>
          Kho bảo mật CCCD{bookingCode ? ` • #${bookingCode}` : ''}
        </Text>
        <View
          style={[
            styles.statusPill,
            isPurged
              ? styles.pillGray
              : isLegalHold
                ? styles.pillAmber
                : styles.pillGreen,
          ]}
        >
          <Text
            style={[
              styles.statusPillText,
              isPurged
                ? styles.pillTextGray
                : isLegalHold
                  ? styles.pillTextAmber
                  : styles.pillTextGreen,
            ]}
          >
            {isPurged ? 'Đã hủy ảnh' : isLegalHold ? 'Legal Hold' : 'Đã mã hóa'}
          </Text>
        </View>
      </View>

      <View style={styles.metaGrid}>
        {summary.fullName && (
          <Text style={styles.metaRow}>
            Chủ giấy tờ: <Text style={styles.metaBold}>{summary.fullName}</Text>
          </Text>
        )}
        {summary.idNumberMasked && (
          <Text style={styles.metaRow}>
            Số CCCD (che):{' '}
            <Text style={styles.metaBold}>{summary.idNumberMasked}</Text>
          </Text>
        )}
        <Text style={styles.metaRow}>
          Chất lượng OCR:{' '}
          <Text
            style={[
              styles.metaBold,
              ocrMeta.tone === 'success' && { color: '#059669' },
              ocrMeta.tone === 'warning' && { color: '#B45309' },
              ocrMeta.tone === 'danger' && { color: '#DC2626' },
            ]}
          >
            {ocrMeta.label}
          </Text>
        </Text>
        <Text style={styles.metaRow}>
          Chuẩn mã hóa:{' '}
          <Text style={styles.metaBold}>
            {summary.encryptionAlgorithm || 'AES-256-GCM'}
          </Text>
        </Text>
        <Text style={styles.metaRow}>
          Thời hạn lưu:{' '}
          <Text style={styles.metaBold}>
            {isPurged
              ? 'Ảnh & khóa DEK đã bị hủy (Crypto-Shredding)'
              : isLegalHold
                ? `Đang đóng băng (${summary.retention.legalHoldReason || 'Tranh chấp'})`
                : formatRetentionCountdown(summary.retention.remainingSeconds)}
          </Text>
        </Text>
        {!isPurged && summary.ocrWarnings && summary.ocrWarnings.length > 0 && (
          <Text style={[styles.metaRow, { color: '#92400E', marginTop: 2 }]}>
            Lưu ý OCR:{' '}
            {summary.ocrWarnings
              .map((code) => OCR_WARNING_LABELS[code] || code)
              .join(' • ')}
          </Text>
        )}
      </View>

      {isPurged ? (
        <View style={styles.purgedBox}>
          <Ionicons name="trash-bin-outline" size={16} color="#475569" />
          <Text style={styles.purgedText}>
            Ảnh CCCD và khóa giải mã DEK đã bị tiêu hủy vĩnh viễn theo chính sách
            lưu trữ ngắn hạn. Dữ liệu đã che và nhật ký kiểm toán vẫn được giữ lại.
          </Text>
        </View>
      ) : (
        <>
          {revealed ? (
            <View style={styles.revealSection}>
              <View style={styles.timerBar}>
                <Text style={styles.timerText}>
                  Đang mở đối soát (có Watermark) • Tự che sau {revealSecondsLeft}s
                </Text>
                <Pressable style={styles.hideBtn} onPress={hideAndWipe}>
                  <Ionicons name="eye-off-outline" size={14} color="#FFFFFF" />
                  <Text style={styles.hideBtnText}>Che ngay</Text>
                </Pressable>
              </View>

              {frontDataUri && (
                <View style={styles.imageCard}>
                  <Text style={styles.imageLabel}>Mặt trước CCCD</Text>
                  <Image
                    source={{ uri: frontDataUri }}
                    style={styles.revealedImage}
                    contentFit="contain"
                  />
                </View>
              )}

              {backDataUri && (
                <View style={styles.imageCard}>
                  <Text style={styles.imageLabel}>Mặt sau CCCD</Text>
                  <Image
                    source={{ uri: backDataUri }}
                    style={styles.revealedImage}
                    contentFit="contain"
                  />
                </View>
              )}
            </View>
          ) : (
            <View style={styles.blurredBanner}>
              <Ionicons name="eye-off-outline" size={20} color="#475569" />
              <Text style={styles.blurredTitle}>
                Ảnh CCCD đang được khóa & che bảo mật
              </Text>
              <Text style={styles.blurredSub}>
                Chỉ giải mã tạm thời trên bộ nhớ khi bạn bấm mở xem (tự động che lại
                sau 30 giây và ghi Audit Log).
              </Text>
              {summary.canViewImages ? (
                <Pressable
                  style={styles.revealBtn}
                  onPress={() => void handleReveal()}
                  disabled={revealing}
                >
                  {revealing ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="eye-outline" size={16} color="#FFFFFF" />
                  )}
                  <Text style={styles.revealBtnText}>
                    {revealing ? 'Đang giải mã & gắn Watermark...' : 'Mở xem ảnh đối soát'}
                  </Text>
                </Pressable>
              ) : (
                <Text style={styles.blockedHint}>
                  Chưa nằm trong khung thời gian / quyền hợp lệ để xem ảnh gốc.
                </Text>
              )}
            </View>
          )}
        </>
      )}

      {viewError && (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle-outline" size={15} color="#B91C1C" />
          <Text style={styles.errorText}>{viewError}</Text>
        </View>
      )}

      <View style={styles.footerActions}>
        {summary.documentId && (
          <Pressable style={styles.footerBtn} onPress={toggleAuditLogs}>
            <Ionicons name="list-outline" size={15} color={Colors.text} />
            <Text style={styles.footerBtnText}>
              {auditOpen ? 'Ẩn nhật ký truy cập' : 'Nhật ký truy cập'}
            </Text>
          </Pressable>
        )}

        {viewerRole === 'CUSTOMER' &&
          !isPurged &&
          summary.canPurgeEarly &&
          summary.documentId && (
            <Pressable
              style={[styles.footerBtn, styles.dangerBtn]}
              onPress={handleEarlyPurge}
              disabled={purging}
            >
              {purging ? (
                <ActivityIndicator size="small" color="#DC2626" />
              ) : (
                <Ionicons name="trash-outline" size={15} color="#DC2626" />
              )}
              <Text style={[styles.footerBtnText, { color: '#DC2626' }]}>
                Xóa sớm ảnh CCCD
              </Text>
            </Pressable>
          )}
      </View>

      {auditOpen && (
        <View style={styles.auditBox}>
          <Text style={styles.auditHeading}>
            Nhật ký Audit Log (Hash Chain SHA-256)
          </Text>
          {auditLoading ? (
            <ActivityIndicator size="small" color={Colors.primary} />
          ) : auditLogs.length === 0 ? (
            <Text style={styles.auditEmpty}>Chưa có sự kiện nào được ghi nhận.</Text>
          ) : (
            auditLogs.slice(0, 12).map((entry) => (
              <View key={entry.id} style={styles.auditRow}>
                <View style={styles.auditTop}>
                  <Text style={styles.auditAction}>
                    {formatIdentityAuditAction(entry.action)}
                    {entry.side ? ` (${entry.side})` : ''}
                  </Text>
                  <Text style={styles.auditTime}>
                    {new Date(entry.createdAt).toLocaleString('vi-VN')}
                  </Text>
                </View>
                <Text style={styles.auditSub}>
                  {entry.actorLabel || entry.actorRole}
                  {entry.ipAddress ? ` • IP ${entry.ipAddress}` : ''}
                  {entry.entryHashShort ? ` • #${entry.entryHashShort}` : ''}
                </Text>
                {(entry.reason || entry.denialReason) && (
                  <Text style={styles.auditReason}>
                    {entry.denialReason || entry.reason}
                  </Text>
                )}
              </View>
            ))
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    gap: 10,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loadingText: {
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    color: Colors.textSecondary,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    flex: 1,
    fontFamily: FontFamily.bodyBold,
    fontSize: 13.5,
    color: Colors.text,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radius.pill,
  },
  pillGreen: { backgroundColor: '#ECFDF5' },
  pillAmber: { backgroundColor: '#FFFBEB' },
  pillGray: { backgroundColor: '#F1F5F9' },
  statusPillText: { fontFamily: FontFamily.bodyBold, fontSize: 10.5 },
  pillTextGreen: { color: '#059669' },
  pillTextAmber: { color: '#B45309' },
  pillTextGray: { color: '#475569' },
  emptyText: {
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  primaryOutlineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: Colors.primary,
    borderRadius: Radius.sm,
    paddingVertical: 9,
    backgroundColor: '#FFF0F3',
  },
  primaryOutlineBtnText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: Colors.primary,
  },
  metaGrid: {
    backgroundColor: '#F8FAFC',
    borderRadius: Radius.sm,
    padding: 10,
    gap: 4,
  },
  metaRow: {
    fontFamily: FontFamily.body,
    fontSize: 12,
    color: Colors.textSecondary,
  },
  metaBold: {
    fontFamily: FontFamily.bodySemiBold,
    color: Colors.text,
  },
  purgedBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: Radius.sm,
    padding: 10,
  },
  purgedText: {
    flex: 1,
    fontFamily: FontFamily.body,
    fontSize: 12,
    color: '#475569',
    lineHeight: 17,
  },
  blurredBanner: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: Radius.md,
    padding: 14,
    alignItems: 'center',
    gap: 6,
  },
  blurredTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: '#1E293B',
    textAlign: 'center',
  },
  blurredSub: {
    fontFamily: FontFamily.body,
    fontSize: 11.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 16,
  },
  revealBtn: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radius.sm,
  },
  revealBtnText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: '#FFFFFF',
  },
  blockedHint: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11.5,
    color: '#B45309',
    textAlign: 'center',
  },
  revealSection: {
    gap: 10,
  },
  timerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF1F2',
    borderRadius: Radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  timerText: {
    flex: 1,
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11.5,
    color: '#9F1239',
  },
  hideBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#9F1239',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.pill,
  },
  hideBtnText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11,
    color: '#FFFFFF',
  },
  imageCard: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: Radius.sm,
    overflow: 'hidden',
    backgroundColor: '#0F172A',
  },
  imageLabel: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11,
    color: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    backgroundColor: '#1E293B',
  },
  revealedImage: {
    width: '100%',
    height: 190,
    backgroundColor: '#0F172A',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF2F2',
    borderRadius: Radius.sm,
    padding: 8,
  },
  errorText: {
    flex: 1,
    fontFamily: FontFamily.bodyMedium,
    fontSize: 12,
    color: '#B91C1C',
  },
  footerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  footerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  dangerBtn: {
    borderColor: '#FECACA',
    backgroundColor: '#FEF2F2',
  },
  footerBtnText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12,
    color: Colors.text,
  },
  auditBox: {
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingTop: 10,
    gap: 6,
  },
  auditHeading: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12,
    color: Colors.text,
  },
  auditEmpty: {
    fontFamily: FontFamily.body,
    fontSize: 12,
    color: Colors.textMuted,
  },
  auditRow: {
    backgroundColor: '#F8FAFC',
    borderRadius: Radius.sm,
    padding: 8,
    gap: 2,
  },
  auditTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  auditAction: {
    flex: 1,
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11.5,
    color: Colors.text,
  },
  auditTime: {
    fontFamily: FontFamily.body,
    fontSize: 10.5,
    color: Colors.textMuted,
  },
  auditSub: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    color: Colors.textSecondary,
  },
  auditReason: {
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11,
    color: '#B45309',
  },
});
