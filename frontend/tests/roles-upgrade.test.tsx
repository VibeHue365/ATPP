import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RolesPanel } from '../src/features/provider-dashboard/roles/RolesPanel';

const mocks = vi.hoisted(() => ({
  requests: [] as Array<{ method: string; path: string; body?: unknown }>,
  upgradeResponse: null as any,
  createdVerificationId: 'verif-upgrade-1',
  verificationDetail: null as any,
  navigate: vi.fn(),
  onRefreshProvider: vi.fn(),
  onNavigateView: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock('../src/services/httpClient', () => {
  async function request(method: string, path: string, body?: unknown) {
    mocks.requests.push({ method, path, ...(body === undefined ? {} : { body }) });

    if (method === 'GET' && path === '/provider-verifications/me/capability-upgrade') {
      return mocks.upgradeResponse;
    }
    if (method === 'POST' && path === '/provider-verifications') {
      const caps = (body as any)?.requestedCapabilities ?? [];
      mocks.verificationDetail = {
        verificationId: mocks.createdVerificationId,
        status: 'DRAFT',
        verificationType: 'ADD_CAPABILITY',
        requestedCapabilities: caps,
        businessProfile: {
          businessName: 'Áo Dài Cố Đô',
          ownerName: 'Nguyễn Văn A',
          phone: '0901234567',
          email: 'shop@tago.vn',
          address: '12 Lê Lợi, TP. Huế',
          province: 'Thừa Thiên Huế',
        },
        aodaiInfo: {},
        photographyInfo: {},
        consent: { accepted: false },
        requiredDocuments: caps.includes('PHOTOGRAPHY')
          ? ['STUDIO_PORTFOLIO_PROOF']
          : ['SHOP_PHOTO_PROOF'],
        missingDocuments: caps.includes('PHOTOGRAPHY')
          ? ['STUDIO_PORTFOLIO_PROOF']
          : ['SHOP_PHOTO_PROOF'],
        documents: [
          {
            documentType: caps.includes('PHOTOGRAPHY')
              ? 'STUDIO_PORTFOLIO_PROOF'
              : 'SHOP_PHOTO_PROOF',
            required: true,
            currentVersion: null,
            current: null,
          },
        ],
        ocrWarnings: [],
      };
      return {
        verificationId: mocks.createdVerificationId,
        status: 'DRAFT',
        verificationType: 'ADD_CAPABILITY',
        requestedCapabilities: caps,
        requiredDocuments: mocks.verificationDetail.requiredDocuments,
      };
    }
    if (method === 'PATCH' && path === `/provider-verifications/${mocks.createdVerificationId}`) {
      mocks.verificationDetail = {
        ...mocks.verificationDetail,
        ...(body as any),
      };
      return mocks.verificationDetail;
    }
    if (method === 'POST' && path === `/provider-verifications/${mocks.createdVerificationId}/consent`) {
      mocks.verificationDetail = {
        ...mocks.verificationDetail,
        consent: { accepted: true, version: 'provider-capability-upgrade-consent-v1' },
      };
      return { accepted: true, acceptedAt: new Date().toISOString() };
    }
    if (method === 'POST' && path === `/provider-verifications/${mocks.createdVerificationId}/documents`) {
      const docType = (body as FormData).get('documentType') as string;
      mocks.verificationDetail = {
        ...mocks.verificationDetail,
        missingDocuments: [],
        documents: [
          {
            documentType: docType,
            required: true,
            currentVersion: 1,
            current: {
              versionNo: 1,
              isCurrent: true,
              uploadStatus: 'UPLOADED',
              originalFileName: 'portfolio.pdf',
              mimeType: 'application/pdf',
              ocrStatus: 'NOT_STARTED',
            },
          },
        ],
      };
      return {
        documentType: docType,
        versionNo: 1,
        uploadStatus: 'UPLOADED',
        ocrStatus: 'NOT_STARTED',
      };
    }
    if (method === 'GET' && path === `/provider-verifications/${mocks.createdVerificationId}`) {
      return mocks.verificationDetail;
    }
    if (method === 'POST' && path === `/provider-verifications/${mocks.createdVerificationId}/submit`) {
      mocks.verificationDetail = {
        ...mocks.verificationDetail,
        status: 'SUBMITTED',
        submittedAt: new Date().toISOString(),
      };
      mocks.upgradeResponse = {
        ...mocks.upgradeResponse,
        currentUpgrade: mocks.verificationDetail,
      };
      return { status: 'SUBMITTED', submittedAt: mocks.verificationDetail.submittedAt };
    }
    return null;
  }

  return {
    httpClient: {
      get: (path: string) => request('GET', path),
      post: (path: string, body?: unknown) => request('POST', path, body),
      patch: (path: string, body?: unknown) => request('PATCH', path, body),
    },
  };
});

const baseProvider = {
  _id: 'provider-1',
  businessName: 'Áo Dài Cố Đô',
  status: 'ACTIVE',
  capabilities: ['AODAI_RENTAL'],
  contact: { phone: '0901234567', email: 'shop@tago.vn' },
  address: { addressLine: '12 Lê Lợi, TP. Huế', city: 'Thừa Thiên Huế' },
  policies: {},
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requests = [];
  mocks.verificationDetail = null;
  mocks.upgradeResponse = {
    providerStatus: 'ACTIVE',
    activeCapabilities: ['AODAI_RENTAL'],
    currentUpgrade: null,
    latestRejectedUpgrade: null,
  };
});

afterEach(() => {
  cleanup();
});

describe('In-dashboard RolesPanel capability upgrade flow', () => {
  it('opens in-dashboard modal, sends delta-only capability (PHOTOGRAPHY), skips CCCD, and submits upgrade', async () => {
    const view = render(
      <RolesPanel
        isLoadingProvider={false}
        hasAodaiCapability={true}
        hasPhotographyCapability={false}
        navigate={mocks.navigate}
        provider={baseProvider}
        userFullName="Nguyễn Văn A"
        onRefreshProvider={mocks.onRefreshProvider}
        onNavigateView={mocks.onNavigateView}
        toast={mocks.toast}
      />,
    );

    await waitFor(() => {
      expect(view.getByRole('button', { name: /Đăng ký mở rộng vai trò này/i })).toBeTruthy();
    });

    // Click upgrade button — should NOT redirect to /provider/register
    fireEvent.click(view.getByRole('button', { name: /Đăng ký mở rộng vai trò này/i }));
    expect(mocks.navigate).not.toHaveBeenCalled();

    // Modal opens with KYC inherited badge
    expect(view.getByRole('dialog')).toBeTruthy();
    expect(view.getByText(/Không cần nộp lại CCCD/i)).toBeTruthy();

    // Fill working area & accept consent checkbox
    const areaInput = view.getByLabelText(/Khu vực hoạt động chính/i) as HTMLInputElement;
    fireEvent.change(areaInput, { target: { value: 'TP. Huế, Đại Nội' } });
    const consentCheckbox = view.getByRole('checkbox');
    fireEvent.click(consentCheckbox);

    // Save step 1
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: /Lưu & Tải minh chứng/i }));
    });

    // Must ONLY request PHOTOGRAPHY (never duplicate AODAI_RENTAL)
    const createCall = mocks.requests.find(
      (r) => r.method === 'POST' && r.path === '/provider-verifications',
    );
    expect(createCall?.body).toEqual({ requestedCapabilities: ['PHOTOGRAPHY'] });

    // Step 2 shows STUDIO_PORTFOLIO_PROOF and explicitly no CCCD fields
    await waitFor(() => {
      expect(view.getByText(/Miễn nộp lại CCCD/i)).toBeTruthy();
    });
    expect(view.queryByText(/CCCD mặt trước/i)).toBeNull();

    // Submit is disabled before uploading required proof
    const submitBtn = view.getByRole('button', { name: /Gửi yêu cầu phê duyệt/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    // Upload STUDIO_PORTFOLIO_PROOF
    const fileInput = view.container.querySelector('input[type="file"]') as HTMLInputElement;
    const pdfFile = new File(['%PDF-1.4'], 'portfolio.pdf', { type: 'application/pdf' });
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [pdfFile] } });
    });

    await waitFor(() => {
      expect(
        (view.getByRole('button', { name: /Gửi yêu cầu phê duyệt/i }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });

    // Submit upgrade request
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: /Gửi yêu cầu phê duyệt/i }));
    });

    expect(
      mocks.requests.some(
        (r) => r.method === 'POST' && r.path === `/provider-verifications/${mocks.createdVerificationId}/submit`,
      ),
    ).toBe(true);
    expect(mocks.toast.success).toHaveBeenCalled();

    // Card now displays pending status
    await waitFor(() => {
      expect(view.getByText(/Đang chờ duyệt/i)).toBeTruthy();
    });
  });

  it('displays Admin feedback and edit action when an upgrade request NEEDS_CHANGES', async () => {
    mocks.upgradeResponse = {
      providerStatus: 'ACTIVE',
      activeCapabilities: ['AODAI_RENTAL'],
      currentUpgrade: {
        verificationId: 'verif-nc-1',
        status: 'NEEDS_CHANGES',
        verificationType: 'ADD_CAPABILITY',
        requestedCapabilities: ['PHOTOGRAPHY'],
        businessProfile: { businessName: 'Áo Dài Cố Đô' },
        aodaiInfo: {},
        photographyInfo: { workingArea: 'TP. Huế', photographyStyles: ['Cổ phục Huế'] },
        consent: { accepted: true },
        requiredDocuments: ['STUDIO_PORTFOLIO_PROOF'],
        missingDocuments: [],
        documents: [],
        ocrWarnings: [],
        review: { reason: 'Ảnh portfolio còn mờ, vui lòng tải lại file rõ nét hơn.' },
      },
      latestRejectedUpgrade: null,
    };

    const view = render(
      <RolesPanel
        isLoadingProvider={false}
        hasAodaiCapability={true}
        hasPhotographyCapability={false}
        navigate={mocks.navigate}
        provider={baseProvider}
        toast={mocks.toast}
      />,
    );

    await waitFor(() => {
      expect(view.getByText(/Cần bổ sung/i)).toBeTruthy();
      expect(view.getByText(/Ảnh portfolio còn mờ/i)).toBeTruthy();
      expect(view.getByRole('button', { name: /Bổ sung & gửi lại/i })).toBeTruthy();
    });
  });
});
