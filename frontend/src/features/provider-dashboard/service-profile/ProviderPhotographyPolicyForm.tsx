import React, { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Clock,
  AlertCircle,
  Send,
  Save,
  History,
  X,
} from 'lucide-react';
import {
  contractService,
  type CurrentPolicyResponse,
  type ProviderContractPolicyVersion,
} from '../../../services/contractService';
import { CONTRACTS_V2_ENABLED } from '../../../config/features';
import { translateError } from '../../../utils/errorTranslator';

export const ProviderPhotographyPolicyForm: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [policyData, setPolicyData] = useState<CurrentPolicyResponse | null>(null);
  const [versions, setVersions] = useState<ProviderContractPolicyVersion[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Photography Terms fields
  const [deliveryDaysMin, setDeliveryDaysMin] = useState(3);
  const [deliveryDaysMax, setDeliveryDaysMax] = useState(5);
  const [freeRevisionCount, setFreeRevisionCount] = useState(2);
  const [customerNoShowGraceMinutes, setCustomerNoShowGraceMinutes] = useState(30);
  const [weatherRescheduleDays, setWeatherRescheduleDays] = useState(30);
  const [overtimeFeeNote, setOvertimeFeeNote] = useState(
    'Phụ thu ngoài giờ theo bảng giá niêm yết của Studio nếu buổi chụp kéo dài vượt gói đã đặt.',
  );
  const [allowPortfolioUsage, setAllowPortfolioUsage] = useState(false);

  // Support Contact & Custom Terms
  const [hotline, setHotline] = useState('0901234567');
  const [supportWorkingHours, setSupportWorkingHours] = useState('08:00 - 21:00');
  const [customTermsText, setCustomTermsText] = useState('');

  const hydrateFromVersion = (ver: any) => {
    if (!ver) return;
    const pt = ver.photographyTerms;
    if (pt) {
      if (typeof pt.deliveryDaysMin === 'number') setDeliveryDaysMin(pt.deliveryDaysMin);
      if (typeof pt.deliveryDaysMax === 'number') setDeliveryDaysMax(pt.deliveryDaysMax);
      if (typeof pt.freeRevisionCount === 'number') setFreeRevisionCount(pt.freeRevisionCount);
      if (typeof pt.customerNoShowGraceMinutes === 'number') {
        setCustomerNoShowGraceMinutes(pt.customerNoShowGraceMinutes);
      }
      if (typeof pt.weatherRescheduleDays === 'number') {
        setWeatherRescheduleDays(pt.weatherRescheduleDays);
      }
      if (pt.overtimeFeeNote) setOvertimeFeeNote(pt.overtimeFeeNote);
      setAllowPortfolioUsage(Boolean(pt.allowPortfolioUsage));
    }
    if (ver.supportContact) {
      if (ver.supportContact.hotline) setHotline(ver.supportContact.hotline);
      if (ver.supportContact.supportWorkingHours) {
        setSupportWorkingHours(ver.supportContact.supportWorkingHours);
      }
    }
    if (typeof ver.customTermsText === 'string') {
      setCustomTermsText(ver.customTermsText);
    }
  };

  const loadData = useCallback(async () => {
    if (!CONTRACTS_V2_ENABLED) return;
    setLoading(true);
    try {
      const [curr, hist] = await Promise.all([
        contractService.getProviderCurrentPolicy('PHOTOGRAPHY'),
        contractService.getProviderPolicyVersions('PHOTOGRAPHY').catch(() => []),
      ]);
      setPolicyData(curr);
      setVersions(hist);
      const source = curr.draft || curr.pending || curr.active;
      if (source) hydrateFromVersion(source);
    } catch (err: unknown) {
      setErrorMsg(
        translateError(
          err instanceof Error ? err.message : 'Không thể tải chính sách chụp ảnh.',
        ),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  if (!CONTRACTS_V2_ENABLED) return null;

  const latestVersion =
    policyData?.draft || policyData?.pending || policyData?.active;
  const isPendingReview = latestVersion?.status === 'PENDING_REVIEW';
  const isApproved = latestVersion?.status === 'APPROVED';
  const isRejected = latestVersion?.status === 'REJECTED';

  const buildPayload = () => ({
    scope: 'PHOTOGRAPHY' as const,
    photographyTerms: {
      deliveryDaysMin: Number(deliveryDaysMin) || 3,
      deliveryDaysMax: Math.max(Number(deliveryDaysMin) || 3, Number(deliveryDaysMax) || 5),
      freeRevisionCount: Number(freeRevisionCount) || 0,
      customerNoShowGraceMinutes: Number(customerNoShowGraceMinutes) || 30,
      weatherRescheduleDays: Number(weatherRescheduleDays) || 30,
      overtimeFeeNote: overtimeFeeNote.trim() || null,
      allowPortfolioUsage,
    },
    cancellationPolicy: {
      refundRules: [
        { daysBeforeRental: 1, refundPercentage: 100 },
        { daysBeforeRental: 0, refundPercentage: 0 },
      ],
      cancellationNotes: 'Áp dụng theo quy chế sàn TàGo (miễn phí >= 24h, 12h–24h trừ 50% cọc, < 12h trừ 100% cọc).',
    },
    supportContact: {
      hotline: hotline.trim() || '0901234567',
      supportWorkingHours: supportWorkingHours.trim() || '08:00 - 21:00',
    },
    customTermsText: customTermsText.trim() || null,
  });

  const handleSaveDraft = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      await contractService.saveProviderPolicyDraft(buildPayload());
      setSuccessMsg('Đã lưu bản nháp chính sách hợp đồng Chụp ảnh!');
      await loadData();
    } catch (err: unknown) {
      setErrorMsg(
        translateError(err instanceof Error ? err.message : 'Lưu nháp thất bại.'),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitReview = async () => {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      await contractService.submitProviderPolicyForReview(buildPayload());
      setSuccessMsg('Đã gửi yêu cầu duyệt chính sách hợp đồng Chụp ảnh tới Ban Quản trị!');
      await loadData();
    } catch (err: unknown) {
      setErrorMsg(
        translateError(err instanceof Error ? err.message : 'Gửi duyệt thất bại.'),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="provider-service-panel mt-6 border border-stone-200 rounded-xl p-6 bg-white">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5 pb-4 border-b border-stone-200">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-800 flex items-center justify-center shrink-0">
            <Camera size={19} />
          </div>
          <div>
            <h3 className="text-base font-bold text-stone-900">
              Quản lý Chính sách Hợp đồng Chụp ảnh (Contracts V2)
            </h3>
            <p className="text-xs text-stone-500">
              Thiết lập bàn giao ảnh, chờ No-Show, dời lịch thời tiết &amp; gửi Ban Quản trị phê duyệt vào hợp đồng.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {isApproved && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-300">
              <CheckCircle2 size={13} /> ĐÃ DUYỆT (v{latestVersion?.versionNumber})
            </span>
          )}
          {isPendingReview && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-300">
              <Clock size={13} /> CHỜ ADMIN DUYỆT (v{latestVersion?.versionNumber})
            </span>
          )}
          {isRejected && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-800 border border-red-300">
              <AlertCircle size={13} /> BỊ TỪ CHỐI (v{latestVersion?.versionNumber})
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowHistory((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 bg-white text-stone-700 text-xs font-semibold hover:bg-stone-50"
          >
            <History size={13} /> Lịch sử phiên bản ({versions.length})
          </button>
        </div>
      </div>

      {isRejected && latestVersion?.reviewNote && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
          <strong>Lý do từ chối từ Admin:</strong> {latestVersion.reviewNote}
        </div>
      )}

      {errorMsg && (
        <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
          {errorMsg}
        </div>
      )}
      {successMsg && (
        <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800">
          {successMsg}
        </div>
      )}

      {loading ? (
        <div className="text-xs text-stone-500 py-4">Đang tải chính sách hợp đồng chụp ảnh...</div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="block text-xs">
              <span className="font-semibold text-stone-700 block mb-1">
                Giao ảnh tối thiểu (ngày làm việc)
              </span>
              <input
                type="number"
                min={1}
                max={30}
                disabled={isPendingReview}
                value={deliveryDaysMin}
                onChange={(e) => setDeliveryDaysMin(Number(e.target.value))}
                className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
              />
            </label>

            <label className="block text-xs">
              <span className="font-semibold text-stone-700 block mb-1">
                Giao ảnh tối đa (ngày làm việc)
              </span>
              <input
                type="number"
                min={1}
                max={60}
                disabled={isPendingReview}
                value={deliveryDaysMax}
                onChange={(e) => setDeliveryDaysMax(Number(e.target.value))}
                className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
              />
            </label>

            <label className="block text-xs">
              <span className="font-semibold text-stone-700 block mb-1">
                Số lần chỉnh sửa nhẹ miễn phí
              </span>
              <input
                type="number"
                min={0}
                max={20}
                disabled={isPendingReview}
                value={freeRevisionCount}
                onChange={(e) => setFreeRevisionCount(Number(e.target.value))}
                className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
              />
            </label>

            <label className="block text-xs">
              <span className="font-semibold text-stone-700 block mb-1">
                Thời gian chờ Khách trễ (phút) trước No-Show
              </span>
              <input
                type="number"
                min={5}
                max={180}
                disabled={isPendingReview}
                value={customerNoShowGraceMinutes}
                onChange={(e) => setCustomerNoShowGraceMinutes(Number(e.target.value))}
                className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
              />
            </label>

            <label className="block text-xs">
              <span className="font-semibold text-stone-700 block mb-1">
                Thời hạn dời lịch miễn phí do thời tiết (ngày)
              </span>
              <input
                type="number"
                min={1}
                max={180}
                disabled={isPendingReview}
                value={weatherRescheduleDays}
                onChange={(e) => setWeatherRescheduleDays(Number(e.target.value))}
                className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
              />
            </label>

            <label className="block text-xs">
              <span className="font-semibold text-stone-700 block mb-1">
                Hotline hỗ trợ sự cố buổi chụp
              </span>
              <input
                type="text"
                disabled={isPendingReview}
                value={hotline}
                onChange={(e) => setHotline(e.target.value)}
                className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block text-xs">
              <span className="font-semibold text-stone-700 block mb-1">
                Giờ làm việc hỗ trợ
              </span>
              <input
                type="text"
                disabled={isPendingReview}
                value={supportWorkingHours}
                onChange={(e) => setSupportWorkingHours(e.target.value)}
                className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
              />
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-stone-700 pt-5 cursor-pointer">
              <input
                type="checkbox"
                disabled={isPendingReview}
                checked={allowPortfolioUsage}
                onChange={(e) => setAllowPortfolioUsage(e.target.checked)}
              />
              <span>Cho phép Studio sử dụng ảnh tiêu biểu làm Portfolio giới thiệu dịch vụ</span>
            </label>
          </div>

          <label className="block text-xs">
            <span className="font-semibold text-stone-700 block mb-1">
              Quy định phụ thu quá giờ (Overtime)
            </span>
            <input
              type="text"
              disabled={isPendingReview}
              value={overtimeFeeNote}
              onChange={(e) => setOvertimeFeeNote(e.target.value)}
              className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
            />
          </label>

          <label className="block text-xs">
            <span className="font-semibold text-stone-700 block mb-1">
              Điều khoản bổ sung riêng của Studio (tùy chọn)
            </span>
            <textarea
              rows={2}
              disabled={isPendingReview}
              value={customTermsText}
              onChange={(e) => setCustomTermsText(e.target.value)}
              placeholder="Ví dụ: Khách hàng tự thanh toán vé vào cổng các điểm di tích (nếu có)..."
              className="w-full px-3 py-2 border border-stone-300 rounded-lg text-sm"
            />
          </label>

          {!isPendingReview && (
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={saving || submitting}
                onClick={() => void handleSaveDraft()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-stone-300 bg-white text-stone-800 text-xs font-bold hover:bg-stone-50"
              >
                <Save size={14} /> {saving ? 'Đang lưu...' : 'Lưu nháp'}
              </button>
              <button
                type="button"
                disabled={saving || submitting}
                onClick={() => void handleSubmitReview()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#460d1d] text-white text-xs font-bold hover:opacity-90"
              >
                <Send size={14} /> {submitting ? 'Đang gửi...' : 'Gửi Admin duyệt'}
              </button>
            </div>
          )}
        </div>
      )}

      {showHistory && (
        <div className="mt-5 pt-4 border-t border-stone-200">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-stone-700">Lịch sử phiên bản chính sách Chụp ảnh</span>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="text-stone-400 hover:text-stone-700"
            >
              <X size={14} />
            </button>
          </div>
          {versions.length === 0 ? (
            <p className="text-xs text-stone-500">Chưa có phiên bản nào.</p>
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {versions.map((v) => (
                <div
                  key={v._id}
                  className="flex items-center justify-between text-xs p-2.5 rounded-lg bg-stone-50 border border-stone-200"
                >
                  <div>
                    <strong>v{v.versionNumber}</strong> ·{' '}
                    <span className="font-mono">{v.status}</span>
                    {v.reviewNote ? ` — ${v.reviewNote}` : ''}
                  </div>
                  <span className="text-stone-400">
                    {v.createdAt ? new Date(v.createdAt).toLocaleDateString('vi-VN') : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
