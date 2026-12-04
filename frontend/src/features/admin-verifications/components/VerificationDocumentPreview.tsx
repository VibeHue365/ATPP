import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../../../config/env';
import { tokenStorage } from '../../../services/tokenStorage';
import type { ProviderDocumentType } from '../../provider-verifications/types';

interface Props {
  verificationId: string;
  documentType: ProviderDocumentType;
  versionNo: number;
  mimeType?: string;
}

export function VerificationDocumentPreview({ verificationId, documentType, versionNo, mimeType }: Props) {
  const [source, setSource] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [purged, setPurged] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;

    const load = async () => {
      try {
        setFailed(false);
        setPurged(false);
        const token = tokenStorage.getAccessToken();
        const isCccd =
          documentType === 'IDENTITY_CARD_FRONT' ||
          documentType === 'IDENTITY_CARD_BACK';
        const reasonQs = isCccd ? '?reason=KYC_REVIEW' : '';
        const response = await fetch(
          `${API_BASE_URL}/admin/provider-verifications/${verificationId}/documents/${documentType}/versions/${versionNo}/view${reasonQs}`,
          { headers: token ? { Authorization: `Bearer ${token}` } : undefined, signal: controller.signal },
        );
        if (response.status === 410) {
          setPurged(true);
          return;
        }
        if (!response.ok) throw new Error('Không thể tải tài liệu.');
        objectUrl = URL.createObjectURL(await response.blob());
        setSource(objectUrl);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };

    void load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentType, verificationId, versionNo]);

  if (purged) {
    return (
      <div
        className="admin-verification-preview__message"
        style={{
          padding: 16,
          borderRadius: 10,
          backgroundColor: '#F8FAFC',
          border: '1px dashed #CBD5E1',
          color: '#334155',
        }}
      >
        Ảnh CCCD gốc đã được tự động xóa theo chính sách lưu trữ ngắn hạn 72 giờ — thông tin che và mã băm HMAC đối chiếu vẫn được bảo toàn.
      </div>
    );
  }
  if (failed) return <p className="admin-verification-preview__message">Không thể tải tài liệu.</p>;
  if (!source) return <p className="admin-verification-preview__message">Đang tải tài liệu…</p>;
  if (mimeType === 'application/pdf') {
    return <iframe className="admin-verification-preview__frame" src={source} title="Tài liệu đối chiếu" />;
  }
  return <img className="admin-verification-preview__image" src={source} alt="Tài liệu đối chiếu" />;
}