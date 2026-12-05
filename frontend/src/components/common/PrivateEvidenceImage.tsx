import { useEffect, useState, type CSSProperties } from 'react';
import { httpClient } from '../../services/httpClient';

interface PrivateEvidenceImageProps {
  reference: string;
  legacyUrl: string;
  alt: string;
  imageStyle?: CSSProperties;
  linkStyle?: CSSProperties;
}

const isPrivateEvidence = (reference: string) =>
  reference.startsWith('private://dispute-evidence-private/');

export function PrivateEvidenceImage({
  reference,
  legacyUrl,
  alt,
  imageStyle,
  linkStyle,
}: PrivateEvidenceImageProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const privateEvidence = isPrivateEvidence(reference);

  useEffect(() => {
    if (!privateEvidence) return;

    const controller = new AbortController();
    let nextObjectUrl: string | null = null;
    setObjectUrl(null);
    setFailed(false);

    const load = async () => {
      try {
        const blob = await httpClient.getBlob(
          `/api/disputes/incidents/evidence?ref=${encodeURIComponent(reference)}`,
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        nextObjectUrl = URL.createObjectURL(blob);
        setObjectUrl(nextObjectUrl);
      } catch (error: any) {
        if (!controller.signal.aborted) {
          console.error('[DEBUG] PrivateEvidenceImage load failed:', error?.message || error);
          setFailed(true);
        }
      }
    };

    void load();
    return () => {
      controller.abort();
      if (nextObjectUrl) URL.revokeObjectURL(nextObjectUrl);
    };
  }, [privateEvidence, reference]);

  const source = privateEvidence ? objectUrl : legacyUrl;
  const openable = Boolean(source && !failed);

  return (
    <a
      href={source || undefined}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        if (!openable) event.preventDefault();
      }}
      style={linkStyle}
      aria-label={alt}
    >
      {source ? (
        <img src={source} alt={alt} style={imageStyle} />
      ) : (
        <span style={{ ...imageStyle, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: '#7A7A7A', background: '#F5F5F5' }}>
          {failed ? 'Không thể tải ảnh' : 'Đang tải…'}
        </span>
      )}
    </a>
  );
}