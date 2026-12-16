import React from 'react';
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderDashboard } from '../src/pages/providerdashboard/ProviderDashboard';

const mocks = vi.hoisted(() => ({
  capabilities: ['AODAI_RENTAL', 'PHOTOGRAPHY'],
  requests: [] as Array<{ method: string; path: string; body?: unknown }>,
  user: { roles: ['PROVIDER'] },
  authenticated: true,
  failProvider: false,
  responses: {} as Record<string, unknown>,
  navigate: vi.fn(),
  logout: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  socket: { on: vi.fn(), off: vi.fn() },
  confirm: vi.fn(async () => ({ isConfirmed: true })),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => mocks.navigate,
  useLocation: () => ({ pathname: '/provider', state: null }),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));
vi.mock('../src/features/auth/hooks/useAuth', () => ({ useAuth: () => ({ user: mocks.user, isAuthenticated: mocks.authenticated, logout: mocks.logout }) }));
vi.mock('../src/components/feedback/Toast', () => ({ useToast: () => mocks.toast }));
vi.mock('../src/context/SocketContext', () => ({ useSocket: () => ({ socket: mocks.socket }) }));
vi.mock('sweetalert2', () => ({ default: { fire: mocks.confirm, DismissReason: { cancel: 'cancel', close: 'close', backdrop: 'backdrop', esc: 'esc' } } }));
vi.mock('../src/components/common/BookingDetailModal', () => ({ BookingDetailModal: ({ isOpen, bookingId }: { isOpen: boolean; bookingId: string }) => isOpen ? <div data-testid="booking-detail">{bookingId}</div> : null }));
vi.mock('../src/features/photography-packages/components/PhotographyPackageManager', () => ({ PhotographyPackageManager: () => <div>Photography package manager</div> }));
vi.mock('../src/features/photographers/components/PhotographyLocationPicker', () => ({ PhotographyLocationPicker: () => <div>Location picker</div> }));
vi.mock('../src/features/photographers/components/PortfolioItemFormModal', () => ({ PortfolioItemFormModal: () => null }));
vi.mock('../src/features/provider-dashboard/size-chart/SizeChartEditor', () => ({ SizeChartEditor: () => <div>Size chart editor</div> }));
vi.mock('../src/features/smart-tagging/components/SmartTagEditor', () => ({ SmartTagEditor: ({ onActiveTagsChange }: { onActiveTagsChange: (tags: string[]) => void }) => <button onClick={() => onActiveTagsChange(['TRUYEN_THONG'])}>Select fixture tag</button> }));
vi.mock('../src/pages/notifications/NotificationsPage', () => ({ NotificationsPage: () => <div>Notifications page</div> }));
vi.mock('../src/components/common/PrivateEvidenceImage', () => ({ PrivateEvidenceImage: () => <div>Private evidence</div> }));

vi.mock('../src/services/httpClient', () => {
  async function request(method: string, path: string, body?: unknown) {
    mocks.requests.push({ method, path, ...(body === undefined ? {} : { body }) });
    if (Object.hasOwn(mocks.responses, path)) return mocks.responses[path];
    if (Object.hasOwn(mocks.responses, path.split('?')[0])) return mocks.responses[path.split('?')[0]];
    if (path === '/products/upload') return { urls: ['/fixture-photo.jpg'] };
    if (path === '/providers/me') {
      if (mocks.failProvider) throw new Error('Không thể tải dữ liệu kiểm thử');
      return {
        _id: 'provider-test', businessName: 'Provider kiểm thử', capabilities: mocks.capabilities,
        contact: { phone: '0900000000' }, address: { addressLine: 'Địa chỉ kiểm thử', city: 'Huế' },
        policies: {}, photographySettings: {}, rentalSettings: {},
      };
    }
    if (path.startsWith('/providers/me/analytics')) return {
      capabilities: mocks.capabilities, totalRevenue: 2500000, totalProducts: 4,
      successRate: 80, cancelRate: 20, averageRating: 4.5,
      revenueGrowth: [{ label: 'T1', value: 1000000 }, { label: 'T2', value: 1500000 }],
    };
    if (path.startsWith('/products/my-listings')) return { items: [], total: 0 };
    if (path.startsWith('/categories')) return { data: [] };
    if (path === '/campaigns/mine') return null;
    if (path === '/inventory/summary') return [];
    if (path.startsWith('/inventory?')) return { items: [], total: 0 };
    if (path === '/reviews/stats') return { reviews: [], averageRating: 0, totalReviews: 0 };
    if (path === '/provider/settlements') return { items: [] };
    if (path === '/providers/me/wallet') return {};
    if (method !== 'GET') return { _id: 'created-test' };
    return [];
  }
  return { httpClient: {
    get: (path: string) => request('GET', path),
    post: (path: string, body: unknown) => request('POST', path, body),
    patch: (path: string, body: unknown) => request('PATCH', path, body),
    put: (path: string, body: unknown) => request('PUT', path, body),
    delete: (path: string, body: unknown) => request('DELETE', path, body),
    request: (path: string, options?: { method?: string }) => request(options?.method ?? 'GET', path),
  } };
});

const versions = [['current', ProviderDashboard]] as const;

const sampleBooking = {
  _id: 'booking-fixture-123456', status: 'DEPOSIT_PAID', bookingType: 'PHOTOGRAPHY',
  customerId: { _id: 'customer-fixture', email: 'customer@example.test', profile: { fullName: 'Khách kiểm thử' } },
  createdAt: '2026-09-20T02:00:00Z', pricingSummary: { totalAmount: 750000, depositTotal: 100000 },
  items: [{ _id: 'item-fixture', itemType: 'PHOTOGRAPHY_PACKAGE', name: 'Gói chụp kiểm thử', quantity: 1, status: 'PENDING' }],
  schedules: [{ _id: 'schedule-fixture', status: 'CONFIRMED', startsAt: '2026-09-21T06:00:00Z', timeSlot: '13:00 - 15:00' }],
};

async function settle() {
  await act(async () => {
    // Dashboard panels are lazy-loaded; wait for their chunks before the next assertion.
    await vi.dynamicImportSettled();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requests = [];
  mocks.capabilities = ['AODAI_RENTAL', 'PHOTOGRAPHY'];
  mocks.authenticated = true;
  mocks.user = { roles: ['PROVIDER'] };
  mocks.failProvider = false;
  mocks.responses = {};
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-21T03:00:00Z'));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Provider dashboard behavior', () => {
  for (const [version, Dashboard] of versions) {
    describe(version, () => {
      it('opens the Admin support room from the sidebar support button', async () => {
        const supportRoom = {
          id: 'support-room-test',
          roomCategory: 'USER_TO_ADMIN',
          otherParticipant: {
            id: 'admin-test',
            fullName: 'System Admin',
            avatarUrl: null,
            participantRole: 'ADMIN',
            roleBadge: 'Quản trị viên',
          },
          lastMessage: null,
          lastMessageAt: null,
          unreadCount: 0,
        };
        mocks.responses['/chat/support-room'] = supportRoom;
        mocks.responses['/chat/rooms'] = [supportRoom];

        const view = render(<Dashboard />);
        await settle();
        fireEvent.click(view.container.querySelector('.p-support-btn')!);
        await settle();

        expect(
          mocks.requests.some(
            (request) =>
              request.method === 'POST' && request.path === '/chat/support-room',
          ),
        ).toBe(true);
        expect(
          view.container.querySelector('.rcw-root[data-chat-mode="provider"]'),
        ).not.toBeNull();
      });

      it('loads every inventory item once and filters the detail tab without refetching', async () => {
        mocks.responses['/inventory'] = { items: [
          { _id: 'inventory-a', sku: 'AO-01', productId: { _id: 'product-a', name: 'Áo mẫu' }, size: 'M', color: 'WHITE', status: 'AVAILABLE', conditionStatus: 'GOOD' },
          { _id: 'inventory-b', sku: 'AO-02', productId: { _id: 'product-a', name: 'Áo mẫu' }, size: 'M', color: 'WHITE', status: 'CLEANING', conditionStatus: 'GOOD' },
        ], total: 2 };
        const view = render(<Dashboard />);
        await settle();
        fireEvent.click(within(view.container.querySelector('aside')!).getByRole('button', { name: 'Bộ sưu tập', exact: true }));
        await settle();
        fireEvent.click(view.getByRole('button', { name: 'Tồn kho', exact: true }));
        await settle();
        fireEvent.click(view.getByRole('tab', { name: 'Sản phẩm chi tiết' }));
        await settle();

        const listRequests = mocks.requests.filter(r => r.path.startsWith('/inventory?'));
        const query = new URLSearchParams(listRequests.at(-1)!.path.split('?')[1]);
        expect(query.get('page')).toBe('1');
        // The API caps a page at 100; with 2 items one page holds everything.
        expect(Number(query.get('limit'))).toBe(100);
        expect(query.get('status')).toBe('');

        const summaryRequests = mocks.requests.filter(r => r.path === '/inventory/summary').length;
        const productRequests = mocks.requests.filter(r => r.path.startsWith('/products/my-listings')).length;
        fireEvent.change(view.getByPlaceholderText('Tìm theo SKU hoặc tên áo dài...'), { target: { value: 'ao mau' } });
        await act(async () => { await new Promise(resolve => setTimeout(resolve, 350)); });
        await settle();
        fireEvent.change(view.getAllByRole('combobox')[0], { target: { value: 'CLEANING' } });
        await settle();

        expect(view.getByRole('button', { name: /^AO-02 — / })).toBeDefined();
        expect(view.queryByRole('button', { name: /^AO-01 — / })).toBeNull();
        expect(mocks.requests.filter(r => r.path.startsWith('/inventory?'))).toHaveLength(listRequests.length);
        expect(mocks.requests.filter(r => r.path === '/inventory/summary')).toHaveLength(summaryRequests);
        expect(mocks.requests.filter(r => r.path.startsWith('/products/my-listings'))).toHaveLength(productRequests);
      });

      it('confirms a photography booking with the original status payload', async () => {
        mocks.responses['/bookings/provider'] = [{ ...structuredClone(sampleBooking), status: 'DEPOSIT_PAID' }];
        const view = render(<Dashboard />);
        await settle();
        fireEvent.click(within(view.container.querySelector('aside')!).getByRole('button', { name: 'Đơn hàng', exact: true }));
        await settle();
        fireEvent.click(view.getByTitle('Thao tác khác'));
        fireEvent.click(view.getByRole('button', { name: 'Chấp nhận lịch chụp', exact: true }));
        await settle();
        expect(mocks.requests.find(r => r.method === 'PATCH' && r.path === '/bookings/booking-fixture-123456/status')?.body)
          .toEqual({ status: 'CONFIRMED' });
      });

      it('keeps an early photography start disabled before the 30-minute window when enforced', async () => {
        vi.stubEnv('VITE_PHOTO_CHECKIN_WINDOW_ENFORCED', 'true');
        try {
          mocks.responses['/bookings/provider'] = [{ ...structuredClone(sampleBooking), status: 'CONFIRMED' }];
          const view = render(<Dashboard />);
          await settle();
          fireEvent.click(within(view.container.querySelector('aside')!).getByRole('button', { name: 'Đơn hàng', exact: true }));
          await settle();
          fireEvent.click(view.getByTitle('Thao tác khác'));
          const start = view.getByRole('button', { name: /Có thể bắt đầu từ/ }) as HTMLButtonElement;
          expect(start.disabled).toBe(true);
          expect(mocks.requests.some(r => r.method === 'PATCH')).toBe(false);
        } finally {
          vi.unstubAllEnvs();
        }
      });

      it('allows early photography start by default when strict check-in window is not enforced', async () => {
        mocks.responses['/bookings/provider'] = [{ ...structuredClone(sampleBooking), status: 'CONFIRMED' }];
        const view = render(<Dashboard />);
        await settle();
        fireEvent.click(within(view.container.querySelector('aside')!).getByRole('button', { name: 'Đơn hàng', exact: true }));
        await settle();
        fireEvent.click(view.getByTitle('Thao tác khác'));
        const start = view.getByRole('button', { name: /Check-in & Bắt đầu buổi chụp/ }) as HTMLButtonElement;
        expect(start.disabled).toBe(false);
      });

      async function openProductWizard() {
        mocks.responses['/products/categories'] = [{ _id: 'category-test', name: 'Áo dài kiểm thử' }];
        const view = render(<Dashboard />);
        await settle();
        fireEvent.click(within(view.container.querySelector('aside')!).getByRole('button', { name: 'Bộ sưu tập', exact: true }));
        await settle();
        const add = within(view.container.querySelector('main')!).getByRole('button', { name: 'Thêm Áo Dài mới', exact: true });
        fireEvent.click(add);
        await settle();
        const modal = view.container.querySelector('.pwm-container')!;
        expect(modal).not.toBeNull();
        const query = within(modal as HTMLElement);
        fireEvent.change(query.getByPlaceholderText('Ví dụ: Áo dài Ngũ Thân'), { target: { value: 'Áo dài kiểm thử' } });
        fireEvent.change(modal.querySelector('select')!, { target: { value: 'category-test' } });
        fireEvent.change(query.getByPlaceholderText('500000'), { target: { value: '350000' } });
        fireEvent.change(query.getByPlaceholderText('200000'), { target: { value: '100000' } });
        fireEvent.change(modal.querySelector('input[type="file"]')!, { target: { files: [new File(['fixture'], 'fixture.jpg', { type: 'image/jpeg' })] } });
        await settle();
        return { view, query };
      }

      // Step 2: the first "Tiếp tục" saves the variants as a hidden draft and stays for the size chart;
      // once the chart is confirmed, the next "Tiếp tục" updates the draft and opens the tag step.
      async function goToTagStep(query: ReturnType<typeof within>) {
        mocks.responses['/products/my-listings/created-test/size-chart'] = {
          sizes: ['S'], sizeChart: { status: 'CONFIRMED', rows: [{ size: 'S' }] },
        };
        fireEvent.click(query.getByRole('button', { name: 'Tiếp tục', exact: true }));
        await settle();
        fireEvent.click(query.getByRole('button', { name: 'S', exact: true }));
        fireEvent.click(query.getByRole('button', { name: 'Đỏ', exact: true }));
        fireEvent.click(query.getByRole('button', { name: 'Tiếp tục', exact: true }));
        await settle();
        fireEvent.click(query.getByRole('button', { name: 'Tiếp tục', exact: true }));
        await settle();
      }
      const draftPatches = () => mocks.requests.filter(r => r.method === 'PATCH' && r.path === '/products/created-test');

      it('creates one hidden draft, updates it on back/next, and removes it on cancel', async () => {
        const { query } = await openProductWizard();
        await goToTagStep(query);
        const created = mocks.requests.filter(r => r.method === 'POST' && r.path === '/products');
        expect(created).toHaveLength(1);
        expect(created[0].body).toMatchObject({ name: 'Áo dài kiểm thử', status: 'DRAFT', basePrice: 350000, depositAmount: 100000 });
        expect(draftPatches()).toHaveLength(1);
        fireEvent.click(query.getByRole('button', { name: 'Quay lại', exact: true }));
        await settle();
        fireEvent.click(query.getByRole('button', { name: 'Tiếp tục', exact: true }));
        await settle();
        expect(mocks.requests.filter(r => r.method === 'POST' && r.path === '/products')).toHaveLength(1);
        expect(draftPatches()).toHaveLength(2);
        // The close dialog: confirm = "Lưu nháp và đóng", cancel = "Hủy và xóa nháp", × = keep creating.
        mocks.confirm.mockResolvedValueOnce({ isConfirmed: false, dismiss: 'cancel' } as any);
        fireEvent.click(query.getByRole('button', { name: 'Hủy', exact: true }));
        await settle();
        expect(mocks.confirm).toHaveBeenCalled();
        expect(mocks.requests.some(r => r.method === 'DELETE' && r.path === '/products/created-test')).toBe(true);
      });

      it('keeps the wizard open when the close dialog is dismissed with ×', async () => {
        const { query } = await openProductWizard();
        await goToTagStep(query);
        mocks.confirm.mockResolvedValueOnce({ isConfirmed: false, dismiss: 'close' } as any);
        fireEvent.click(query.getByRole('button', { name: 'Hủy', exact: true }));
        await settle();
        expect(mocks.requests.some(r => r.method === 'DELETE' && r.path === '/products/created-test')).toBe(false);
        expect(query.getByRole('button', { name: 'Hủy', exact: true })).toBeTruthy();
      });

      it('keeps the draft hidden when the provider saves it and closes', async () => {
        const { query } = await openProductWizard();
        await goToTagStep(query);
        mocks.confirm.mockResolvedValueOnce({ isConfirmed: true } as any);
        fireEvent.click(query.getByRole('button', { name: 'Hủy', exact: true }));
        await settle();
        expect(mocks.requests.some(r => r.method === 'DELETE' && r.path === '/products/created-test')).toBe(false);
        expect(draftPatches().at(-1)?.body).toMatchObject({ name: 'Áo dài kiểm thử', status: 'DRAFT' });
      });

      it('requires a tag before publishing the draft and preserves the publish payload', async () => {
        const { query } = await openProductWizard();
        await goToTagStep(query);
        expect((query.getByRole('button', { name: 'Đăng áo dài', exact: true }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(query.getByRole('button', { name: 'Select fixture tag' }));
        fireEvent.click(query.getByRole('button', { name: 'Đăng áo dài', exact: true }));
        await settle();
        expect(draftPatches().at(-1)?.body)
          .toMatchObject({ name: 'Áo dài kiểm thử', status: 'ACTIVE', style: 'traditional', images: ['/fixture-photo.jpg'] });
      });

      it('preserves unsaved promotion state when switching tabs', async () => {
        const view = render(<Dashboard />);
        await settle();
        const sidebar = within(view.container.querySelector('aside')!);
        fireEvent.click(sidebar.getByRole('button', { name: 'Khuyến mãi & Combo', exact: true }));
        await settle();
        fireEvent.click(view.getByRole('button', { name: /Voucher & Mã giảm giá/ }));
        fireEvent.click(view.getByRole('button', { name: 'Tạo voucher mới', exact: true }));
        const input = view.getByPlaceholderText('VD: TAGOTET26') as HTMLInputElement;
        fireEvent.change(input, { target: { value: 'KEEP-DRAFT' } });
        fireEvent.click(sidebar.getByRole('button', { name: 'Quản lý vai trò', exact: true }));
        await settle();
        fireEvent.click(sidebar.getByRole('button', { name: 'Khuyến mãi & Combo', exact: true }));
        await settle();
        fireEvent.click(view.getByRole('button', { name: /Voucher & Mã giảm giá/ }));
        expect((view.getByPlaceholderText('VD: TAGOTET26') as HTMLInputElement).value).toBe('KEEP-DRAFT');
      });

      it('keeps the socket subscription stable across tabs and removes it on unmount', async () => {
        // The overview panel owns its own listener, so count listeners that are still attached.
        const activeHandlers = () => {
          const attached = mocks.socket.on.mock.calls.filter(([event]) => event === 'booking_updated').map(([, fn]) => fn);
          for (const [event, fn] of mocks.socket.off.mock.calls) {
            const index = event === 'booking_updated' ? attached.indexOf(fn) : -1;
            if (index >= 0) attached.splice(index, 1);
          }
          return attached;
        };
        const view = render(<Dashboard />);
        await settle();
        expect(activeHandlers().length).toBeGreaterThan(0);
        fireEvent.click(within(view.container.querySelector('aside')!).getByRole('button', { name: 'Đơn hàng', exact: true }));
        await settle();
        const [handler, ...extra] = activeHandlers();
        expect(extra).toHaveLength(0);
        mocks.requests = [];
        await act(async () => { handler({ bookingId: 'booking-test', status: 'CONFIRMED' }); });
        expect(mocks.requests.filter(item => item.path === '/bookings/provider')).toHaveLength(1);
        view.unmount();
        expect(mocks.socket.off).toHaveBeenCalledWith('booking_updated', handler);
        expect(activeHandlers()).toHaveLength(0);
      });

      it('polls notifications every 30 seconds and clears the timer on unmount', async () => {
        const intervals = vi.spyOn(globalThis, 'setInterval');
        const clear = vi.spyOn(globalThis, 'clearInterval');
        const view = render(<Dashboard />);
        await settle();
        const index = intervals.mock.calls.findIndex(([, delay]) => delay === 30000);
        expect(index).toBeGreaterThanOrEqual(0);
        const callback = intervals.mock.calls[index][0] as () => void;
        mocks.requests = [];
        await act(async () => { callback(); });
        expect(mocks.requests).toEqual([{ method: 'GET', path: '/notifications' }]);
        const timer = intervals.mock.results[index].value;
        view.unmount();
        expect(clear).toHaveBeenCalledWith(timer);
      });

      it('redirects unauthenticated users', async () => {
        mocks.authenticated = false;
        render(<Dashboard />);
        await settle();
        expect(mocks.navigate).toHaveBeenCalledWith('/auth/login', { replace: true });
      });

      it('rejects users without the provider role', async () => {
        mocks.user = { roles: ['CUSTOMER'] };
        render(<Dashboard />);
        await settle();
        expect(mocks.navigate).toHaveBeenCalledWith('/', { replace: true });
        expect(mocks.toast.error).toHaveBeenCalled();
      });

      it('reports a provider loading failure', async () => {
        mocks.failProvider = true;
        render(<Dashboard />);
        await settle();
        expect(mocks.toast.error).toHaveBeenCalledWith('Không thể tải dữ liệu kiểm thử');
      });
    });
  }
});
