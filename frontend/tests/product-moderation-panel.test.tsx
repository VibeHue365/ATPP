import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { ProductModerationPanel } from '../src/pages/admin/components/ProductModerationPanel';
import { httpClient } from '../src/services/httpClient';

const mockToast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
  remove: vi.fn(),
  show: vi.fn(),
}));

vi.mock('../src/components/feedback/Toast', () => ({
  useToast: () => mockToast,
}));

vi.mock('../src/services/httpClient', () => ({
  httpClient: {
    get: vi.fn(),
    patch: vi.fn(),
  },
}));

const FIRST_REJECT_PRESET = 'Hình ảnh mờ hoặc không đúng quy chuẩn nhận diện di sản';

function createPendingPhotographyItem(overrides: Record<string, any> = {}) {
  return {
    _id: 'pkg-001',
    id: 'pkg-001',
    itemType: 'PHOTOGRAPHY',
    name: 'chụp ảnh huế siêu đẹp',
    code: 'SP0EE31AC',
    partnerCode: '#DTE2BEB',
    description: 'giá cả rẻ tiện nghi, thân thiện với mọi người',
    images: ['https://example.com/photo.jpg'],
    basePrice: 15000,
    depositAmount: 4500,
    status: 'DRAFT',
    moderationStatus: 'PENDING_REVIEW',
    moderationReason: null,
    moderatedAt: null,
    createdAt: '2026-12-05T05:00:00.000Z',
    updatedAt: '2026-12-05T05:00:00.000Z',
    durationHours: 4,
    editedPhotosCount: 4,
    deliveryDays: 1,
    location: 'Đại Nội Huế',
    providerId: {
      _id: 'prov-1',
      businessName: 'HueStudio',
    },
    ...overrides,
  };
}

describe('ProductModerationPanel — Admin product approval & modals', () => {
  let currentItem: ReturnType<typeof createPendingPhotographyItem>;

  beforeEach(() => {
    currentItem = createPendingPhotographyItem();
    mockToast.success.mockClear();
    mockToast.error.mockClear();
    mockToast.info.mockClear();
    mockToast.warning.mockClear();

    vi.mocked(httpClient.get).mockImplementation(async (url: string) => {
      if (url === '/categories') {
        return [];
      }
      if (url.startsWith('/admin/stats/providers')) {
        return { items: [] };
      }
      if (url.startsWith('/admin/products/moderation')) {
        return {
          items: [currentItem],
          total: 1,
          page: 1,
          limit: 8,
          totalPages: 1,
          metrics: {
            total: 1,
            totalPending: currentItem.moderationStatus === 'PENDING_REVIEW' ? 1 : 0,
            totalApproved: currentItem.moderationStatus === 'APPROVED' ? 1 : 0,
            totalRejected: currentItem.moderationStatus === 'REJECTED' ? 1 : 0,
            totalChangesRequested: currentItem.moderationStatus === 'CHANGES_REQUESTED' ? 1 : 0,
            pendingAodai: 0,
            pendingPhotography: currentItem.moderationStatus === 'PENDING_REVIEW' ? 1 : 0,
            trends: {
              pending: '1 chờ duyệt',
              approved: '0 đã duyệt',
              rejected: '0 đã từ chối',
              changesRequested: '0 cần bổ sung',
              total: '1 sản phẩm',
            },
          },
        };
      }
      return {};
    });

    vi.mocked(httpClient.patch).mockImplementation(async (_url: string, body: any) => {
      currentItem = {
        ...currentItem,
        moderationStatus: body.action,
        moderationReason: body.reason ?? null,
        status: body.action === 'APPROVED' ? 'ACTIVE' : 'DRAFT',
      };
      return currentItem;
    });
  });

  afterEach(() => {
    cleanup();
  });

  async function openDrawerForItem() {
    render(<ProductModerationPanel />);
    const itemName = await screen.findByText('chụp ảnh huế siêu đẹp');
    fireEvent.click(itemName);
    await screen.findByRole('button', { name: 'Phê duyệt sản phẩm' });
  }

  it('1. Displays Reject, Request Revision, and Approve buttons in the detail drawer for PENDING_REVIEW items', async () => {
    await openDrawerForItem();

    expect(screen.getByRole('button', { name: 'Từ chối' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Yêu cầu bổ sung' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Phê duyệt sản phẩm' })).toBeTruthy();
  });

  it('2. Opens Reject modal with the first preset checked, submits REJECTED action, closes modal, and locks actions', async () => {
    await openDrawerForItem();

    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));

    expect(screen.getByText('Từ chối duyệt hồ sơ')).toBeTruthy();
    const firstRadio = screen.getByDisplayValue(FIRST_REJECT_PRESET) as HTMLInputElement;
    expect(firstRadio.checked).toBe(true);

    const noteTextarea = screen.getByPlaceholderText(
      'Nhập hướng dẫn cụ thể để đối tác nắm rõ và khắc phục nếu đăng lại...',
    );
    fireEvent.change(noteTextarea, {
      target: { value: 'Ảnh sản phẩm bị mờ và không thấy rõ chi tiết' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));

    await waitFor(() => {
      expect(httpClient.patch).toHaveBeenCalledWith('/admin/products/pkg-001/moderation', {
        action: 'REJECTED',
        reason: `${FIRST_REJECT_PRESET}: Ảnh sản phẩm bị mờ và không thấy rõ chi tiết`,
      });
    });

    await waitFor(() => {
      expect(screen.queryByText('Từ chối duyệt hồ sơ')).toBeNull();
    });

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Từ chối' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Yêu cầu bổ sung' })).toBeNull();
      const lockedApproveBtn = screen.getByRole('button', { name: 'Đã từ chối' }) as HTMLButtonElement;
      expect(lockedApproveBtn.disabled).toBe(true);
    });
  });

  it('3. Opens Revision modal, submits CHANGES_REQUESTED action, and resets checklist/notes on next open', async () => {
    await openDrawerForItem();

    // First open: tick a checkbox and enter notes, then cancel to verify reset on re-open
    fireEvent.click(screen.getByRole('button', { name: 'Yêu cầu bổ sung' }));
    expect(screen.getByText('Yêu cầu đối tác bổ sung')).toBeTruthy();

    const sizeChartCheckbox = screen.getByLabelText(
      /Bổ sung bảng kích thước chuẩn/i,
    ) as HTMLInputElement;
    fireEvent.click(sizeChartCheckbox);
    expect(sizeChartCheckbox.checked).toBe(true);

    const notesTextarea = screen.getByPlaceholderText(
      'Nhập lời nhắn cụ thể để đối tác hoàn thiện hồ sơ...',
    ) as HTMLTextAreaElement;
    fireEvent.change(notesTextarea, { target: { value: 'Nháp chưa gửi' } });
    expect(notesTextarea.value).toBe('Nháp chưa gửi');

    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }));
    expect(screen.queryByText('Yêu cầu đối tác bổ sung')).toBeNull();

    // Re-open: previous selections and note must be reset
    fireEvent.click(screen.getByRole('button', { name: 'Yêu cầu bổ sung' }));
    const resetSizeChartCheckbox = screen.getByLabelText(
      /Bổ sung bảng kích thước chuẩn/i,
    ) as HTMLInputElement;
    const resetNotesTextarea = screen.getByPlaceholderText(
      'Nhập lời nhắn cụ thể để đối tác hoàn thiện hồ sơ...',
    ) as HTMLTextAreaElement;
    expect(resetSizeChartCheckbox.checked).toBe(false);
    expect(resetNotesTextarea.value).toBe('');

    const packageCheckbox = screen.getByLabelText(
      /Làm rõ thời lượng buổi chụp/i,
    ) as HTMLInputElement;
    fireEvent.click(packageCheckbox);
    fireEvent.change(resetNotesTextarea, {
      target: { value: 'Cập nhật lại số lượng ảnh gốc và thời gian trả ảnh' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Gửi yêu cầu bổ sung' }));

    await waitFor(() => {
      expect(httpClient.patch).toHaveBeenCalledWith('/admin/products/pkg-001/moderation', {
        action: 'CHANGES_REQUESTED',
        reason:
          'Làm rõ thời lượng buổi chụp, số ảnh chỉnh sửa và thời gian bàn giao. Ghi chú: Cập nhật lại số lượng ảnh gốc và thời gian trả ảnh',
      });
    });

    await waitFor(() => {
      expect(screen.queryByText('Yêu cầu đối tác bổ sung')).toBeNull();
    });

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Từ chối' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Yêu cầu bổ sung' })).toBeNull();
      const lockedBtn = screen.getByRole('button', { name: 'Đã yêu cầu bổ sung' }) as HTMLButtonElement;
      expect(lockedBtn.disabled).toBe(true);
    });
  });

  it('4. Escape closes the open modal first while keeping the drawer open, then closes the drawer on second Escape', async () => {
    await openDrawerForItem();

    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    expect(screen.getByText('Từ chối duyệt hồ sơ')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByText('Từ chối duyệt hồ sơ')).toBeNull();
    });
    expect(screen.getByRole('button', { name: 'Phê duyệt sản phẩm' })).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Phê duyệt sản phẩm' })).toBeNull();
    });
  });

  it('5. CSS regression: productModerationFigma.css scopes all 12 modal classes above drawer z-index', () => {
    const cssPath = path.resolve(
      __dirname,
      '../src/pages/admin/components/productModerationFigma.css',
    );
    const cssContent = fs.readFileSync(cssPath, 'utf8');

    const backdropMatch = cssContent.match(
      /\.lume-product-mod-container\s+\.lume-modal-backdrop\s*\{([^}]*)\}/,
    );
    expect(backdropMatch).not.toBeNull();
    const backdropBlock = backdropMatch![1];
    expect(backdropBlock).toMatch(/position:\s*fixed\s*;/);

    const modalZMatch = backdropBlock.match(/z-index:\s*(\d+)\s*;/);
    const drawerMatch = cssContent.match(/\.lume-product-detail-drawer\s*\{([^}]*)\}/);
    const drawerZMatch = drawerMatch?.[1].match(/z-index:\s*(\d+)\s*;/);
    expect(modalZMatch).not.toBeNull();
    expect(drawerZMatch).not.toBeNull();
    expect(Number(modalZMatch![1])).toBeGreaterThan(Number(drawerZMatch![1]));

    const requiredModalClasses = [
      'lume-modal-backdrop',
      'lume-modal-box',
      'lume-modal-header',
      'lume-modal-header-left',
      'lume-modal-header-icon',
      'lume-modal-title',
      'lume-modal-subtitle',
      'lume-modal-close-btn',
      'lume-modal-body',
      'lume-modal-footer',
      'lume-btn-ghost',
      'lume-btn-primary',
    ];

    for (const cls of requiredModalClasses) {
      expect(cssContent).toMatch(
        new RegExp(`\\.lume-product-mod-container\\s+\\.${cls}\\b`),
      );
    }
  });
});
