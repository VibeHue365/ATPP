jest.mock('@/utils/storage', () => ({
  tokenStorage: {
    getAccessToken: jest.fn().mockResolvedValue('mock-access-token'),
    getRefreshToken: jest.fn().mockResolvedValue('mock-refresh-token'),
    replaceTokens: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
  },
}));

import {
  formatIdentityAuditAction,
  formatIdentityOcrStatus,
  formatRetentionCountdown,
  identityEndpointPrefix,
  uint8ArrayToBase64,
} from '@/apis/identityApi';

describe('mobile Identity Vault helpers', () => {
  it('normalizes endpoint prefix cleanly with or without /api suffix', () => {
    expect(identityEndpointPrefix('http://10.0.2.2:3000')).toBe('/api');
    expect(identityEndpointPrefix('http://10.0.2.2:3000/')).toBe('/api');
    expect(identityEndpointPrefix('https://api.tagohue.vn/api')).toBe('');
    expect(identityEndpointPrefix('https://api.tagohue.vn/api/')).toBe('');
  });

  it('encodes binary bytes to Base64 identically across ASCII & padding boundaries', () => {
    const sample = new Uint8Array([72, 101, 108, 108, 111]); // "Hello"
    expect(uint8ArrayToBase64(sample)).toBe('SGVsbG8=');
    expect(uint8ArrayToBase64(new Uint8Array([65]))).toBe('QQ==');
    expect(uint8ArrayToBase64(new Uint8Array([]))).toBe('');
  });

  it('formats retention countdown across all remainingSeconds buckets', () => {
    expect(formatRetentionCountdown(null)).toBe('Lưu giữ tới khi hoàn tất');
    expect(formatRetentionCountdown(0)).toBe('Chuẩn bị tự động xóa');
    expect(formatRetentionCountdown(-15)).toBe('Chuẩn bị tự động xóa');
    expect(formatRetentionCountdown(30)).toBe('Tự động xóa sau 1 phút');
    expect(formatRetentionCountdown(45 * 60)).toBe('Tự động xóa sau 45 phút');
    expect(formatRetentionCountdown(3 * 3600 + 15 * 60)).toBe(
      'Tự động xóa sau 3 giờ 15 phút',
    );
    expect(formatRetentionCountdown(48 * 3600)).toBe('Tự động xóa sau 2 ngày');
    expect(formatRetentionCountdown(75 * 3600)).toBe(
      'Tự động xóa sau 3 ngày 3 giờ',
    );
  });

  it('maps OCR status codes to UI tone and Vietnamese labels', () => {
    expect(formatIdentityOcrStatus('OCR_PASSED')).toEqual({
      label: 'OCR đạt chất lượng',
      tone: 'success',
    });
    expect(formatIdentityOcrStatus('NEEDS_MANUAL_REVIEW')).toEqual({
      label: 'Cần đối chiếu thủ công',
      tone: 'warning',
    });
    expect(formatIdentityOcrStatus('OCR_FAILED')).toEqual({
      label: 'Ảnh mờ / thiếu thông tin',
      tone: 'danger',
    });
    expect(formatIdentityOcrStatus('UNKNOWN')).toEqual({
      label: 'Chưa kiểm tra OCR',
      tone: 'neutral',
    });
  });

  it('maps audit actions to human-readable Vietnamese descriptions with fallback', () => {
    expect(formatIdentityAuditAction('UPLOADED')).toBe(
      'Tải & mã hóa AES-256-GCM',
    );
    expect(formatIdentityAuditAction('VIEW_DENIED')).toBe(
      'Từ chối truy cập (Chặn PBAC)',
    );
    expect(formatIdentityAuditAction('PURGED_BY_USER')).toBe(
      'Chủ tài khoản xóa sớm',
    );
    expect(formatIdentityAuditAction('CUSTOM_EVENT')).toBe('CUSTOM_EVENT');
  });
});
