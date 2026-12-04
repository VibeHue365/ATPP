import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { Colors, FontFamily, Radius } from '@/constants/theme';
import {
  formatIdentityOcrStatus,
  identityApi,
  type IdentityDocumentSummary,
  type IdentityPurpose,
} from '@/apis/identityApi';
import { prepareImageUploadPart } from '@/utils/imageUpload';

export interface IdentityCardUploaderProps {
  purpose: IdentityPurpose;
  contextId: string;
  bookingCode?: string | null;
  defaultFullName?: string;
  existingSummary?: IdentityDocumentSummary | null;
  onSuccess?: (summary: IdentityDocumentSummary) => void;
  onCancel?: () => void;
}

export function IdentityCardUploader({
  purpose,
  contextId,
  bookingCode,
  defaultFullName = '',
  existingSummary,
  onSuccess,
  onCancel,
}: IdentityCardUploaderProps) {
  const [frontAsset, setFrontAsset] = useState<ImagePicker.ImagePickerAsset | null>(
    null,
  );
  const [backAsset, setBackAsset] = useState<ImagePicker.ImagePickerAsset | null>(
    null,
  );
  const [fullName, setFullName] = useState(
    existingSummary?.fullName || defaultFullName || '',
  );
  const [idNumber, setIdNumber] = useState('');
  const [notes, setNotes] = useState(existingSummary?.notes || '');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ocrPreview, setOcrPreview] = useState<{
    status: string;
    warnings: string[];
  } | null>(null);

  const retentionText =
    purpose === 'PROVIDER_KYC'
      ? 'Tự động hủy ảnh & khóa giải mã sau 72 giờ kể từ khi duyệt/từ chối hồ sơ.'
      : 'Tự động hủy ảnh & khóa giải mã sau 24 giờ kể từ khi đơn hoàn tất hoặc hủy (trừ trường hợp tranh chấp/mất đồ).';

  const pickImage = async (
    side: 'front' | 'back',
    source: 'camera' | 'library',
  ) => {
    setErrorMsg(null);
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert(
            'Cần quyền Camera',
            'Vui lòng cấp quyền truy cập máy ảnh để chụp ảnh CCCD rõ nét.',
          );
          return;
        }
        const result = await ImagePicker.launchCameraAsync({
          mediaTypes: ['images'],
          quality: 0.85,
          allowsEditing: false,
        });
        if (!result.canceled && result.assets[0]) {
          if (side === 'front') setFrontAsset(result.assets[0]);
          else setBackAsset(result.assets[0]);
        }
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          Alert.alert(
            'Cần quyền Thư viện ảnh',
            'Vui lòng cấp quyền thư viện ảnh để chọn ảnh CCCD.',
          );
          return;
        }
        const result = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'],
          quality: 0.85,
          allowsEditing: false,
        });
        if (!result.canceled && result.assets[0]) {
          if (side === 'front') setFrontAsset(result.assets[0]);
          else setBackAsset(result.assets[0]);
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể chọn ảnh từ thiết bị.');
    }
  };

  const handleUpload = async () => {
    setErrorMsg(null);
    if (!consentAccepted) {
      setErrorMsg(
        'Vui lòng tích đồng ý xử lý & bảo mật dữ liệu CCCD theo Nghị định 13/2023/NĐ-CP.',
      );
      return;
    }
    const hasExistingImages =
      Boolean(existingSummary?.hasFrontImage) || Boolean(existingSummary?.hasBackImage);
    if (!frontAsset && !backAsset && !hasExistingImages) {
      setErrorMsg('Vui lòng chọn ít nhất ảnh CCCD mặt trước hoặc mặt sau.');
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('purpose', purpose);
      formData.append('contextId', contextId);
      formData.append('consentAccepted', 'true');
      formData.append('consentVersion', 'ND13-2023-V1');
      if (fullName.trim()) formData.append('fullName', fullName.trim());
      if (idNumber.trim()) formData.append('idNumber', idNumber.trim());
      if (notes.trim()) formData.append('notes', notes.trim());

      if (frontAsset) {
        const frontPart = await prepareImageUploadPart(
          frontAsset,
          'cccd-front.jpg',
        );
        formData.append('front', frontPart as unknown as Blob);
      }
      if (backAsset) {
        const backPart = await prepareImageUploadPart(backAsset, 'cccd-back.jpg');
        formData.append('back', backPart as unknown as Blob);
      }

      const summary = await identityApi.uploadDocument(formData);
      setOcrPreview({
        status: summary.ocrStatus,
        warnings: summary.ocrWarnings || [],
      });
      Alert.alert(
        'Đã mã hóa & lưu CCCD',
        `CCCD đã được xóa dữ liệu EXIF/GPS và mã hóa AES-256-GCM.${
          summary.ocrStatus === 'OCR_PASSED'
            ? ' OCR kiểm tra chất lượng ảnh đạt chuẩn.'
            : ''
        }`,
      );
      onSuccess?.(summary);
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Không thể tải lên ảnh CCCD.';
      setErrorMsg(Array.isArray(msg) ? msg.join(', ') : String(msg));
    } finally {
      setUploading(false);
    }
  };

  const renderSlot = (side: 'front' | 'back') => {
    const isFront = side === 'front';
    const asset = isFront ? frontAsset : backAsset;
    const hasServerImage = isFront
      ? Boolean(existingSummary?.hasFrontImage)
      : Boolean(existingSummary?.hasBackImage);

    return (
      <View style={styles.slotBox}>
        <View style={styles.slotHeader}>
          <Text style={styles.slotTitle}>
            {isFront ? 'Mặt trước CCCD *' : 'Mặt sau CCCD'}
          </Text>
          {hasServerImage && !asset && (
            <View style={styles.serverPill}>
              <Text style={styles.serverPillText}>Đã lưu bảo mật</Text>
            </View>
          )}
        </View>

        {asset ? (
          <View style={styles.previewWrap}>
            <Image
              source={{ uri: asset.uri }}
              style={styles.previewImg}
              contentFit="cover"
            />
            <Pressable
              style={styles.removeBtn}
              onPress={() => (isFront ? setFrontAsset(null) : setBackAsset(null))}
            >
              <Ionicons name="close-circle" size={22} color="#DC2626" />
            </Pressable>
          </View>
        ) : (
          <View style={styles.emptySlot}>
            <Ionicons name="id-card-outline" size={26} color={Colors.textMuted} />
            <Text style={styles.emptySlotText}>
              {hasServerImage
                ? 'Chọn ảnh mới nếu muốn cập nhật'
                : 'Chưa chọn ảnh'}
            </Text>
          </View>
        )}

        <View style={styles.pickRow}>
          <Pressable
            style={styles.pickBtn}
            onPress={() => void pickImage(side, 'camera')}
          >
            <Ionicons name="camera-outline" size={16} color={Colors.primary} />
            <Text style={styles.pickBtnText}>Chụp ảnh</Text>
          </Pressable>
          <Pressable
            style={styles.pickBtn}
            onPress={() => void pickImage(side, 'library')}
          >
            <Ionicons name="images-outline" size={16} color={Colors.primary} />
            <Text style={styles.pickBtnText}>Thư viện</Text>
          </Pressable>
        </View>
      </View>
    );
  };

  const ocrBadge = ocrPreview ? formatIdentityOcrStatus(ocrPreview.status) : null;

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>
            Tải CCCD đối soát bảo mật{bookingCode ? ` • #${bookingCode}` : ''}
          </Text>
          <Text style={styles.subtitle}>
            Ảnh được xóa GPS/EXIF, mã hóa AES-256-GCM trước khi lưu & gắn watermark
            chống chụp lại khi đối soát.
          </Text>
        </View>
        {onCancel && (
          <Pressable onPress={onCancel} hitSlop={8}>
            <Ionicons name="close" size={20} color={Colors.textMuted} />
          </Pressable>
        )}
      </View>

      <View style={styles.securityNote}>
        <Ionicons name="shield-checkmark-outline" size={16} color="#065F46" />
        <Text style={styles.securityNoteText}>{retentionText}</Text>
      </View>

      <View style={{ gap: 10 }}>
        {renderSlot('front')}
        {renderSlot('back')}
      </View>

      <View style={styles.inputsGroup}>
        <View style={styles.inputField}>
          <Text style={styles.inputLabel}>HỌ TÊN TRÊN CCCD</Text>
          <TextInput
            value={fullName}
            onChangeText={setFullName}
            placeholder="VD: NGUYỄN VĂN AN"
            placeholderTextColor="#9CA3AF"
            style={styles.textInput}
          />
        </View>

        <View style={styles.inputField}>
          <Text style={styles.inputLabel}>
            SỐ CCCD (TÙY CHỌN — ĐỂ TRỐNG NẾU ĐỂ OCR ĐỌC TỰ ĐỘNG)
          </Text>
          <TextInput
            value={idNumber}
            onChangeText={setIdNumber}
            keyboardType="number-pad"
            maxLength={12}
            placeholder="046xxxxxxxxx"
            placeholderTextColor="#9CA3AF"
            style={styles.textInput}
          />
        </View>

        <View style={styles.inputField}>
          <Text style={styles.inputLabel}>GHI CHÚ BỔ SUNG (NẾU CÓ)</Text>
          <TextInput
            value={notes}
            onChangeText={setNotes}
            placeholder="VD: Chụp thiếu sáng nhẹ..."
            placeholderTextColor="#9CA3AF"
            style={styles.textInput}
          />
        </View>
      </View>

      {ocrBadge && (
        <View style={styles.ocrBox}>
          <Text style={styles.ocrLabel}>Kết quả kiểm tra ảnh: {ocrBadge.label}</Text>
          {ocrPreview?.warnings.map((w, idx) => (
            <Text key={idx} style={styles.ocrWarning}>
              • {w}
            </Text>
          ))}
        </View>
      )}

      <Pressable
        style={styles.consentRow}
        onPress={() => setConsentAccepted((prev) => !prev)}
      >
        <Ionicons
          name={consentAccepted ? 'checkbox' : 'square-outline'}
          size={22}
          color={consentAccepted ? Colors.primary : Colors.textMuted}
        />
        <Text style={styles.consentText}>
          Tôi đồng ý cung cấp ảnh CCCD để mã hóa bảo mật (AES-256-GCM), ghi nhật ký
          truy cập minh bạch và tự động xóa theo Nghị định 13/2023/NĐ-CP.
        </Text>
      </Pressable>

      {errorMsg && (
        <View style={styles.errorBox}>
          <Ionicons name="alert-circle-outline" size={16} color="#DC2626" />
          <Text style={styles.errorText}>{errorMsg}</Text>
        </View>
      )}

      <View style={styles.actionRow}>
        {onCancel && (
          <Pressable
            style={styles.cancelBtn}
            onPress={onCancel}
            disabled={uploading}
          >
            <Text style={styles.cancelBtnText}>Đóng</Text>
          </Pressable>
        )}
        <Pressable
          style={[
            styles.submitBtn,
            (!consentAccepted || uploading) && styles.submitBtnDisabled,
          ]}
          onPress={() => void handleUpload()}
          disabled={uploading}
        >
          {uploading ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name="lock-closed-outline" size={16} color="#FFFFFF" />
          )}
          <Text style={styles.submitBtnText}>
            {uploading ? 'Đang mã hóa & tải lên...' : 'Mã hóa & Tải CCCD'}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  title: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 14,
    color: Colors.text,
  },
  subtitle: {
    fontFamily: FontFamily.body,
    fontSize: 12,
    color: Colors.textSecondary,
    marginTop: 2,
    lineHeight: 17,
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: Radius.sm,
    padding: 10,
  },
  securityNoteText: {
    flex: 1,
    fontFamily: FontFamily.bodyMedium,
    fontSize: 11.5,
    color: '#065F46',
    lineHeight: 16,
  },
  slotBox: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: Radius.md,
    padding: 10,
    gap: 8,
    backgroundColor: '#FAFAFA',
  },
  slotHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  slotTitle: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12.5,
    color: Colors.text,
  },
  serverPill: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.pill,
  },
  serverPillText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 10.5,
    color: '#059669',
  },
  previewWrap: {
    position: 'relative',
    borderRadius: Radius.sm,
    overflow: 'hidden',
    height: 136,
    backgroundColor: '#111827',
  },
  previewImg: {
    width: '100%',
    height: '100%',
  },
  removeBtn: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: 99,
  },
  emptySlot: {
    height: 82,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#D1D5DB',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
  },
  emptySlotText: {
    fontFamily: FontFamily.body,
    fontSize: 11.5,
    color: Colors.textMuted,
  },
  pickRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pickBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: Radius.sm,
    backgroundColor: '#FFF0F3',
    borderWidth: 1,
    borderColor: '#FECDD3',
  },
  pickBtnText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12,
    color: Colors.primary,
  },
  inputsGroup: {
    gap: 8,
  },
  inputField: {
    gap: 4,
  },
  inputLabel: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 10.5,
    color: Colors.textMuted,
    letterSpacing: 0.4,
  },
  textInput: {
    borderWidth: 1,
    borderColor: '#D1D5DB',
    borderRadius: Radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    fontFamily: FontFamily.body,
    color: Colors.text,
    backgroundColor: '#FFFFFF',
  },
  ocrBox: {
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
    borderRadius: Radius.sm,
    padding: 8,
    gap: 2,
  },
  ocrLabel: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12,
    color: '#1E40AF',
  },
  ocrWarning: {
    fontFamily: FontFamily.body,
    fontSize: 11,
    color: '#1E3A8A',
  },
  consentRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingVertical: 4,
  },
  consentText: {
    flex: 1,
    fontFamily: FontFamily.body,
    fontSize: 12,
    color: Colors.textSecondary,
    lineHeight: 17,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: Radius.sm,
    padding: 8,
  },
  errorText: {
    flex: 1,
    fontFamily: FontFamily.bodyMedium,
    fontSize: 12,
    color: '#B91C1C',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: '#D1D5DB',
  },
  cancelBtnText: {
    fontFamily: FontFamily.bodySemiBold,
    fontSize: 12.5,
    color: Colors.textSecondary,
  },
  submitBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    paddingVertical: 11,
    borderRadius: Radius.sm,
  },
  submitBtnDisabled: {
    opacity: 0.6,
  },
  submitBtnText: {
    fontFamily: FontFamily.bodyBold,
    fontSize: 13,
    color: '#FFFFFF',
  },
});
