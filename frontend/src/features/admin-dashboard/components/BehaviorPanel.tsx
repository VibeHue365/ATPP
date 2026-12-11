import {
  useMemo,
  useState,
  type ComponentType } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Eye,
  LayoutDashboard,
  Search,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import { AdminReloadButton } from '../../../pages/admin/components/AdminReloadButton';
import { useAdminStats } from '../hooks/useAdminStats';
import type { AdminPopularProduct } from '../types';
import './adminDashboardPanels.css';

type BehaviorTab = 'overview' | 'searches' | 'popular-products' | 'opportunities';

const pages = [
  { key: 'homepage', label: 'Trang chủ (Khám phá)', color: '#4A0E17' },
  { key: 'rentals', label: 'Danh sách cho thuê áo dài', color: '#706E3B' },
  { key: 'productDetails', label: 'Chi tiết sản phẩm / Áo dài', color: '#855A14' },
  { key: 'photographers', label: 'Danh sách nhiếp ảnh gia', color: '#2563EB' },
] as const;

const tabs: Array<{
  id: BehaviorTab;
  label: string;
  description: string;
  icon: ComponentType<{ size?: number }>;
}> = [
  {
    id: 'overview',
    label: 'Tổng quan',
    description: 'Nhìn nhanh các tín hiệu hành vi chính và việc admin nên ưu tiên.',
    icon: LayoutDashboard,
  },
  {
    id: 'searches',
    label: 'Nhu cầu tìm kiếm',
    description: 'Hiểu khách hàng đang chủ động tìm kiểu áo, dịch vụ hoặc chủ đề nào.',
    icon: Search,
  },
  {
    id: 'popular-products',
    label: 'Sản phẩm hiệu quả',
    description: 'Xác định sản phẩm vừa được quan tâm vừa tạo ra lượt đặt thuê.',
    icon: TrendingUp,
  },
  {
    id: 'opportunities',
    label: 'Cơ hội tối ưu',
    description: 'Tìm sản phẩm có lượt xem nhưng chưa chuyển đổi để xem lại giá, ảnh và nội dung.',
    icon: AlertTriangle,
  },
];

function MetricCard({
  label,
  value,
  helper,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  helper: string;
  icon: ComponentType<{ size?: number }>;
  tone: string;
}) {
  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-2 text-sm font-medium text-slate-600">
        <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${tone}`}>
          <Icon size={16} />
        </span>
        {label}
      </div>
      <strong className="mt-3 block text-2xl font-bold tracking-tight text-slate-900">
        {value.toLocaleString('vi-VN')}
      </strong>
      <p className="mt-1 text-xs leading-5 text-[#635B55]">{helper}</p>
    </article>
  );
}

function SectionHeading({ title, description }: { title: string; description: string }) {
  return (
    <header className="border-b border-slate-200 px-5 py-4">
      <h3 className="m-0 text-sm font-bold text-slate-900">{title}</h3>
      <p className="mt-1 text-xs leading-5 text-[#635B55]">{description}</p>
    </header>
  );
}

function ProductTable({
  products,
  opportunity = false,
}: {
  products: AdminPopularProduct[];
  opportunity?: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/70 text-left text-[11px] uppercase tracking-wide text-[#635B55]">
            <th className="px-5 py-3 font-semibold">Sản phẩm / Áo dài</th>
            <th className="px-5 py-3 font-semibold">Giá thuê</th>
            <th className="px-5 py-3 font-semibold">Lượt xem</th>
            <th className="px-5 py-3 font-semibold">Lượt đặt thuê</th>
            <th className="px-5 py-3 font-semibold">{opportunity ? 'Khuyến nghị' : 'Đánh giá'}</th>
          </tr>
        </thead>
        <tbody>
          {products.map((product) => (
            <tr key={product._id ?? product.name} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
              <td className="px-5 py-4 font-semibold text-slate-900">{product.name}</td>
              <td className="px-5 py-4 text-slate-700">{product.basePrice.toLocaleString('vi-VN')}đ</td>
              <td className="px-5 py-4 text-slate-700">{(product.viewCount ?? 0).toLocaleString('vi-VN')}</td>
              <td className="px-5 py-4 text-slate-700">{opportunity ? 0 : (product.rentCount ?? 0).toLocaleString('vi-VN')} lượt</td>
              <td className="px-5 py-4">
                <span className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${
                  opportunity ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
                }`}>
                  {opportunity ? 'Xem lại giá / ảnh / nội dung' : 'Đang tạo lượt đặt'}
                </span>
              </td>
            </tr>
          ))}
          {!products.length && (
            <tr>
              <td colSpan={5} className="px-5 py-10 text-center text-sm text-[#635B55]">
                {opportunity ? 'Chưa có sản phẩm cần tối ưu.' : 'Chưa có dữ liệu sản phẩm.'}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

export function BehaviorPanel() {
  const { data, error, isLoading, refresh } = useAdminStats();
  const [activeTab, setActiveTab] = useState<BehaviorTab>('overview');
  const searches = data?.userBehavior?.topSearches ?? [];
  const views = data?.userBehavior?.pageViews ?? {};
  const products = data?.userBehavior?.popularProducts ?? [];
  const zeroBookingProducts = data?.userBehavior?.highViewZeroBookingProducts ?? [];

  const summary = useMemo(() => ({
    totalSearches: searches.reduce((sum, item) => sum + item.count, 0),
    totalPageViews: pages.reduce((sum, page) => sum + (views[page.key] ?? 0), 0),
    productViews: products.reduce((sum, product) => sum + (product.viewCount ?? 0), 0),
    rentals: products.reduce((sum, product) => sum + (product.rentCount ?? 0), 0),
  }), [products, searches, views]);

  const maxViews = Math.max(1, ...pages.map((page) => views[page.key] ?? 0));
  const activeTabMeta = tabs.find((tab) => tab.id === activeTab) ?? tabs[0];
  const topSearch = searches[0];
  const topProduct = products[0];

  return (
    <section className="grid gap-5" aria-labelledby="behavior-page-title">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="max-w-3xl">
          <div className="flex items-center gap-2 text-rose-900">
            <Activity size={20} />
            <h2 id="behavior-page-title" className="m-0 text-lg font-bold">Phân tích hành vi dùng để làm gì?</h2>
          </div>
          <p className="mt-2 max-w-[54ch] text-sm leading-6 text-slate-600 [text-wrap:pretty]">
            Trang này giúp admin hiểu khách đang quan tâm điều gì, họ đi qua khu vực nào và sản phẩm nào chưa chuyển đổi thành lượt đặt. Từ đó có thể ưu tiên nội dung, giá thuê, hình ảnh và danh mục cần tối ưu.
          </p>
          <p className="mt-2 text-xs leading-5 text-[#635B55] [text-wrap:balance]">
            Đây là dữ liệu xu hướng tổng hợp, không phải màn hình theo dõi hành vi riêng của từng người dùng và không thay thế báo cáo doanh thu.
          </p>
        </div>
        <AdminReloadButton onClick={() => void refresh()} isLoading={isLoading} />
      </div>

      {error && <p className="m-0 rounded-lg bg-rose-50 px-4 py-3 text-sm text-rose-700" role="alert">{error}</p>}
      {isLoading && !data ? <p className="m-0 text-sm font-medium text-[#635B55]">Đang tải số liệu hành vi…</p> : (
        <>
          <div className="overflow-x-auto border-b border-slate-200" role="tablist" aria-label="Nhóm phân tích hành vi">
            <div className="flex min-w-max gap-1">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const selected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition-colors ${
                      selected
                        ? 'border-rose-800 text-rose-900'
                        : 'border-transparent text-[#635B55] hover:border-slate-300 hover:text-slate-800'
                    }`}
                  >
                    <Icon size={16} />
                    {tab.label}
                    {tab.id === 'opportunities' && zeroBookingProducts.length > 0 && (
                      <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">
                        {zeroBookingProducts.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-lg bg-slate-100 px-4 py-3 text-sm text-slate-700">
            <strong>{activeTabMeta.label}:</strong> {activeTabMeta.description}
          </div>

          {activeTab === 'overview' && (
            <div className="grid gap-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard label="Lượt tìm kiếm" value={summary.totalSearches} helper="Tổng nhu cầu được ghi nhận từ ô tìm kiếm" icon={Search} tone="bg-rose-50 text-rose-700" />
                <MetricCard label="Lượt xem khu vực" value={summary.totalPageViews} helper="Tổng lượt vào các khu vực chính" icon={Eye} tone="bg-blue-50 text-blue-700" />
                <MetricCard label="Lượt xem sản phẩm" value={summary.productViews} helper="Mức độ quan tâm tới các sản phẩm nổi bật" icon={BarChart3} tone="bg-amber-50 text-amber-700" />
                <MetricCard label="Lượt đặt từ nhóm nổi bật" value={summary.rentals} helper="Lượt đặt ghi nhận trên danh sách sản phẩm nổi bật" icon={ShoppingBag} tone="bg-emerald-50 text-emerald-700" />
              </div>

              <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
                <article className="rounded-xl border border-slate-200 bg-white shadow-sm">
                  <SectionHeading title="Người dùng đang đi đâu?" description="So sánh mức độ quan tâm giữa các khu vực chính để ưu tiên trải nghiệm và nội dung." />
                  <div className="grid gap-4 p-5">
                    {pages.map((page) => {
                      const value = views[page.key] ?? 0;
                      return (
                        <div key={page.key} className="grid gap-1.5">
                          <div className="flex items-center justify-between gap-4 text-sm">
                            <span className="font-medium text-slate-700">{page.label}</span>
                            <strong style={{ color: page.color }}>{value.toLocaleString('vi-VN')}</strong>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full rounded-full transition-all" style={{ width: `${(value / maxViews) * 100}%`, backgroundColor: page.color }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </article>

                <article className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div className="flex items-center gap-2 text-rose-900">
                    <TrendingUp size={17} />
                    <h3 className="m-0 text-sm font-bold">Gợi ý hành động</h3>
                  </div>
                  <ul className="mt-4 grid gap-3 pl-5 text-sm leading-6 text-slate-600">
                    <li>{topSearch ? <>Nhu cầu tìm kiếm nổi bật: <strong className="text-slate-900">“{topSearch.keyword}”</strong>.</> : 'Chưa đủ dữ liệu để xác định nhu cầu tìm kiếm nổi bật.'}</li>
                    <li>{topProduct ? <>Sản phẩm đang dẫn đầu: <strong className="text-slate-900">{topProduct.name}</strong>.</> : 'Chưa đủ dữ liệu để xác định sản phẩm dẫn đầu.'}</li>
                    <li>{zeroBookingProducts.length > 0 ? <><strong className="text-amber-700">{zeroBookingProducts.length} sản phẩm</strong> cần kiểm tra khả năng chuyển đổi.</> : 'Chưa phát hiện sản phẩm xem nhiều nhưng không có lượt đặt.'}</li>
                  </ul>
                </article>
              </div>
            </div>
          )}

          {activeTab === 'searches' && (
            <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <SectionHeading title="Từ khóa được tìm nhiều nhất" description="Dùng để điều chỉnh danh mục, nội dung landing page, tag sản phẩm và chiến dịch theo nhu cầu thực tế." />
              <div className="overflow-x-auto p-5">
                <table className="w-full min-w-[520px] border-collapse text-sm">
                  <thead><tr className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wide text-[#635B55]"><th className="pb-3 font-semibold">Hạng</th><th className="pb-3 font-semibold">Từ khóa</th><th className="pb-3 text-right font-semibold">Lượt tìm kiếm</th></tr></thead>
                  <tbody>
                    {searches.map((search, index) => <tr key={`${search.keyword}-${index}`} className="border-b border-slate-100 last:border-0"><td className="py-3 text-[#635B55]">#{index + 1}</td><td className="py-3 font-medium text-slate-900">{search.keyword}</td><td className="py-3 text-right font-semibold text-rose-900">{search.count.toLocaleString('vi-VN')}</td></tr>)}
                    {!searches.length && <tr><td colSpan={3} className="py-10 text-center text-[#635B55]">Chưa có dữ liệu tìm kiếm.</td></tr>}
                  </tbody>
                </table>
              </div>
            </article>
          )}

          {activeTab === 'popular-products' && (
            <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <SectionHeading title="Sản phẩm được xem và đặt nhiều" description="Dùng để nhận diện sản phẩm chủ lực, ưu tiên tồn kho, vị trí hiển thị và nội dung quảng bá." />
              <ProductTable products={products} />
            </article>
          )}

          {activeTab === 'opportunities' && (
            <article className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <SectionHeading title="Sản phẩm có lượt xem nhưng chưa có lượt đặt" description="Đây là dấu hiệu cần kiểm tra giá thuê, ảnh đại diện, mô tả, kích cỡ, tình trạng còn hàng hoặc trải nghiệm đặt thuê." />
              <ProductTable products={zeroBookingProducts} opportunity />
            </article>
          )}
        </>
      )}
    </section>
  );
}
