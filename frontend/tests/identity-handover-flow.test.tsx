import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import {
  getCustomerPickupBlockState,
  getHandoverIdentityBadge,
} from '../src/components/identity/identityStatusHelper';
import { ProviderIdentityHandoverCard } from '../src/components/identity/ProviderIdentityHandoverCard';
import { CustomerIdentityHandoverCard } from '../src/components/identity/CustomerIdentityHandoverCard';

vi.mock('sweetalert2', () => ({
  default: {
    fire: vi.fn().mockResolvedValue({ isConfirmed: false }),
    showValidationMessage: vi.fn(),
    resetValidationMessage: vi.fn(),
  },
}));

describe('CCCD Handover Honest Status & Proxy Authorization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('never labels uploaded CCCD as counter-verified until shop confirms physical verification', () => {
    const uploadedUnverified = getHandoverIdentityBadge({
      hasIdentityCard: true,
      ocrStatus: 'OCR_PASSED',
      ocrWarnings: [],
      identityCounterVerification: { verified: false },
    });
    expect(uploadedUnverified.key).toBe('AWAITING_COUNTER');
    expect(uploadedUnverified.label).toContain('Chờ đối chiếu bản gốc');
    expect(uploadedUnverified.label).not.toContain('Đã xác thực');

    const ocrMismatch = getHandoverIdentityBadge({
      hasIdentityCard: true,
      ocrStatus: 'NEEDS_MANUAL_REVIEW',
      ocrWarnings: ['OWNER_NAME_MISMATCH'],
      identityCounterVerification: { verified: false },
    });
    expect(ocrMismatch.key).toBe('NEEDS_REVIEW');
    expect(ocrMismatch.tone).toBe('red');

    const verified = getHandoverIdentityBadge({
      hasIdentityCard: true,
      ocrStatus: 'OCR_PASSED',
      ocrWarnings: [],
      identityCounterVerification: { verified: true, verificationMethod: 'PHYSICAL_CCCD' },
    });
    expect(verified.key).toBe('COUNTER_VERIFIED');
    expect(verified.label).toBe('Đã đối chiếu bản gốc tại quầy');
  });

  it('blocks customer pickup confirmation in exact priority order until shop verifies physical ID', () => {
    expect(getCustomerPickupBlockState({ hasIdentityCard: false }).code).toBe('MISSING_CCCD');

    expect(
      getCustomerPickupBlockState({
        hasIdentityCard: true,
        identityCounterVerification: { verified: false },
      }).code,
    ).toBe('AWAITING_COUNTER_VERIFY');

    expect(
      getCustomerPickupBlockState({
        hasIdentityCard: true,
        identityReuploadRequest: { status: 'PENDING', reason: 'Ảnh mờ' },
        identityCounterVerification: { verified: false },
      }).code,
    ).toBe('REUPLOAD_REQUIRED');

    expect(
      getCustomerPickupBlockState({
        hasIdentityCard: true,
        pickupAuthorization: {
          mode: 'PROXY',
          status: 'REQUESTED_BY_PROVIDER',
          proxyFullName: 'Nguyễn Văn B',
        },
      }).code,
    ).toBe('PROXY_PENDING');

    expect(
      getCustomerPickupBlockState({
        hasIdentityCard: true,
        pickupAuthorization: {
          mode: 'PROXY',
          status: 'REJECTED',
          proxyFullName: 'Nguyễn Văn B',
        },
      }).code,
    ).toBe('PROXY_REJECTED');

    expect(
      getCustomerPickupBlockState({
        hasIdentityCard: true,
        pickupAuthorization: {
          mode: 'PROXY',
          status: 'APPROVED',
          proxyFullName: 'Lê Đặng Nhật Huy',
        },
        identityReuploadRequest: {
          status: 'PENDING',
          reasonCode: 'PROXY_CCCD_REQUIRED',
        },
        identityCounterVerification: { verified: false },
      }).code,
    ).toBe('AWAITING_COUNTER_VERIFY');

    expect(
      getCustomerPickupBlockState({
        hasIdentityCard: true,
        pickupAuthorization: {
          mode: 'PROXY',
          status: 'APPROVED',
          proxyFullName: 'Nguyễn Văn B',
        },
        identityCounterVerification: { verified: true },
      }).blocked,
    ).toBe(false);
  });

  it('renders provider OCR warning inline, counter verify button in PICKUP_PENDING, and zero file upload inputs', () => {
    const { container } = render(
      <ProviderIdentityHandoverCard
        bookingId="b1"
        bookingStatus="PICKUP_PENDING"
        summary={{
          hasIdentityCard: true,
          idNumberMasked: '046******234',
          ocrStatus: 'NEEDS_MANUAL_REVIEW',
          ocrWarnings: ['OWNER_NAME_MISMATCH'],
          identityCounterVerification: { verified: false },
        }}
        onViewCccd={vi.fn()}
      />,
    );

    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.getByText(/Cần kiểm tra kỹ tại quầy/i)).toBeTruthy();
    expect(screen.getByText(/chưa khớp tên người nhận/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Xác nhận đã đối chiếu bản gốc/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Yêu cầu CCCD \/ Nhận hộ/i })).toBeTruthy();
  });

  it('shows red alert and hides counter-verify button when customer rejects proxy pickup', () => {
    render(
      <ProviderIdentityHandoverCard
        bookingId="b2"
        bookingStatus="PICKUP_PENDING"
        summary={{
          hasIdentityCard: true,
          ocrStatus: 'OCR_PASSED',
          ocrWarnings: [],
          pickupAuthorization: {
            mode: 'PROXY',
            status: 'REJECTED',
            proxyFullName: 'Người Lạ',
            rejectionReason: 'Tôi không nhờ ai lấy hộ',
          },
          identityCounterVerification: { verified: false },
        }}
        onViewCccd={vi.fn()}
      />,
    );

    expect(screen.getByText(/TỪ CHỐI ủy quyền nhận hộ/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Xác nhận đã đối chiếu bản gốc/i })).toBeNull();
  });

  it('lets customer expand proactive proxy form and view pending provider proxy approval banner', () => {
    const { rerender } = render(
      <CustomerIdentityHandoverCard
        bookingId="b3"
        bookingStatus="CONFIRMED"
        canUploadCccd
        summary={{ hasIdentityCard: false }}
        onUploadCccd={vi.fn()}
        onViewCccd={vi.fn()}
      />,
    );

    const toggle = screen.getByRole('button', { name: /Nhờ người khác đến nhận hộ/i });
    fireEvent.click(toggle);
    expect(screen.getByText(/Khai báo ủy quyền người nhận hộ/i)).toBeTruthy();

    rerender(
      <CustomerIdentityHandoverCard
        bookingId="b3"
        bookingStatus="PICKUP_PENDING"
        canUploadCccd
        summary={{
          hasIdentityCard: true,
          ocrStatus: 'OCR_PASSED',
          ocrWarnings: [],
          pickupAuthorization: {
            mode: 'PROXY',
            status: 'REQUESTED_BY_PROVIDER',
            proxyFullName: 'Nguyễn Văn Chồng',
            proxyPhone: '0905123456',
            proxyRelationship: 'Chồng',
          },
        }}
        onUploadCccd={vi.fn()}
        onViewCccd={vi.fn()}
      />,
    );

    expect(screen.getByText(/Nguyễn Văn Chồng/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Xác nhận ủy quyền/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Từ chối/i })).toBeTruthy();
  });
});
