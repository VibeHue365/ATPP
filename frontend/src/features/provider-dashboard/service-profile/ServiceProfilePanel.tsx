import {
  CheckCircle,
  Clock,
  FileText,
  MapPinned,
  Plus,
  Save,
  Shirt,
  Store,
  Trash2,
  Upload,
  Image as ImageIcon,
  Loader2,
} from 'lucide-react';
import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { SectionLoading } from '../../../components/feedback/AsyncState';
import { useToast } from '../../../components/feedback/Toast';
import { PhotographyLocationPicker } from '../../photographers/components/PhotographyLocationPicker';
import { providerApi } from '../api/providerDashboardApi';
import { ProviderContractStatusCard } from './ProviderContractStatusCard';
import { ProviderThresholdSettingsCard } from './ProviderThresholdSettingsCard';
import { ProviderPolicyForm } from './ProviderPolicyForm';
import { ProviderPhotographyPolicyForm } from './ProviderPhotographyPolicyForm';
import type { useProviderSessionState } from '../hooks/useProviderSessionState';
import type { useProviderProfileState } from './useProviderProfileState';

type ServiceProfilePanelProps = Pick<ReturnType<typeof useProviderSessionState>,
  'isLoadingProvider'
> &
  Pick<ReturnType<typeof useProviderProfileState>,
    'profileSection' | 'setProfileSection' | 'businessName' | 'setBusinessName' | 'phone' | 'setPhone' | 'city' | 'setCity' | 'baseLatitude' | 'baseLongitude' | 'addressLine' | 'setAddressLine' | 'setBaseLatitude' | 'setBaseLongitude' | 'serviceRadiusKm' | 'setServiceRadiusKm' | 'useBusinessAddressForPickup' | 'setUseBusinessAddressForPickup' | 'turnaroundSlots' | 'setTurnaroundSlots' | 'pickupLatitude' | 'pickupLongitude' | 'pickupAddressLine' | 'setPickupAddressLine' | 'setPickupLatitude' | 'setPickupLongitude' | 'setCancellationRefundRules' | 'cancellationRefundRules' | 'cancellationAdditionalNotes' | 'setCancellationAdditionalNotes' | 'isSavingProfile' | 'coverUrl' | 'setCoverUrl'
  > &
{
  profileHasUnsavedChanges: boolean;
  handleUpdateProfile: (e: FormEvent<Element>) => Promise<void>;
  hasPhotographyCapability: boolean | undefined;
  hasAodaiCapability: boolean | undefined;
  cancellationPolicySummary: string;
};

export function ServiceProfilePanel({
  profileHasUnsavedChanges, isLoadingProvider, handleUpdateProfile, profileSection, setProfileSection,
  businessName, setBusinessName, phone, setPhone, city, setCity, baseLatitude, baseLongitude,
  addressLine, setAddressLine, setBaseLatitude, setBaseLongitude, hasPhotographyCapability,
  serviceRadiusKm, setServiceRadiusKm, hasAodaiCapability, useBusinessAddressForPickup,
  setUseBusinessAddressForPickup, turnaroundSlots, setTurnaroundSlots, pickupLatitude, pickupLongitude, pickupAddressLine,
  setPickupAddressLine, setPickupLatitude, setPickupLongitude, setCancellationRefundRules,
  cancellationRefundRules, cancellationAdditionalNotes, setCancellationAdditionalNotes,
  cancellationPolicySummary, isSavingProfile, coverUrl, setCoverUrl,
}: ServiceProfilePanelProps) {
  const toast = useToast();
  const [uploadingCover, setUploadingCover] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const [policyRoleTab, setPolicyRoleTab] = useState<'aodai' | 'photography'>('aodai');
  const activePolicyTab: 'aodai' | 'photography' =
    hasAodaiCapability && hasPhotographyCapability
      ? policyRoleTab
      : hasPhotographyCapability && !hasAodaiCapability
        ? 'photography'
        : 'aodai';

  const handleCoverFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      toast.error('Kích thước ảnh không được vượt quá 5MB');
      return;
    }

    const validTypes = ['image/jpeg', 'image/png', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      toast.error('Chỉ hỗ trợ file ảnh định dạng JPEG, PNG, WEBP');
      return;
    }

    setUploadingCover(true);
    try {
      const res = await providerApi.uploadCoverImage(file);
      if (res?.url) {
        setCoverUrl(res.url);
        toast.success('Tải ảnh bìa thành công! Hãy nhấn "Lưu thay đổi"');
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || 'Tải ảnh bìa thất bại');
    } finally {
      setUploadingCover(false);
      if (coverInputRef.current) {
        coverInputRef.current.value = '';
      }
    }
  };

  return (
    // providerServiceProfile.css is locked to the refactor baseline (tests/provider-helpers.test.ts),
    // so the shared page background is applied here instead of in that stylesheet.
    <main className="provider-service-page" style={{ backgroundColor: 'var(--color-light-bg)' }}>
      <div className="provider-service-header">
        <div>
          <p className="provider-service-eyebrow">THIẾT LẬP NHÀ CUNG CẤP</p>
          <h2>Thông tin dịch vụ</h2>
          <p>Hoàn thiện từng phần thay vì điền một biểu mẫu dài. Địa chỉ chính xác chỉ dùng nội bộ để phục vụ đặt lịch và giao nhận.</p>
        </div>
        <span className={`provider-service-status${profileHasUnsavedChanges ? ' is-dirty' : ''}`}>
          <CheckCircle size={16} /> {profileHasUnsavedChanges ? 'Có thay đổi chưa lưu' : 'Đã lưu'}
        </span>
      </div>

      {isLoadingProvider ? <SectionLoading message="Đang tải thông tin dịch vụ…" /> : (
        <form onSubmit={handleUpdateProfile} className="provider-service-form">
          <div className="provider-service-tabs" role="tablist" aria-label="Các phần thông tin dịch vụ">
            <button type="button" role="tab" aria-selected={profileSection === 'business'} className={`provider-service-tab${profileSection === 'business' ? ' is-active' : ''}`} onClick={() => setProfileSection('business')}>
              <Store size={20} /><span>Cửa hàng<small>Thương hiệu & liên hệ</small></span>
            </button>
            <button type="button" role="tab" aria-selected={profileSection === 'location'} className={`provider-service-tab${profileSection === 'location' ? ' is-active' : ''}`} onClick={() => setProfileSection('location')}>
              <MapPinned size={20} /><span>Địa điểm & phạm vi<small>Pin bản đồ, bán kính</small></span>
            </button>
            <button type="button" role="tab" aria-selected={profileSection === 'rental'} className={`provider-service-tab${profileSection === 'rental' ? ' is-active' : ''}`} onClick={() => setProfileSection('rental')}>
              <Shirt size={20} /><span>Cho thuê & Giờ nghỉ<small>Thời gian chuẩn bị (turnaround), nhận/trả</small></span>
            </button>
            <button type="button" role="tab" aria-selected={profileSection === 'policy'} className={`provider-service-tab${profileSection === 'policy' ? ' is-active' : ''}`} onClick={() => setProfileSection('policy')}>
              <FileText size={20} /><span>Chính sách<small>Hủy dịch vụ & hoàn cọc</small></span>
            </button>
          </div>

          {profileSection === 'business' && <section className="provider-service-panel" role="tabpanel">
            <div className="provider-service-panel-heading">
              <h3>Thông tin cửa hàng</h3>
              <p>Đây là thông tin khách hàng nhìn thấy khi tìm đến dịch vụ của bạn.</p>
            </div>
            <div className="provider-service-field-grid">
              <div className="provider-service-field">
                <label htmlFor="provider-business-name">Tên thương hiệu / cửa hàng</label>
                <input id="provider-business-name" type="text" value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Ví dụ: Áo Dài Cổ Phong Vibe" required />
                <p className="provider-service-field-note">Dùng tên nhất quán trên trang sản phẩm và đơn đặt.</p>
              </div>
              <div className="provider-service-field">
                <label htmlFor="provider-phone">Số điện thoại liên hệ</label>
                <input id="provider-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Ví dụ: 0901 234 567" required />
                <p className="provider-service-field-note">Dùng để hỗ trợ khách khi phát sinh đơn đặt.</p>
              </div>
              <div className="provider-service-field" style={{ gridColumn: '1 / -1' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                  <label htmlFor="provider-cover-url">Ảnh bìa gian hàng (Cover Banner)</label>
                  <span style={{ fontSize: 12, color: '#897d75' }}>Tỷ lệ chuẩn 16:9 hoặc dải ngang 3:1 (Tối đa 5MB)</span>
                </div>

                <input
                  type="file"
                  ref={coverInputRef}
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: 'none' }}
                  onChange={handleCoverFileSelect}
                />

                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={uploadingCover}
                    onClick={() => coverInputRef.current?.click()}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '10px 18px',
                      borderRadius: 10,
                      background: '#fff',
                      border: '1.5px solid #a11e22',
                      color: '#a11e22',
                      fontWeight: 700,
                      fontSize: 13,
                      cursor: uploadingCover ? 'not-allowed' : 'pointer',
                      transition: 'all 0.2s',
                    }}
                  >
                    {uploadingCover ? (
                      <>
                        <Loader2 size={16} className="animate-spin" />
                        <span>Đang tải ảnh lên...</span>
                      </>
                    ) : (
                      <>
                        <Upload size={16} />
                        <span>Tải ảnh từ máy tính</span>
                      </>
                    )}
                  </button>

                  <div style={{ flex: 1, minWidth: 220 }}>
                    <input
                      id="provider-cover-url"
                      type="text"
                      value={coverUrl}
                      onChange={(e) => setCoverUrl(e.target.value)}
                      placeholder="Hoặc dán trực tiếp link ảnh (https://...)"
                    />
                  </div>

                  {coverUrl && (
                    <button
                      type="button"
                      onClick={() => setCoverUrl('')}
                      style={{
                        padding: '10px 14px',
                        borderRadius: 10,
                        border: '1px solid #e3d7cb',
                        background: '#fff',
                        color: '#666',
                        fontSize: 13,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <Trash2 size={14} /> Xóa ảnh
                    </button>
                  )}
                </div>

                {/* Preview Box */}
                {coverUrl ? (
                  <div
                    style={{
                      marginTop: 12,
                      borderRadius: 14,
                      overflow: 'hidden',
                      height: 160,
                      background: `url(${coverUrl}) center/cover no-repeat`,
                      border: '2px solid rgba(161, 30, 34, 0.15)',
                      position: 'relative',
                      boxShadow: '0 4px 16px rgba(0,0,0,0.08)',
                    }}
                  >
                    <div
                      style={{
                        position: 'absolute',
                        inset: 0,
                        background: 'linear-gradient(90deg, rgba(0,0,0,0.65) 0%, rgba(0,0,0,0.2) 60%, transparent 100%)',
                        display: 'flex',
                        alignItems: 'center',
                        padding: '0 24px',
                        color: '#fff',
                      }}
                    >
                      <div>
                        <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '1px', opacity: 0.85, display: 'block', marginBottom: 2 }}>
                          Xem trước trên trang Shop
                        </span>
                        <strong style={{ fontSize: 18 }}>{businessName || 'Gian hàng của bạn'}</strong>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    onClick={() => coverInputRef.current?.click()}
                    style={{
                      marginTop: 12,
                      padding: '24px 20px',
                      borderRadius: 14,
                      border: '2px dashed #e3d7cb',
                      background: '#fffdfa',
                      textAlign: 'center',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <div style={{ width: 44, height: 44, borderRadius: 22, background: '#fff0ef', color: '#a11e22', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <ImageIcon size={22} />
                    </div>
                    <div>
                      <strong style={{ display: 'block', fontSize: 13, color: '#333' }}>
                        Chưa có ảnh bìa — Nhấn để chọn ảnh từ máy tính
                      </strong>
                      <span style={{ fontSize: 12, color: '#888' }}>
                        Định dạng hỗ trợ: JPG, PNG, WebP (Tối đa 5MB)
                      </span>
                    </div>
                  </div>
                )}
                <p className="provider-service-field-note">
                  Ảnh bìa sẽ hiển thị ở đầu trang cửa hàng công khai của bạn, giúp thu hút khách hàng (tỷ lệ chuẩn 16:9 hoặc dải ngang 3:1).
                </p>
              </div>
            </div>
          </section>}

          {profileSection === 'location' && <section className="provider-service-panel" role="tabpanel">
            <div className="provider-service-panel-heading">
              <h3>Địa điểm và phạm vi phục vụ</h3>
              <p>Tìm địa chỉ, chọn pin trên bản đồ rồi thiết lập phạm vi phù hợp. Tọa độ được ẩn trong phần nâng cao để biểu mẫu dễ dùng hơn.</p>
            </div>
            <div className="provider-service-location-stack">
              <div className="provider-service-field" style={{ maxWidth: 420 }}>
                <label htmlFor="provider-city">Thành phố</label>
                <input id="provider-city" type="text" value={city} onChange={(e) => setCity(e.target.value)} placeholder="Ví dụ: Thành phố Huế" required />
              </div>
              <PhotographyLocationPicker
                compact
                value={baseLatitude !== '' && baseLongitude !== '' ? { address: addressLine, latitude: Number(baseLatitude), longitude: Number(baseLongitude) } : null}
                onSelect={(location) => {
                  setAddressLine(location.address);
                  setBaseLatitude(location.latitude.toString());
                  setBaseLongitude(location.longitude.toString());
                }}
                title="Địa chỉ kinh doanh / điểm xuất phát"
                hint="Tìm địa chỉ hoặc kéo pin. Đây là vị trí nội bộ dùng để kiểm tra lịch và bán kính phục vụ."
                radiusKm={hasPhotographyCapability && serviceRadiusKm !== '' ? Number(serviceRadiusKm) : null}
              />

              {hasPhotographyCapability && <div className="provider-service-radius">
                <div className="provider-service-radius-header"><strong>Bán kính phục vụ chụp ảnh</strong><span className="provider-service-radius-value">{serviceRadiusKm || 0} km</span></div>
                <div className="provider-service-radius-presets">
                  {[5, 10, 20, 50].map((radius) => <button type="button" key={radius} className={Number(serviceRadiusKm) === radius ? 'is-selected' : ''} onClick={() => setServiceRadiusKm(String(radius))}>{radius} km</button>)}
                </div>
                <div className="provider-service-radius-controls">
                  <input type="range" min="1" max="100" value={Math.min(100, Math.max(1, Number(serviceRadiusKm) || 1))} onChange={(e) => setServiceRadiusKm(e.target.value)} aria-label="Bán kính phục vụ chụp ảnh" />
                  <input type="number" min="1" max="500" step="1" value={serviceRadiusKm} onChange={(e) => setServiceRadiusKm(e.target.value)} placeholder="Số km" aria-label="Nhập bán kính phục vụ" />
                </div>
              </div>}

              {hasAodaiCapability && <div className="provider-service-pickup">
                <label className="provider-service-pickup-toggle">
                  <input type="checkbox" checked={useBusinessAddressForPickup} onChange={(e) => setUseBusinessAddressForPickup(e.target.checked)} />
                  <span><strong>Dùng địa chỉ kinh doanh cho nhận và trả áo dài</strong><span>Chỉ tắt lựa chọn này nếu điểm giao nhận khác với cửa hàng.</span></span>
                </label>
                {!useBusinessAddressForPickup && <PhotographyLocationPicker
                  compact
                  value={pickupLatitude !== '' && pickupLongitude !== '' ? { address: pickupAddressLine, latitude: Number(pickupLatitude), longitude: Number(pickupLongitude) } : null}
                  onSelect={(location) => {
                    setPickupAddressLine(location.address);
                    setPickupLatitude(location.latitude.toString());
                    setPickupLongitude(location.longitude.toString());
                  }}
                  title="Điểm nhận và trả áo dài"
                  hint="MVP hiện dùng một điểm chung cho cả nhận và trả."
                />}

                <div className="provider-service-turnaround" style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid #f0e8e2' }}>
                  <label htmlFor="turnaround-slots-select" style={{ display: 'block', fontWeight: 600, color: '#2b181c', marginBottom: 6 }}>
                    Thời gian vệ sinh & chuẩn bị trang phục (Turnaround)
                  </label>
                  <p style={{ fontSize: 13, color: '#6b7280', margin: '0 0 10px 0' }}>
                    Tổng thời gian kiểm tra, vệ sinh và chuẩn bị đón khách mới sau mỗi lượt thuê theo giờ (0h, 2h, 4h, 6h).
                  </p>
                  <select
                    id="turnaround-slots-select"
                    value={turnaroundSlots ?? 1}
                    onChange={(e) => setTurnaroundSlots(Number(e.target.value))}
                    style={{
                      width: '100%',
                      maxWidth: 340,
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: '1px solid #d1d5db',
                      background: '#fff',
                      fontSize: 14,
                      color: '#1f2937',
                    }}
                  >
                    <option value={0}>0 slot (0 giờ - sẵn sàng ngay lập tức)</option>
                    <option value={1}>1 slot (2 giờ - mặc định tiêu chuẩn)</option>
                    <option value={2}>2 slot (4 giờ - giặt hấp kỹ)</option>
                    <option value={3}>3 slot (6 giờ - xử lý trang phục cao cấp)</option>
                  </select>
                </div>
              </div>}
            </div>
          </section>}

          {profileSection === 'rental' && <section className="provider-service-panel" role="tabpanel">
            <div className="provider-service-panel-heading">
              <h3>Thiết lập cho thuê trang phục & Thời gian nghỉ (Turnaround)</h3>
              <p>Cấu hình thời gian đệm vệ sinh, giặt hấp sau mỗi lượt thuê và địa điểm giao nhận trang phục.</p>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 24, marginTop: 16 }}>
              {/* Turnaround setting card */}
              <div style={{
                background: '#ffffff',
                border: '1px solid #e5e7eb',
                borderRadius: 12,
                padding: '24px',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                  <Clock size={22} style={{ color: '#832738' }} />
                  <h4 style={{ margin: 0, fontSize: 17, fontWeight: 700, color: '#1f2937' }}>
                    Thời gian nghỉ & vệ sinh trang phục sau khi trả (Turnaround Time)
                  </h4>
                </div>
                <p style={{ fontSize: 14, color: '#4b5563', lineHeight: 1.6, margin: '0 0 16px 0' }}>
                  Khoảng thời gian cần thiết để cửa hàng kiểm tra, xử lý vết bẩn, giặt hấp và đưa trang phục về trạng thái sẵn sàng đón khách mới sau mỗi lượt thuê theo giờ. Trong khoảng thời gian này, hệ thống sẽ tự động khóa lịch (trạng thái CLEANING lease) và không cho phép khách hàng khác đặt trùng.
                </p>

                <div style={{ maxWidth: 460 }}>
                  <label htmlFor="turnaround-slots-rental-tab" style={{ display: 'block', fontWeight: 600, color: '#374151', marginBottom: 8, fontSize: 14 }}>
                    Số slot nghỉ / chuẩn bị giữa 2 ca thuê:
                  </label>
                  <select
                    id="turnaround-slots-rental-tab"
                    value={turnaroundSlots ?? 1}
                    onChange={(e) => setTurnaroundSlots(Number(e.target.value))}
                    style={{
                      width: '100%',
                      padding: '10px 14px',
                      borderRadius: 8,
                      border: '1.5px solid #d1d5db',
                      background: '#fff',
                      fontSize: 14,
                      fontWeight: 500,
                      color: '#111827',
                    }}
                  >
                    <option value={0}>0 slot (0 giờ - Sẵn sàng ngay lập tức sau khi khách trả đồ)</option>
                    <option value={1}>1 slot (2 giờ - Mặc định tiêu chuẩn, kiểm tra & ủi phẳng)</option>
                    <option value={2}>2 slot (4 giờ - Giặt hấp, khử khuẩn kỹ lưỡng)</option>
                    <option value={3}>3 slot (6 giờ - Xử lý đặc biệt cho cổ phục & áo dài cao cấp)</option>
                  </select>
                </div>

                <div style={{
                  marginTop: 18,
                  padding: '14px 18px',
                  background: '#fdf2f4',
                  borderRadius: 8,
                  border: '1px solid #f9d2d9',
                  fontSize: 13,
                  color: '#832738',
                  lineHeight: 1.6,
                }}>
                  💡 <strong>Ví dụ hoạt động:</strong> Đơn thuê 07:00 - 11:00 với 1 slot turnaround (2 giờ) sẽ tự động khóa trang phục đến 13:00 (lịch CLEANING: 11:00 - 13:00). Khách tiếp theo chỉ có thể đặt từ 13:00 trở đi. Nếu đơn kết thúc vào cuối ngày trước ngày nghỉ của shop, thời gian chuẩn bị sẽ tự động chuyển tiếp sang đầu ngày làm việc tiếp theo lúc 07:00.
                </div>
              </div>

              {/* Pickup location settings card */}
              <div style={{
                background: '#ffffff',
                border: '1px solid #e5e7eb',
                borderRadius: 12,
                padding: '24px',
                boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
              }}>
                <h4 style={{ margin: '0 0 12px 0', fontSize: 17, fontWeight: 700, color: '#1f2937' }}>
                  Địa điểm nhận và trả trang phục
                </h4>
                <label className="provider-service-pickup-toggle" style={{ display: 'flex', alignItems: 'flex-start', gap: 12, cursor: 'pointer', marginBottom: 16 }}>
                  <input
                    type="checkbox"
                    checked={useBusinessAddressForPickup}
                    onChange={(e) => setUseBusinessAddressForPickup(e.target.checked)}
                    style={{ marginTop: 4 }}
                  />
                  <span>
                    <strong style={{ display: 'block', color: '#111827' }}>Dùng địa chỉ kinh doanh cho nhận và trả áo dài</strong>
                    <span style={{ fontSize: 13, color: '#6b7280' }}>Chỉ tắt lựa chọn này nếu điểm giao nhận nằm ở kho hoặc chi nhánh khác với cửa hàng chính.</span>
                  </span>
                </label>

                {!useBusinessAddressForPickup && (
                  <PhotographyLocationPicker
                    compact
                    value={pickupLatitude !== '' && pickupLongitude !== '' ? { address: pickupAddressLine, latitude: Number(pickupLatitude), longitude: Number(pickupLongitude) } : null}
                    onSelect={(location) => {
                      setPickupAddressLine(location.address);
                      setPickupLatitude(location.latitude.toString());
                      setPickupLongitude(location.longitude.toString());
                    }}
                    title="Điểm nhận và trả áo dài riêng"
                    hint="Tìm địa chỉ hoặc kéo pin trên bản đồ để khách hàng biết nơi đến nhận và trả đồ."
                  />
                )}
              </div>
            </div>
          </section>}

          {profileSection === 'policy' && <section className="provider-service-panel" role="tabpanel">
            {hasAodaiCapability && hasPhotographyCapability && (
              <div
                role="tablist"
                aria-label="Phân loại chính sách theo dịch vụ"
                style={{
                  display: 'flex',
                  gap: '10px',
                  padding: '6px',
                  background: '#faf6f0',
                  border: '1px solid #e7dfd5',
                  borderRadius: '12px',
                  marginBottom: '20px',
                  flexWrap: 'wrap',
                }}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePolicyTab === 'aodai'}
                  onClick={() => setPolicyRoleTab('aodai')}
                  style={{
                    flex: '1 1 220px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    padding: '10px 16px',
                    borderRadius: '9px',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '13.5px',
                    fontWeight: 700,
                    background: activePolicyTab === 'aodai' ? '#460d1d' : 'transparent',
                    color: activePolicyTab === 'aodai' ? '#ffffff' : '#5c4b51',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <Shirt size={16} />
                  <span>Hợp đồng &amp; Chính sách Thuê Áo dài</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activePolicyTab === 'photography'}
                  onClick={() => setPolicyRoleTab('photography')}
                  style={{
                    flex: '1 1 220px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    padding: '10px 16px',
                    borderRadius: '9px',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '13.5px',
                    fontWeight: 700,
                    background: activePolicyTab === 'photography' ? '#460d1d' : 'transparent',
                    color: activePolicyTab === 'photography' ? '#ffffff' : '#5c4b51',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <FileText size={16} />
                  <span>Chính sách Dịch vụ Chụp ảnh</span>
                </button>
              </div>
            )}

            {/* Photography policy section — only shown for Photography capability */}
            {hasPhotographyCapability && activePolicyTab === 'photography' && (
              <>
                <div className="provider-service-panel-heading">
                  <h3>Chính sách hủy dịch vụ Chụp ảnh (Photography)</h3>
                  <p>Thiết lập từng mốc hủy và tỷ lệ hoàn cọc áp dụng riêng cho lịch hẹn Chụp ảnh.</p>
                </div>
                <div className="provider-policy-builder">
                  <div className="provider-policy-builder-header">
                    <div><strong>Mốc hoàn tiền chụp ảnh</strong><span>Nhập số ngày trước lịch hẹn và phần trăm hoàn trên khoản thanh toán tương ứng.</span></div>
                    <div className="provider-policy-builder-actions">
                      <button type="button" className="provider-policy-secondary-action" onClick={() => setCancellationRefundRules([{ noticeDays: 7, refundPercent: 100 }, { noticeDays: 3, refundPercent: 50 }, { noticeDays: 0, refundPercent: 0 }])}>Dùng mẫu phổ biến</button>
                      <button type="button" className="provider-policy-primary-action" onClick={() => setCancellationRefundRules((rules) => [...rules, { noticeDays: 0, refundPercent: 0 }])}><Plus size={15} /> Thêm mốc</button>
                    </div>
                  </div>
                  {cancellationRefundRules.length === 0 ? <div className="provider-policy-empty"><strong>Chưa có mốc hoàn tiền cho dịch vụ chụp ảnh.</strong><span>Thêm mốc theo chính sách dịch vụ của cửa hàng.</span></div> : <div className="provider-policy-rules">
                    <div className="provider-policy-rule-labels"><span>Hủy trước lịch</span><span>Tỷ lệ hoàn tiền</span><span /></div>
                    {cancellationRefundRules.map((rule, index) => <div className="provider-policy-rule" key={index}>
                      <label><input type="number" min="0" max="365" step="1" value={rule.noticeDays} onChange={(event) => setCancellationRefundRules((rules) => rules.map((item, itemIndex) => itemIndex === index ? { ...item, noticeDays: Number(event.target.value) } : item))} /><span>ngày</span></label>
                      <label><input type="number" min="0" max="100" step="1" value={rule.refundPercent} onChange={(event) => setCancellationRefundRules((rules) => rules.map((item, itemIndex) => itemIndex === index ? { ...item, refundPercent: Number(event.target.value) } : item))} /><span>% hoàn</span></label>
                      <button type="button" className="provider-policy-remove" onClick={() => setCancellationRefundRules((rules) => rules.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Xóa mốc hủy ${rule.noticeDays} ngày`}><Trash2 size={16} /></button>
                    </div>)}
                  </div>}
                </div>
                <div className="provider-service-field provider-policy-notes">
                  <label htmlFor="provider-cancellation-notes">Ghi chú hủy lịch chụp ảnh (không bắt buộc)</label>
                  <textarea id="provider-cancellation-notes" value={cancellationAdditionalNotes} onChange={(e) => setCancellationAdditionalNotes(e.target.value)} placeholder="Ví dụ: Khách cần báo trước để bảo lưu tiền cọc cho lần chụp sau." />
                </div>
                <div className="provider-service-policy-preview"><strong>Xem trước chính sách hủy chụp ảnh:</strong><p>{cancellationPolicySummary || 'Chưa thiết lập chính sách hủy lịch chụp ảnh.'}</p></div>
                <ProviderPhotographyPolicyForm />
                <ProviderContractStatusCard scope="PHOTOGRAPHY" />
                <ProviderThresholdSettingsCard />
              </>
            )}

            {/* Ao Dai Rental policy & Contracts V2 section — only shown for Ao Dai Rental capability */}
            {hasAodaiCapability && activePolicyTab === 'aodai' && (
              <>
                <div style={{ padding: '18px 22px', borderRadius: 14, border: '1px solid #e7dfd5', background: '#fdfbf7', marginBottom: 20 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                    <FileText size={20} style={{ color: '#8b263e' }} />
                    <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#2b181c' }}>
                      Chính sách Hủy thuê &amp; Hoàn tiền cọc Áo dài (Contracts V2)
                    </h3>
                  </div>
                  <p style={{ fontSize: 13, color: '#665', lineHeight: 1.6, margin: 0 }}>
                    Đối với dịch vụ Thuê Áo dài, chính sách hủy đơn và hoàn tiền cọc được quản lý tập trung và kiểm duyệt pháp lý thông qua <strong>Hợp đồng điện tử (Contracts V2)</strong> ở biểu mẫu bên dưới.
                    Nội dung sau khi được Ban Quản trị phê duyệt sẽ được đồng bộ nhất quán hiển thị trên trang gian hàng, màn hình đặt thuê và hợp đồng giao kết với khách hàng.
                  </p>
                </div>
                <ProviderPolicyForm />
                <ProviderContractStatusCard />
                <ProviderThresholdSettingsCard />
              </>
            )}
          </section>}

          <div className="provider-service-savebar">
            <div className={`provider-service-savebar-copy${profileHasUnsavedChanges ? ' is-dirty' : ''}`}>
              <CheckCircle size={17} /> {profileHasUnsavedChanges ? 'Bạn có thay đổi chưa được lưu.' : 'Thông tin đang được đồng bộ.'}
            </div>
            <button type="submit" disabled={isSavingProfile}>
              <Save size={16} /> {isSavingProfile ? 'Đang lưu…' : 'Lưu thay đổi'}
            </button>
          </div>
        </form>
      )}
    </main>
  );
}
