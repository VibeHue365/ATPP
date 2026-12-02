import React, { useEffect, useMemo, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { productApi } from '@/apis/productApi';
import { AppButton } from '@/components/ui/AppButton';
import { Colors, FontFamily, Radius } from '@/constants/theme';
import { useAuth } from '@/contexts/AuthContext';
import type {
  BodyMeasurementKey,
  FitPreference,
  PublicSizeChart,
  SizeChartRange,
  SizeMeasurementsInput,
  SizeRecommendationResponse,
  SizeRecommendationViolation,
} from '@/types/product';
import { getApiErrorMessage } from '@/utils/apiError';
import { getMediaUrl } from '@/utils/media';

const BODY_KEYS: BodyMeasurementKey[] = [
  'height',
  'weight',
  'chest',
  'waist',
  'hip',
  'shoulder',
  'bicep',
];

const FIELD_META: Record<
  BodyMeasurementKey | 'length',
  { label: string; shortLabel: string; unit: string; placeholder: string }
> = {
  height: { label: 'Chiều cao', shortLabel: 'Cao', unit: 'cm', placeholder: '160' },
  weight: { label: 'Cân nặng', shortLabel: 'Nặng', unit: 'kg', placeholder: '50' },
  chest: { label: 'Vòng ngực', shortLabel: 'Ngực', unit: 'cm', placeholder: '84' },
  waist: { label: 'Vòng eo', shortLabel: 'Eo', unit: 'cm', placeholder: '66' },
  hip: { label: 'Vòng mông', shortLabel: 'Mông', unit: 'cm', placeholder: '90' },
  shoulder: { label: 'Ngang vai', shortLabel: 'Vai', unit: 'cm', placeholder: '37' },
  bicep: { label: 'Bắp tay', shortLabel: 'Bắp tay', unit: 'cm', placeholder: '26' },
  length: { label: 'Dài áo', shortLabel: 'Dài', unit: 'cm', placeholder: '132' },
};

const FIT_OPTIONS: Array<{ value: FitPreference; label: string }> = [
  { value: 'SLIM', label: 'Ôm dáng' },
  { value: 'REGULAR', label: 'Vừa vặn' },
  { value: 'COMFORT', label: 'Thoải mái' },
];

const STATUS_LABELS: Record<SizeRecommendationResponse['status'], string> = {
  UNAVAILABLE: 'Chưa có bảng size xác nhận từ cửa hàng',
  MATCH: 'Size phù hợp với số đo của bạn',
  MULTIPLE_MATCHES: 'Có nhiều size phù hợp',
  PRELIMINARY: 'Gợi ý sơ bộ — cần đối chiếu thêm số đo',
  NO_MATCH: 'Chưa có size khớp hoàn toàn',
  INSUFFICIENT_DATA: 'Cần nhập thêm số đo để tư vấn chính xác',
};

function formatRange(range?: SizeChartRange): string {
  if (!range) return '—';
  return range.min === range.max ? `${range.min}` : `${range.min}–${range.max}`;
}

function describeViolation(violation: SizeRecommendationViolation): string {
  const name = FIELD_META[violation.measurement]?.label ?? violation.measurement;
  const { min, max } = violation.expected;
  if (violation.kind === 'BODY_RANGE') {
    return `${name} ${violation.actual} ${violation.unit} nằm ngoài khoảng ${min}–${max} ${violation.unit} (lệch ${violation.deviation} ${violation.unit}).`;
  }
  const actual = violation.actual as SizeChartRange;
  const overlap = violation.coverage === 'PARTIAL_OVERLAP';
  return `${name}: độ cử động ${actual.min}–${actual.max} cm ${overlap ? 'chỉ giao một phần với' : 'không giao với'} khoảng ${min}–${max} cm cửa hàng khai báo.`;
}

function emptyValues(): Record<BodyMeasurementKey, string> {
  return {
    height: '',
    weight: '',
    chest: '',
    waist: '',
    hip: '',
    shoulder: '',
    bicep: '',
  };
}

export interface ProductSizeChartModalProps {
  visible: boolean;
  productId: string;
  productName: string;
  selectedSize?: string;
  onClose: () => void;
  onApplySize: (size: string) => void;
}

export function ProductSizeChartModal({
  visible,
  productId,
  productName,
  selectedSize,
  onClose,
  onApplySize,
}: ProductSizeChartModalProps) {
  const { user } = useAuth();
  const [chart, setChart] = useState<PublicSizeChart | null>(null);
  const [chartStatus, setChartStatus] = useState<'LOADING' | 'READY' | 'UNAVAILABLE' | 'ERROR'>(
    'LOADING',
  );
  const [values, setValues] = useState<Record<BodyMeasurementKey, string>>(emptyValues);
  const [fitPreference, setFitPreference] = useState<FitPreference | null>('REGULAR');
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [recommendation, setRecommendation] = useState<SizeRecommendationResponse | null>(null);

  useEffect(() => {
    if (!visible || !productId) return;
    let cancelled = false;
    setChartStatus('LOADING');
    setErrorText('');
    setRecommendation(null);

    const saved = (user?.preferences as Record<string, any> | undefined)?.sizeInfo as
      | (Partial<Record<BodyMeasurementKey, number | null>> & { fitPreference?: FitPreference })
      | undefined;
    if (saved) {
      setValues(
        Object.fromEntries(
          BODY_KEYS.map((key) => [
            key,
            typeof saved[key] === 'number' && Number.isFinite(saved[key]) && saved[key]! > 0
              ? String(saved[key])
              : '',
          ]),
        ) as Record<BodyMeasurementKey, string>,
      );
      if (saved.fitPreference && ['SLIM', 'REGULAR', 'COMFORT'].includes(saved.fitPreference)) {
        setFitPreference(saved.fitPreference);
      }
    }

    productApi
      .sizeChart(productId)
      .then((res) => {
        if (cancelled) return;
        if (res?.status === 'READY' && res.sizeChart) {
          setChart(res.sizeChart);
          setChartStatus('READY');
        } else {
          setChart(null);
          setChartStatus('UNAVAILABLE');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setChart(null);
          setChartStatus('ERROR');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [visible, productId, user]);

  const activeChartColumns = useMemo<Array<BodyMeasurementKey | 'length'>>(() => {
    if (!chart?.rows?.length) return [];
    const allCols: Array<BodyMeasurementKey | 'length'> = [
      'height',
      'weight',
      'chest',
      'waist',
      'hip',
      'shoulder',
      'bicep',
      'length',
    ];
    return allCols.filter((col) => chart.rows.some((row) => Boolean(row[col])));
  }, [chart]);

  const handleRecommend = async () => {
    setErrorText('');
    const payload: SizeMeasurementsInput = { fitPreference };
    let hasAnyNumber = false;
    for (const key of BODY_KEYS) {
      const raw = values[key].trim().replace(',', '.');
      if (!raw) {
        payload[key] = null;
        continue;
      }
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setErrorText(`${FIELD_META[key].label} phải là số dương hợp lệ.`);
        return;
      }
      payload[key] = parsed;
      hasAnyNumber = true;
    }
    if (!hasAnyNumber) {
      setErrorText(
        'Vui lòng nhập ít nhất chiều cao, cân nặng hoặc các vòng đo để hệ thống đối chiếu.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await productApi.recommendSize(productId, payload);
      setRecommendation(res);
    } catch (cause) {
      setErrorText(getApiErrorMessage(cause, 'Không thể tính gợi ý size lúc này.'));
    } finally {
      setSubmitting(false);
    }
  };

  const chartImageUrl = chart?.imageUrl ? getMediaUrl(chart.imageUrl) : null;
  const recommendedEvaluation = useMemo(() => {
    if (!recommendation?.recommendedSize) return null;
    return (
      recommendation.evaluations.find((ev) => ev.size === recommendation.recommendedSize) ?? null
    );
  }, [recommendation]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>BẢNG SIZE XÁC MINH TỪ CỬA HÀNG</Text>
              <Text style={styles.title} numberOfLines={1}>
                {productName}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Đóng bảng size"
              onPress={onClose}
              style={styles.closeBtn}
            >
              <Ionicons name="close" size={20} color="#1B1C1C" />
            </Pressable>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scrollContent}
          >
            {chartStatus === 'LOADING' ? (
              <View style={styles.stateBox}>
                <ActivityIndicator color={Colors.primary} />
                <Text style={styles.stateText}>Đang tải bảng size thật của mẫu áo...</Text>
              </View>
            ) : chartStatus === 'ERROR' ? (
              <View style={styles.noticeCard}>
                <Ionicons name="alert-circle-outline" size={18} color={Colors.error} />
                <Text style={styles.noticeText}>
                  Không thể tải bảng size lúc này. Vui lòng đóng và mở lại.
                </Text>
              </View>
            ) : chartStatus === 'UNAVAILABLE' || !chart ? (
              <View style={styles.noticeCard}>
                <Ionicons name="information-circle-outline" size={18} color={Colors.primary} />
                <Text style={styles.noticeText}>
                  Cửa hàng chưa cấu hình bảng size chi tiết cho mẫu này. Bạn vẫn có thể chọn size trực tiếp hoặc nhắn tin cho tiệm để được đo tư vấn chuẩn nhất.
                </Text>
              </View>
            ) : (
              <>
                <View style={styles.typeBanner}>
                  <Ionicons name="checkmark-circle" size={15} color={Colors.success} />
                  <Text style={styles.typeBannerText}>
                    {chart.measurementType === 'BODY'
                      ? 'Số đo cơ thể phù hợp (BODY)'
                      : 'Số đo thực tế của áo (GARMENT — đã gồm cử động)'}
                    {` · Đơn vị ${chart.lengthUnit.toLowerCase()} / ${chart.weightUnit.toLowerCase()}`}
                  </Text>
                </View>

                <View style={styles.tableHeaderRow}>
                  <Text style={styles.sectionLabel}>THÔNG SỐ BẢNG SIZE CỦA SHOP</Text>
                  {chartImageUrl ? (
                    <Pressable onPress={() => void Linking.openURL(chartImageUrl)}>
                      <Text style={styles.linkText}>Ảnh gốc ↗</Text>
                    </Pressable>
                  ) : null}
                </View>

                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.table}>
                    <View style={[styles.row, styles.headerRow]}>
                      <Text style={[styles.headerCell, styles.sizeCol]}>Size</Text>
                      {activeChartColumns.map((col) => (
                        <Text key={col} style={styles.headerCell}>
                          {FIELD_META[col].shortLabel} ({FIELD_META[col].unit})
                        </Text>
                      ))}
                    </View>
                    {chart.rows.map((row) => {
                      const isRecommended = recommendation?.recommendedSize === row.size;
                      const isSelected = selectedSize === row.size;
                      return (
                        <View
                          key={row.size}
                          style={[
                            styles.row,
                            isSelected && styles.rowSelected,
                            isRecommended && styles.rowHighlight,
                          ]}
                        >
                          <Text style={[styles.cell, styles.sizeCol, styles.sizeText]}>
                            {row.size}
                          </Text>
                          {activeChartColumns.map((col) => (
                            <Text key={`${row.size}-${col}`} style={styles.cell}>
                              {formatRange(row[col])}
                            </Text>
                          ))}
                        </View>
                      );
                    })}
                  </View>
                </ScrollView>

                <Text style={[styles.sectionLabel, { marginTop: 4 }]}>
                  NHẬP SỐ ĐO ĐỂ ĐỐI CHIẾU TỰ ĐỘNG
                </Text>
                <View style={styles.inputGrid}>
                  {BODY_KEYS.map((key) => {
                    const meta = FIELD_META[key];
                    const relevant =
                      activeChartColumns.includes(key) || key === 'height' || key === 'weight';
                    if (!relevant) return null;
                    return (
                      <View key={key} style={styles.inputField}>
                        <Text style={styles.inputLabel}>
                          {meta.label} ({meta.unit})
                        </Text>
                        <TextInput
                          value={values[key]}
                          onChangeText={(next) =>
                            setValues((prev) => ({ ...prev, [key]: next }))
                          }
                          keyboardType="decimal-pad"
                          placeholder={meta.placeholder}
                          placeholderTextColor="#8F8E8E"
                          style={styles.input}
                        />
                      </View>
                    );
                  })}
                </View>

                <View style={styles.fitSection}>
                  <Text style={styles.inputLabel}>Sở thích mặc</Text>
                  <View style={styles.fitRow}>
                    {FIT_OPTIONS.map((opt) => {
                      const active = fitPreference === opt.value;
                      return (
                        <Pressable
                          key={opt.value}
                          onPress={() => setFitPreference(opt.value)}
                          style={[styles.fitPill, active && styles.fitPillActive]}
                        >
                          <Text style={[styles.fitPillText, active && styles.fitPillTextActive]}>
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}

                <AppButton
                  title="Tư vấn Size theo bảng đo"
                  loading={submitting}
                  onPress={() => void handleRecommend()}
                />

                {recommendation ? (
                  <View style={styles.resultCard}>
                    <View style={styles.resultTopRow}>
                      {recommendation.recommendedSize ? (
                        <View style={styles.sizeBadge}>
                          <Text style={styles.sizeBadgeText}>
                            SIZE {recommendation.recommendedSize}
                          </Text>
                        </View>
                      ) : null}
                      <Text style={styles.resultStatus}>
                        {STATUS_LABELS[recommendation.status]}
                      </Text>
                    </View>

                    {recommendation.candidates.length > 1 ? (
                      <Text style={styles.resultNote}>
                        Các size phù hợp: {recommendation.candidates.join(', ')}
                      </Text>
                    ) : null}

                    {recommendation.missingMeasurements.length > 0 ? (
                      <Text style={styles.resultNote}>
                        Thiếu thông số để đối chiếu chính xác hơn:{' '}
                        {recommendation.missingMeasurements
                          .map((k) =>
                            k === 'fitPreference'
                              ? 'sở thích mặc'
                              : FIELD_META[k]?.label.toLowerCase(),
                          )
                          .join(', ')}
                        .
                      </Text>
                    ) : null}

                    {recommendedEvaluation?.violations?.slice(0, 2).map((v, idx) => (
                      <Text key={`${v.measurement}-${idx}`} style={styles.resultWarn}>
                        • {describeViolation(v)}
                      </Text>
                    ))}

                    {recommendation.warnings?.map((warn, idx) => (
                      <Text key={`warn-${idx}`} style={styles.resultWarn}>
                        • {warn}
                      </Text>
                    ))}

                    {recommendation.closestSizes.length > 0 && !recommendation.recommendedSize ? (
                      <Text style={styles.resultNote}>
                        Size gần nhất: {recommendation.closestSizes.join(', ')}
                      </Text>
                    ) : null}

                    {recommendation.recommendedSize ? (
                      <Pressable
                        style={styles.applyBtn}
                        onPress={() => {
                          onApplySize(recommendation.recommendedSize!);
                          onClose();
                        }}
                      >
                        <Ionicons name="checkmark-circle" size={16} color="#FFFFFF" />
                        <Text style={styles.applyBtnText}>
                          Áp dụng Size {recommendation.recommendedSize}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(27, 20, 22, 0.5)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '88%',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 24,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E5D8DC',
    alignSelf: 'center',
    marginBottom: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#EFECEB',
    marginBottom: 12,
  },
  eyebrow: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10,
    letterSpacing: 0.7,
    color: Colors.primary,
  },
  title: {
    fontFamily: FontFamily.displayBold,
    fontSize: 17,
    color: '#1B1C1C',
    marginTop: 2,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F5ECEF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    gap: 12,
    paddingBottom: 16,
  },
  stateBox: {
    paddingVertical: 28,
    alignItems: 'center',
    gap: 10,
  },
  stateText: {
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    color: '#665B60',
  },
  noticeCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    backgroundColor: '#FFF5F8',
    borderWidth: 1,
    borderColor: '#F3C4D5',
  },
  noticeText: {
    flex: 1,
    fontFamily: FontFamily.body,
    fontSize: 12.5,
    lineHeight: 19,
    color: '#5C474F',
  },
  typeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
  },
  typeBannerText: {
    flex: 1,
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11.5,
    color: '#065F46',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionLabel: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10.5,
    letterSpacing: 0.6,
    color: '#665B60',
  },
  linkText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11.5,
    color: Colors.primary,
  },
  table: {
    borderWidth: 1,
    borderColor: '#EFECEB',
    borderRadius: 12,
    overflow: 'hidden',
    minWidth: '100%',
  },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: '#F5F3F3',
    backgroundColor: '#FFFFFF',
  },
  headerRow: {
    backgroundColor: '#FBF5F7',
  },
  rowSelected: {
    backgroundColor: '#FFF8FA',
  },
  rowHighlight: {
    backgroundColor: '#FFE8F0',
  },
  sizeCol: {
    width: 60,
  },
  headerCell: {
    width: 84,
    paddingVertical: 9,
    paddingHorizontal: 8,
    fontFamily: FontFamily.bodyBold,
    fontSize: 11,
    color: '#5C474F',
    textAlign: 'center',
  },
  cell: {
    width: 84,
    paddingVertical: 9,
    paddingHorizontal: 8,
    fontFamily: FontFamily.body,
    fontSize: 11.5,
    color: '#1B1C1C',
    textAlign: 'center',
  },
  sizeText: {
    fontFamily: FontFamily.bodyBold,
    color: Colors.primary,
  },
  inputGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  inputField: {
    width: '48.2%',
    gap: 4,
  },
  inputLabel: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 11.5,
    color: '#544B4F',
  },
  input: {
    height: 42,
    borderWidth: 1,
    borderColor: '#E5DCE0',
    borderRadius: 12,
    paddingHorizontal: 12,
    backgroundColor: '#FBF9F9',
    fontFamily: FontFamily.body,
    fontSize: 13,
    color: '#1B1C1C',
  },
  fitSection: {
    gap: 6,
  },
  fitRow: {
    flexDirection: 'row',
    gap: 8,
  },
  fitPill: {
    flex: 1,
    height: 36,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: '#E5DCE0',
    backgroundColor: '#FBF9F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fitPillActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  fitPillText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12,
    color: '#544B4F',
  },
  fitPillTextActive: {
    color: '#FFFFFF',
  },
  errorText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12,
    color: Colors.error,
  },
  resultCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#FFF5F8',
    borderWidth: 1,
    borderColor: '#F3C4D5',
    gap: 8,
  },
  resultTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  sizeBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radius.pill,
    backgroundColor: Colors.primary,
  },
  sizeBadgeText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 11.5,
    color: '#FFFFFF',
  },
  resultStatus: {
    flex: 1,
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#1E1418',
  },
  resultNote: {
    fontFamily: FontFamily.body,
    fontSize: 12,
    lineHeight: 18,
    color: '#5C474F',
  },
  resultWarn: {
    fontFamily: FontFamily.body,
    fontSize: 11.5,
    lineHeight: 17,
    color: '#B45309',
  },
  applyBtn: {
    marginTop: 4,
    height: 42,
    borderRadius: Radius.pill,
    backgroundColor: Colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  applyBtnText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#FFFFFF',
  },
});
