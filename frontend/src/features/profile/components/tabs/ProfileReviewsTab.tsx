import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Flag,
  MessageSquareText,
  ShieldCheck,
  Star,
  Store,
  X,
} from 'lucide-react';
import { httpClient } from '../../../../services/httpClient';
import { useToast } from '../../../../components/feedback/Toast';
import {
  PersonalReviewsSubTab,
  type CustomerWrittenReview,
} from '../personal/PersonalReviewsSubTab';
import type {
  ProfileBookingItemRecord,
  ProfileBookingRecord,
} from '../../types/profile.types';

interface ReceivedCustomerReviewItem {
  _id: string;
  rating: number;
  comment?: string;
  createdAt?: string;
  isReported?: boolean;
  reportStatus?: string | null;
  reportReason?: string | null;
  providerId?: {
    _id?: string;
    businessName?: string;
    brandName?: string;
    partnerCode?: string;
    media?: { logoUrl?: string; coverUrl?: string };
  } | null;
  bookingId?: {
    _id?: string;
    bookingCode?: string;
    bookingType?: string;
    createdAt?: string;
  } | null;
}

interface ProfileReviewsTabProps {
  bookings: ProfileBookingRecord[];
  onOpenReview: (item: ProfileBookingItemRecord) => void;
  reviewRefreshKey?: number;
}

const REPORT_REASONS = [
  { value: 'UNFAIR_CUSTOMER_REVIEW', label: 'Đánh giá sai sự thật / Không hợp lý' },
  { value: 'INAPPROPRIATE_LANGUAGE', label: 'Ngôn từ xúc phạm, thiếu tôn trọng' },
  { value: 'PRIVACY_VIOLATION', label: 'Tiết lộ thông tin cá nhân' },
  { value: 'OTHER', label: 'Lý do khác' },
];

export const ProfileReviewsTab: React.FC<ProfileReviewsTabProps> = ({
  bookings,
  onOpenReview,
  reviewRefreshKey = 0,
}) => {
  const toast = useToast();
  const [subTab, setSubTab] = useState<'written' | 'received'>('written');

  // 1. Reviews written by customer
  const [myReviews, setMyReviews] = useState<CustomerWrittenReview[]>([]);
  const [loadingWritten, setLoadingWritten] = useState(true);
  const [writtenError, setWrittenError] = useState<string | null>(null);

  // 2. Reviews written by providers ABOUT customer
  const [receivedReviews, setReceivedReviews] = useState<ReceivedCustomerReviewItem[]>([]);
  const [loadingReceived, setLoadingReceived] = useState(true);

  // Report modal state
  const [reportingReview, setReportingReview] = useState<ReceivedCustomerReviewItem | null>(null);
  const [reportReasonType, setReportReasonType] = useState('UNFAIR_CUSTOMER_REVIEW');
  const [reportDescription, setReportDescription] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);

  const loadWrittenReviews = useCallback(async () => {
    setLoadingWritten(true);
    setWrittenError(null);
    try {
      const data = await httpClient.get<CustomerWrittenReview[]>('/reviews/me');
      setMyReviews(Array.isArray(data) ? data : []);
    } catch (err) {
      setWrittenError(
        err instanceof Error ? err.message : 'Không thể tải đánh giá của bạn.',
      );
    } finally {
      setLoadingWritten(false);
    }
  }, []);

  const loadReceivedReviews = useCallback(async () => {
    setLoadingReceived(true);
    try {
      const data = await httpClient.get<ReceivedCustomerReviewItem[]>('/reviews/customer/me');
      setReceivedReviews(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('Lỗi tải đánh giá từ đối tác:', err);
      setReceivedReviews([]);
    } finally {
      setLoadingReceived(false);
    }
  }, []);

  useEffect(() => {
    void loadWrittenReviews();
  }, [loadWrittenReviews, reviewRefreshKey]);

  useEffect(() => {
    void loadReceivedReviews();
  }, [loadReceivedReviews]);

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportingReview) return;
    const selectedReasonObj = REPORT_REASONS.find((r) => r.value === reportReasonType);
    const reasonText = selectedReasonObj?.label || 'Đánh giá không hợp lý';
    if (!reportDescription.trim()) {
      toast.error('Vui lòng mô tả chi tiết lý do tố cáo để Admin xem xét');
      return;
    }

    setIsSubmittingReport(true);
    try {
      await httpClient.post(`/reviews/customer/${reportingReview._id}/report`, {
        reason: reasonText,
        reasonType: reportReasonType,
        description: reportDescription.trim(),
      });
      toast.success('Đã gửi tố cáo đánh giá lên Admin xem xét!');
      setReportingReview(null);
      setReportDescription('');
      await loadReceivedReviews();
    } catch (err: any) {
      toast.error(err?.message || 'Gửi tố cáo thất bại');
    } finally {
      setIsSubmittingReport(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header & Switcher */}
      <div
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: '16px',
          border: '1px solid #EFE9E1',
          padding: '22px 24px',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        <div>
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#231F20' }}>
            Đánh giá &amp; Tín nhiệm
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#7D736B' }}>
            Xem lại các đánh giá bạn đã gửi cho dịch vụ và đánh giá từ các cửa hàng / studio đối tác về bạn.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setSubTab('written')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 16px',
              borderRadius: '10px',
              border: subTab === 'written' ? '1px solid #8E1B2E' : '1px solid #E5DFD5',
              backgroundColor: subTab === 'written' ? '#8E1B2E' : '#FAF7F2',
              color: subTab === 'written' ? '#FFFFFF' : '#4A3F35',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <MessageSquareText size={15} />
            <span>Đánh giá của tôi ({myReviews.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('received')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 16px',
              borderRadius: '10px',
              border: subTab === 'received' ? '1px solid #8E1B2E' : '1px solid #E5DFD5',
              backgroundColor: subTab === 'received' ? '#8E1B2E' : '#FAF7F2',
              color: subTab === 'received' ? '#FFFFFF' : '#4A3F35',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <ShieldCheck size={15} />
            <span>Đối tác đánh giá về bạn ({receivedReviews.length})</span>
          </button>
        </div>
      </div>

      {/* Body */}
      {subTab === 'written' ? (
        <PersonalReviewsSubTab
          reviews={myReviews}
          loading={loadingWritten}
          error={writtenError}
          onRetry={loadWrittenReviews}
          bookings={bookings}
          onOpenReview={onOpenReview}
        />
      ) : (
        <div
          style={{
            backgroundColor: '#FFFFFF',
            borderRadius: '16px',
            border: '1px solid #EFE9E1',
            padding: '22px 24px',
          }}
        >
          {loadingReceived ? (
            <div style={{ textAlign: 'center', padding: '32px', color: '#7D736B', fontSize: '13.5px' }}>
              Đang tải đánh giá từ đối tác...
            </div>
          ) : receivedReviews.length === 0 ? (
            <div
              style={{
                textAlign: 'center',
                padding: '40px 20px',
                backgroundColor: '#FAF7F2',
                borderRadius: '12px',
                border: '1px dashed #E2DCD2',
              }}
            >
              <ShieldCheck size={32} color="#C7BFB5" style={{ marginBottom: '10px' }} />
              <div style={{ fontSize: '15px', fontWeight: 750, color: '#231F20' }}>
                Chưa có đánh giá nào từ đối tác
              </div>
              <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#7D736B' }}>
                Khi hoàn tất đơn hàng, các cửa hàng &amp; studio có thể để lại nhận xét về trải nghiệm phục vụ bạn.
              </p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {receivedReviews.map((rev) => {
                const providerName =
                  rev.providerId?.businessName || rev.providerId?.brandName || 'Đối tác TàGo';
                const bookingCode =
                  rev.bookingId?.bookingCode ||
                  (rev.bookingId?._id ? rev.bookingId._id.slice(-6).toUpperCase() : 'N/A');
                const dateLabel = rev.createdAt
                  ? new Date(rev.createdAt).toLocaleDateString('vi-VN')
                  : 'Gần đây';

                return (
                  <article
                    key={rev._id}
                    style={{
                      padding: '18px',
                      borderRadius: '14px',
                      border: '1px solid #EFE9E1',
                      backgroundColor: '#FCFBF9',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: '12px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div
                          style={{
                            width: '42px',
                            height: '42px',
                            borderRadius: '10px',
                            backgroundColor: '#FBECEF',
                            color: '#8E1B2E',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <Store size={20} />
                        </div>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <strong style={{ fontSize: '14.5px', color: '#231F20' }}>
                              {providerName}
                            </strong>
                            <span
                              style={{
                                fontSize: '11px',
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: '6px',
                                backgroundColor: '#F3EEE8',
                                color: '#574D4F',
                              }}
                            >
                              Đơn #{bookingCode}
                            </span>
                          </div>
                          <div style={{ fontSize: '12px', color: '#7D736B', marginTop: '2px' }}>
                            Đánh giá ngày {dateLabel}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{ display: 'flex', gap: '2px' }}>
                          {[1, 2, 3, 4, 5].map((s) => (
                            <Star
                              key={s}
                              size={15}
                              fill={s <= rev.rating ? '#F59E0B' : 'none'}
                              color={s <= rev.rating ? '#F59E0B' : '#D6CFC7'}
                            />
                          ))}
                        </div>

                        {rev.isReported ? (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '5px 10px',
                              borderRadius: '8px',
                              fontSize: '11.5px',
                              fontWeight: 700,
                              backgroundColor: rev.reportStatus === 'RESOLVED' ? '#ECFDF5' : '#FEF3C7',
                              color: rev.reportStatus === 'RESOLVED' ? '#047857' : '#B45309',
                              border:
                                rev.reportStatus === 'RESOLVED'
                                  ? '1px solid #A7F3D0'
                                  : '1px solid #FDE68A',
                            }}
                          >
                            <AlertTriangle size={12} />
                            <span>
                              {rev.reportStatus === 'RESOLVED'
                                ? 'Admin đã xử lý tố cáo'
                                : 'Đã gửi tố cáo · Chờ Admin kiểm tra'}
                            </span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setReportingReview(rev);
                              setReportReasonType('UNFAIR_CUSTOMER_REVIEW');
                              setReportDescription('');
                            }}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '6px 12px',
                              borderRadius: '8px',
                              border: '1px solid #FECDD3',
                              backgroundColor: '#FFF1F2',
                              color: '#9F1239',
                              fontSize: '12px',
                              fontWeight: 700,
                              cursor: 'pointer',
                            }}
                          >
                            <Flag size={12} />
                            <span>Tố cáo đánh giá</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <p
                      style={{
                        margin: 0,
                        fontSize: '13.5px',
                        lineHeight: 1.55,
                        color: '#334155',
                        backgroundColor: '#FFFFFF',
                        padding: '12px 14px',
                        borderRadius: '10px',
                        border: '1px solid #F1ECE4',
                      }}
                    >
                      {rev.comment || 'Đối tác chưa để lại nhận xét chi tiết.'}
                    </p>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Report Modal */}
      {reportingReview && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 9999,
            backgroundColor: 'rgba(0,0,0,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <form
            onSubmit={handleSubmitReport}
            style={{
              width: '100%',
              maxWidth: '460px',
              backgroundColor: '#FFFFFF',
              borderRadius: '16px',
              overflow: 'hidden',
              boxShadow: '0 20px 40px rgba(0,0,0,0.2)',
            }}
          >
            <div
              style={{
                backgroundColor: '#8E1B2E',
                color: '#FFFFFF',
                padding: '16px 20px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Flag size={16} />
                <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>
                  Tố cáo đánh giá không hợp lý
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setReportingReview(null)}
                style={{ background: 'none', border: 'none', color: '#FFFFFF', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div
                style={{
                  padding: '10px 12px',
                  borderRadius: '10px',
                  backgroundColor: '#FAF7F2',
                  border: '1px solid #ECE4D9',
                  fontSize: '12.5px',
                  color: '#4A3F35',
                }}
              >
                <strong>Đối tác:</strong>{' '}
                {reportingReview.providerId?.businessName || 'Đối tác TàGo'} ·{' '}
                <strong>{reportingReview.rating}★</strong>
              </div>

              <div>
                <label
                  style={{
                    display: 'block',
                    fontSize: '11.5px',
                    fontWeight: 750,
                    color: '#574D4F',
                    marginBottom: '6px',
                    textTransform: 'uppercase',
                  }}
                >
                  Lý do tố cáo
                </label>
                <select
                  value={reportReasonType}
                  onChange={(e) => setReportReasonType(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #DED7CB',
                    fontSize: '13px',
                    outline: 'none',
                  }}
                >
                  {REPORT_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  style={{
                    display: 'block',
                    fontSize: '11.5px',
                    fontWeight: 750,
                    color: '#574D4F',
                    marginBottom: '6px',
                    textTransform: 'uppercase',
                  }}
                >
                  Chi tiết sự việc gửi Admin
                </label>
                <textarea
                  rows={4}
                  required
                  value={reportDescription}
                  onChange={(e) => setReportDescription(e.target.value)}
                  placeholder="Mô tả rõ lý do đánh giá này chưa đúng sự thật hoặc không hợp lý để Admin kiểm tra và xử lý..."
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid #DED7CB',
                    fontSize: '13px',
                    resize: 'none',
                    boxSizing: 'border-box',
                    outline: 'none',
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setReportingReview(null)}
                  style={{
                    padding: '9px 16px',
                    borderRadius: '8px',
                    border: '1px solid #DED7CB',
                    backgroundColor: '#FFFFFF',
                    color: '#4A3F35',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer',
                  }}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReport}
                  style={{
                    padding: '9px 18px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: '#8E1B2E',
                    color: '#FFFFFF',
                    fontSize: '13px',
                    fontWeight: 750,
                    cursor: isSubmittingReport ? 'not-allowed' : 'pointer',
                  }}
                >
                  {isSubmittingReport ? 'Đang gửi...' : 'Gửi tố cáo lên Admin'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
