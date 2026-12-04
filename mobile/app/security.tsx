import { Ionicons } from '@expo/vector-icons';
import { type Href, router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  authApi,
  type ActiveSessionItem,
  type LoginHistoryItem,
  type SecurityOverviewResponse,
} from '@/apis/authApi';
import { RequireAuth } from '@/components/auth/RequireAuth';
import { AppButton } from '@/components/ui/AppButton';
import { AppInput } from '@/components/ui/AppInput';
import { TagoAlert } from '@/components/ui/TagoAlertModal';
import { FontFamily, Radius, Shadow } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/contexts/ToastContext';
import { getApiErrorMessage } from '@/utils/apiError';

function formatDateTime(iso?: string | null): string {
  if (!iso) return 'Không rõ';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Không rõ';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function summarizeDevice(session: ActiveSessionItem): string {
  if (session.deviceName?.trim()) return session.deviceName.trim();
  const ua = session.userAgent || '';
  if (/iphone|ios/i.test(ua)) return 'Thiết bị iOS';
  if (/android/i.test(ua)) return 'Thiết bị Android';
  if (/windows/i.test(ua)) return 'Trình duyệt Windows';
  if (/macintosh|mac os/i.test(ua)) return 'Trình duyệt macOS';
  if (/expo|reactnative|okhttp/i.test(ua)) return 'Ứng dụng TàGo Mobile';
  return 'Phiên đăng nhập TàGo';
}

export default function Screen() {
  return (
    <RequireAuth>
      <Security />
    </RequireAuth>
  );
}

function Security() {
  const { logout } = useAuth();
  const { show } = useToast();

  const [overview, setOverview] = useState<SecurityOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);

  const loadOverview = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoadingOverview(true);
    }
    try {
      const res = await authApi.getSecurityOverview();
      setOverview(res);
    } catch {
      // keep password form usable even if overview fails transiently
    } finally {
      setLoadingOverview(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  const hasPassword = overview?.account?.hasPassword !== false;
  const securityScore = overview?.securityScore ?? null;
  const activeSessions = overview?.activeSessions ?? [];
  const otherSessionCount = activeSessions.filter((item) => !item.isCurrent).length;
  const loginHistory = (overview?.loginHistory ?? []).slice(0, 10);

  const submit = async () => {
    if (hasPassword && !current) {
      setError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (next.length < 8 || !/[A-Za-z]/.test(next) || !/[0-9]/.test(next)) {
      setError('Mật khẩu mới cần ít nhất 8 ký tự, gồm chữ và số.');
      return;
    }
    if (next !== confirm) {
      setError('Mật khẩu xác nhận không trùng khớp.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      if (!hasPassword) {
        const res = await authApi.setPassword({ newPassword: next });
        setCurrent('');
        setNext('');
        setConfirm('');
        show(
          res?.message || 'Đã thiết lập mật khẩu đăng nhập bằng Email thành công!',
          'success',
        );
        await loadOverview(true);
      } else {
        await authApi.changePassword({ currentPassword: current, newPassword: next });
        await logout();
        router.replace('/(auth)/login' as Href);
      }
    } catch (e) {
      setError(
        getApiErrorMessage(
          e,
          hasPassword ? 'Không thể đổi mật khẩu.' : 'Không thể thiết lập mật khẩu.',
        ),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeSession = (session: ActiveSessionItem) => {
    TagoAlert.alert(
      'Đăng xuất thiết bị này?',
      session.isCurrent
        ? 'Đây là phiên hiện tại của bạn. Tiếp tục sẽ đăng xuất tài khoản khỏi thiết bị này.'
        : `Phiên trên "${summarizeDevice(session)}" sẽ bị thu hồi ngay lập tức.`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Đăng xuất',
          style: 'destructive',
          onPress: async () => {
            setRevokingId(session.id);
            try {
              await authApi.revokeSession(session.id);
              if (session.isCurrent) {
                await logout();
                router.replace('/(auth)/login' as Href);
                return;
              }
              show('Đã đăng xuất phiên thiết bị thành công.', 'success');
              await loadOverview(true);
            } catch (e) {
              show(getApiErrorMessage(e, 'Không thể thu hồi phiên đăng nhập.'), 'error');
            } finally {
              setRevokingId(null);
            }
          },
        },
      ],
    );
  };

  const handleRevokeOthers = () => {
    TagoAlert.alert(
      'Đăng xuất tất cả thiết bị khác?',
      `Sẽ thu hồi ${otherSessionCount} phiên đăng nhập đang hoạt động trên các thiết bị khác. Thiết bị hiện tại vẫn được giữ đăng nhập.`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Thu hồi tất cả',
          style: 'destructive',
          onPress: async () => {
            setRevokingOthers(true);
            try {
              const res = await authApi.revokeOtherSessions();
              show(
                res?.message || `Đã đăng xuất ${res?.revokedCount ?? otherSessionCount} thiết bị khác.`,
                'success',
              );
              await loadOverview(true);
            } catch (e) {
              show(getApiErrorMessage(e, 'Không thể đăng xuất các thiết bị khác.'), 'error');
            } finally {
              setRevokingOthers(false);
            }
          },
        },
      ],
    );
  };

  const scoreTone =
    securityScore == null
      ? '#127A48'
      : securityScore >= 80
        ? '#127A48'
        : securityScore >= 50
          ? '#B45309'
          : '#B42318';

  return (
    <SafeAreaView style={s.safe} edges={['top']}>
      <View style={s.header}>
        <Pressable style={s.back} onPress={() => router.back()}>
          <Ionicons name="chevron-back" size={20} color="#1E1418" />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={s.eyebrow}>TÀGO SECURITY</Text>
          <Text style={s.title}>Bảo mật & Phiên đăng nhập</Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadOverview(true)}
            tintColor="#BA0049"
          />
        }
      >
        {/* Security Overview Card */}
        <View style={s.overviewCard}>
          <View style={s.overviewTop}>
            <View style={s.noticeIcon}>
              <Ionicons name="shield-checkmark" size={22} color={scoreTone} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.overviewTitle}>Tổng quan an toàn tài khoản</Text>
              <Text style={s.overviewSub}>
                {overview?.account?.email || 'Tài khoản TàGo được bảo vệ bằng JWT & phiên thiết bị'}
              </Text>
            </View>
            {loadingOverview ? (
              <ActivityIndicator size="small" color="#BA0049" />
            ) : securityScore != null ? (
              <View style={[s.scorePill, { borderColor: scoreTone }]}>
                <Text style={[s.scoreText, { color: scoreTone }]}>{securityScore}/100</Text>
              </View>
            ) : null}
          </View>

          {overview?.account ? (
            <View style={s.badgeWrap}>
              <View
                style={[
                  s.metaChip,
                  overview.account.isEmailVerified ? s.metaChipOk : s.metaChipWarn,
                ]}
              >
                <Ionicons
                  name={overview.account.isEmailVerified ? 'checkmark-circle' : 'alert-circle'}
                  size={13}
                  color={overview.account.isEmailVerified ? '#065F46' : '#9A3412'}
                />
                <Text
                  style={[
                    s.metaChipText,
                    { color: overview.account.isEmailVerified ? '#065F46' : '#9A3412' },
                  ]}
                >
                  {overview.account.isEmailVerified ? 'Email đã xác thực' : 'Chưa xác thực Email'}
                </Text>
              </View>

              <View style={[s.metaChip, hasPassword ? s.metaChipOk : s.metaChipInfo]}>
                <Ionicons
                  name="key-outline"
                  size={13}
                  color={hasPassword ? '#065F46' : '#9A1749'}
                />
                <Text
                  style={[s.metaChipText, { color: hasPassword ? '#065F46' : '#9A1749' }]}
                >
                  {hasPassword ? 'Đã có mật khẩu' : 'Đăng nhập Google (chưa đặt mật khẩu)'}
                </Text>
              </View>

              {(overview.account.linkedProviders ?? []).map((provider) => (
                <View key={provider} style={[s.metaChip, s.metaChipNeutral]}>
                  <Ionicons
                    name={provider === 'GOOGLE' ? 'logo-google' : 'mail-outline'}
                    size={12}
                    color="#475569"
                  />
                  <Text style={[s.metaChipText, { color: '#475569' }]}>
                    {provider === 'GOOGLE' ? 'Google' : 'Email / Mật khẩu'}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>

        {/* Password Card (Set Password for Google-only accounts OR Change Password) */}
        <View style={s.card}>
          <View style={s.cardHeaderRow}>
            <Ionicons name="lock-closed-outline" size={18} color="#BA0049" />
            <Text style={s.cardTitle}>
              {hasPassword ? 'Đổi mật khẩu đăng nhập' : 'Thiết lập mật khẩu đăng nhập'}
            </Text>
          </View>
          <Text style={s.cardDesc}>
            {hasPassword
              ? 'Sau khi đổi mật khẩu, tất cả thiết bị đăng nhập cũ sẽ tự động đăng xuất để bảo vệ ví Escrow và lịch đặt của bạn.'
              : 'Tài khoản của bạn hiện đăng nhập bằng Google. Tạo mật khẩu để có thể đăng nhập bằng Email bất cứ lúc nào.'}
          </Text>

          {hasPassword ? (
            <AppInput
              label="MẬT KHẨU HIỆN TẠI"
              value={current}
              onChangeText={setCurrent}
              secureTextEntry
              placeholder="Nhập mật khẩu đang sử dụng"
            />
          ) : null}
          <AppInput
            label="MẬT KHẨU MỚI"
            value={next}
            onChangeText={setNext}
            secureTextEntry
            placeholder="Ít nhất 8 ký tự, gồm chữ và số"
            hint="Gợi ý: Kết hợp chữ hoa, chữ thường và chữ số."
          />
          <AppInput
            label="XÁC NHẬN MẬT KHẨU MỚI"
            value={confirm}
            onChangeText={setConfirm}
            secureTextEntry
            placeholder="Nhập lại mật khẩu mới"
          />
          {!!error && (
            <View style={s.errorBox}>
              <Ionicons name="alert-circle" size={16} color="#B42318" />
              <Text style={s.error}>{error}</Text>
            </View>
          )}
          <AppButton
            title={hasPassword ? 'Cập nhật mật khẩu mới' : 'Thiết lập mật khẩu'}
            loading={loading}
            onPress={() => void submit()}
          />
        </View>

        {/* Active Sessions */}
        <View style={s.card}>
          <View style={s.sectionHeadBetween}>
            <View style={s.cardHeaderRow}>
              <Ionicons name="phone-portrait-outline" size={18} color="#BA0049" />
              <Text style={s.cardTitle}>
                Thiết bị đang đăng nhập ({activeSessions.length})
              </Text>
            </View>
            {otherSessionCount > 0 ? (
              <Pressable
                style={[s.revokeAllBtn, revokingOthers && { opacity: 0.6 }]}
                disabled={revokingOthers}
                onPress={handleRevokeOthers}
              >
                <Text style={s.revokeAllText}>
                  {revokingOthers ? 'Đang xử lý...' : 'Đăng xuất thiết bị khác'}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {loadingOverview && activeSessions.length === 0 ? (
            <ActivityIndicator color="#BA0049" style={{ marginVertical: 12 }} />
          ) : activeSessions.length === 0 ? (
            <Text style={s.emptyText}>Chưa ghi nhận phiên đăng nhập nào.</Text>
          ) : (
            <View style={s.list}>
              {activeSessions.map((session) => (
                <View key={session.id} style={s.sessionRow}>
                  <View style={s.sessionIcon}>
                    <Ionicons
                      name={session.isCurrent ? 'phone-portrait' : 'laptop-outline'}
                      size={18}
                      color={session.isCurrent ? '#BA0049' : '#64748B'}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <View style={s.sessionTitleRow}>
                      <Text style={s.sessionTitle} numberOfLines={1}>
                        {summarizeDevice(session)}
                      </Text>
                      {session.isCurrent ? (
                        <View style={s.currentBadge}>
                          <Text style={s.currentBadgeText}>Hiện tại</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={s.sessionMeta}>
                      {session.ipAddress ? `IP ${session.ipAddress} · ` : ''}
                      Hoạt động: {formatDateTime(session.lastActiveAt || session.createdAt)}
                    </Text>
                  </View>
                  <Pressable
                    style={[
                      s.revokeBtn,
                      revokingId === session.id && { opacity: 0.5 },
                    ]}
                    disabled={revokingId === session.id}
                    onPress={() => handleRevokeSession(session)}
                  >
                    <Text style={s.revokeBtnText}>
                      {revokingId === session.id ? '...' : 'Đăng xuất'}
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* Login History */}
        <View style={s.card}>
          <View style={s.cardHeaderRow}>
            <Ionicons name="time-outline" size={18} color="#BA0049" />
            <Text style={s.cardTitle}>Lịch sử đăng nhập gần đây</Text>
          </View>

          {loginHistory.length === 0 ? (
            <Text style={s.emptyText}>Chưa có nhật ký đăng nhập gần đây.</Text>
          ) : (
            <View style={s.list}>
              {loginHistory.map((item: LoginHistoryItem) => {
                const ok = String(item.status || '').toUpperCase() === 'SUCCESS';
                return (
                  <View key={item.id} style={s.historyRow}>
                    <Ionicons
                      name={ok ? 'checkmark-circle' : 'close-circle'}
                      size={18}
                      color={ok ? '#127A48' : '#B42318'}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={s.historyTitle}>
                        {ok ? 'Đăng nhập thành công' : 'Đăng nhập thất bại'} ·{' '}
                        {item.provider === 'GOOGLE' ? 'Google' : 'Email'}
                      </Text>
                      <Text style={s.sessionMeta}>
                        {formatDateTime(item.loggedInAt)}
                        {item.ipAddress ? ` · IP ${item.ipAddress}` : ''}
                      </Text>
                      {!ok && item.failureReason ? (
                        <Text style={s.failureReason}>{item.failureReason}</Text>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#FDFBF9' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#EFE6EA',
  },
  back: {
    width: 40,
    height: 40,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#EFE6EA',
    backgroundColor: '#FAF6F8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  eyebrow: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9,
    letterSpacing: 1.4,
    color: '#BA0049',
  },
  title: {
    fontFamily: FontFamily.displayBold,
    fontSize: 21,
    color: '#1E1418',
  },
  content: { padding: 16, paddingBottom: 40, gap: 16 },
  overviewCard: {
    padding: 16,
    borderRadius: Radius.lg,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EFE6EA',
    gap: 12,
    ...Shadow,
  },
  overviewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  noticeIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#ECFDF3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  overviewTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 14,
    color: '#1E1418',
  },
  overviewSub: {
    fontFamily: FontFamily.body,
    fontSize: 12,
    color: '#6B5860',
    marginTop: 2,
  },
  scorePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1.5,
    backgroundColor: '#FAF6F8',
  },
  scoreText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 12,
  },
  badgeWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  metaChipOk: { backgroundColor: '#ECFDF3' },
  metaChipWarn: { backgroundColor: '#FFF7ED' },
  metaChipInfo: { backgroundColor: '#FFF0F5' },
  metaChipNeutral: { backgroundColor: '#F1F5F9' },
  metaChipText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11,
  },
  card: {
    padding: 18,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#EFE6EA',
    backgroundColor: '#FFFFFF',
    gap: 14,
    ...Shadow,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionHeadBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  cardTitle: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 14.5,
    color: '#1E1418',
  },
  cardDesc: {
    fontFamily: FontFamily.body,
    fontSize: 12,
    lineHeight: 18,
    color: '#6B5860',
    marginTop: -4,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF3F2',
    borderWidth: 1,
    borderColor: '#FECDCA',
    padding: 10,
    borderRadius: Radius.sm,
  },
  error: {
    flex: 1,
    fontFamily: FontFamily.bodyMedium,
    fontSize: 12,
    lineHeight: 16,
    color: '#B42318',
  },
  revokeAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  revokeAllText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11,
    color: '#B42318',
  },
  list: { gap: 10 },
  emptyText: {
    fontFamily: FontFamily.body,
    fontSize: 12,
    color: '#8C7A82',
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 11,
    borderRadius: 12,
    backgroundColor: '#FAF6F8',
    borderWidth: 1,
    borderColor: '#EFE6EA',
  },
  sessionIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sessionTitle: {
    flexShrink: 1,
    fontFamily: FontFamily.bodyBold,
    fontSize: 12.5,
    color: '#1E1418',
  },
  currentBadge: {
    backgroundColor: '#ECFDF3',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  currentBadgeText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 9.5,
    color: '#065F46',
  },
  sessionMeta: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    color: '#6B5860',
    marginTop: 2,
  },
  revokeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2D6DC',
  },
  revokeBtnText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11,
    color: '#B42318',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#F4EEF1',
  },
  historyTitle: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12.5,
    color: '#1E1418',
  },
  failureReason: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    color: '#B42318',
    marginTop: 2,
  },
});
