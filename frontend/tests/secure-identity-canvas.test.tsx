import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SecureIdentityCanvas } from '../src/components/identity/SecureIdentityCanvas';
import { IdentityCardSecureViewer } from '../src/components/identity/IdentityCardSecureViewer';
import { IdentityCardUploader } from '../src/components/identity/IdentityCardUploader';
import { identityService } from '../src/services/identityService';

describe('SecureIdentityCanvas', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('draws Blob onto canvas via createImageBitmap without creating any blob: URL or <img> tag', async () => {
    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL');
    const closeSpy = vi.fn();
    const drawImageSpy = vi.fn();
    const clearRectSpy = vi.fn();

    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({
        width: 800,
        height: 500,
        close: closeSpy,
      }),
    );

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: clearRectSpy,
      drawImage: drawImageSpy,
    } as unknown as CanvasRenderingContext2D);

    const blob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], {
      type: 'image/jpeg',
    });

    const { container, unmount } = render(
      <SecureIdentityCanvas blob={blob} alt="Mặt trước CCCD" />,
    );

    await waitFor(() => {
      expect(drawImageSpy).toHaveBeenCalledTimes(1);
    });

    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(createObjectURLSpy).not.toHaveBeenCalled();
    expect(container.querySelector('img')).toBeNull();
    expect(container.innerHTML).not.toContain('blob:');
    expect(container.innerHTML).not.toContain('data:image');

    const canvas = container.querySelector('canvas');
    expect(canvas).not.toBeNull();
    const contextMenuEvent = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    });
    fireEvent(canvas!, contextMenuEvent);
    expect(contextMenuEvent.defaultPrevented).toBe(true);

    unmount();
    expect(clearRectSpy).toHaveBeenCalled();
  });
});

describe('IdentityCardSecureViewer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('displays Vietnamese OCR warnings, renders watermarked CCCD on canvas with zoom, and creates zero blob: URLs', async () => {
    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL');
    const drawImageSpy = vi.fn();

    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({
        width: 900,
        height: 560,
        close: vi.fn(),
      }),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage: drawImageSpy,
    } as unknown as CanvasRenderingContext2D);

    vi.spyOn(identityService, 'getByContext').mockResolvedValue({
      documentId: 'doc-123',
      hasIdentityCard: true,
      purpose: 'BOOKING_HANDOVER',
      contextId: 'booking-123',
      contextCode: 'TH-123',
      hasFrontImage: true,
      hasBackImage: true,
      idNumberMasked: '046******890',
      fullName: 'NGUYỄN MINH AN',
      ocrStatus: 'NEEDS_MANUAL_REVIEW',
      ocrConfidence: null,
      ocrWarnings: ['OCR_SERVICE_UNAVAILABLE'],
      consentAccepted: true,
      consentVersion: 'nd13-2023-identity-v1',
      consentedAt: new Date().toISOString(),
      encryptionAlgorithm: 'AES-256-GCM',
      encryptionKeyId: 'v1',
      retention: {
        status: 'ACTIVE',
        expiresAt: null,
        remainingSeconds: null,
        legalHoldReason: null,
        purgedAt: null,
        purgeReason: null,
      },
      canViewImages: true,
      canViewAuditLogs: true,
      canPurgeEarly: false,
      capturedByRole: 'CUSTOMER',
      capturedAt: new Date().toISOString(),
    });

    const sampleBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], {
      type: 'image/jpeg',
    });
    vi.spyOn(identityService, 'fetchSecureImageBlob').mockResolvedValue(
      sampleBlob,
    );

    const { container } = render(
      <IdentityCardSecureViewer
        purpose="BOOKING_HANDOVER"
        contextId="booking-123"
        viewerRole="PROVIDER"
      />,
    );

    // Vietnamese OCR warning is displayed
    expect(
      await screen.findByText(/Dịch vụ OCR tự động tạm ngoại tuyến/i),
    ).toBeTruthy();

    // Reveal images -> renders on canvas with zero blob: URLs or <img>
    const revealBtn = screen.getByRole('button', {
      name: /Xác nhận mở xem đối soát/i,
    });
    fireEvent.click(revealBtn);

    await waitFor(() => {
      expect(drawImageSpy).toHaveBeenCalledTimes(2);
    });
    expect(container.querySelectorAll('canvas').length).toBe(2);
    expect(container.querySelector('img')).toBeNull();
    expect(createObjectURLSpy).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toContain('blob:');

    // Zoom toggle works without creating any blob: URL
    const zoomButtons = screen.getAllByRole('button', { name: /Phóng to/i });
    expect(zoomButtons.length).toBe(2);
    fireEvent.click(zoomButtons[0]);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Thu gọn/i })).toBeTruthy();
    });
    expect(container.querySelectorAll('canvas').length).toBe(1);
    expect(createObjectURLSpy).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toContain('blob:');
  });
});

describe('IdentityCardUploader', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('previews selected local CCCD files on canvas without calling URL.createObjectURL', async () => {
    const createObjectURLSpy = vi.spyOn(URL, 'createObjectURL');
    const drawImageSpy = vi.fn();

    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({
        width: 800,
        height: 500,
        close: vi.fn(),
      }),
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      clearRect: vi.fn(),
      drawImage: drawImageSpy,
    } as unknown as CanvasRenderingContext2D);

    const { container } = render(
      <IdentityCardUploader
        purpose="BOOKING_HANDOVER"
        contextId="booking-999"
        retentionLabel="24 giờ sau hoàn tất"
        onUploaded={vi.fn()}
      />,
    );

    const fileInputs = container.querySelectorAll('input[type="file"]');
    expect(fileInputs.length).toBe(2);

    const frontFile = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'front.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(fileInputs[0], { target: { files: [frontFile] } });

    await waitFor(() => {
      expect(drawImageSpy).toHaveBeenCalledTimes(1);
    });
    expect(createObjectURLSpy).not.toHaveBeenCalled();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelectorAll('canvas').length).toBe(1);
    expect(container.innerHTML).not.toContain('blob:');
  });
});
