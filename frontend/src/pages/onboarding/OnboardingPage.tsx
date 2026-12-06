import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { httpClient } from '../../services/httpClient';
import { 
  GraduationCap, 
  Heart, 
  Sparkles, 
  PartyPopper,
  ArrowRight,
  ArrowLeft,
  Info
} from 'lucide-react';
import { ROUTES } from '../../config/routes';
import { useAuth } from '../../features/auth/hooks/useAuth';
import { useToast } from '../../components/feedback/Toast';

// Import images
import traditionalImg from '../../assets/images/onboarding_traditional.webp';
import modernImg from '../../assets/images/onboarding_modern.webp';
import edgyImg from '../../assets/images/onboarding_edgy.webp';

type StylePreference = 'traditional' | 'modern' | 'edgy';
type MaterialPreference = 'SILK' | 'VELVET' | 'BROCADE' | 'ORGANZA' | 'LINEN';
type OccasionPreference = 'graduation' | 'wedding' | 'festival' | 'event';

interface Step1Data {
  styles: StylePreference[];
}

interface Step2Data {
  colorTone: 'pastel' | 'red_gold' | 'dark' | 'colorful' | null;
  size: 'S' | 'M' | 'L' | 'XL' | 'XXL' | null;
  height: string;
  weight: string;
  chest: string;
  waist: string;
  hip: string;
  shoulder: string;
  bicep: string;
  fitPreference: 'SLIM' | 'REGULAR' | 'COMFORT' | null;
  materials: MaterialPreference[];
}

interface Step3Data {
  purposes: OccasionPreference[];
}

interface OnboardingPreferences {
  preferredAoDaiStyles?: unknown[];
  favoriteColors?: unknown[];
  preferredMaterials?: unknown[];
  preferredOccasions?: unknown[];
  sizeInfo?: {
    preferredSize?: unknown;
    height?: unknown;
    weight?: unknown;
    chest?: unknown;
    waist?: unknown;
    hip?: unknown;
    shoulder?: unknown;
    bicep?: unknown;
    fitPreference?: unknown;
  };
}

interface CurrentUserResponse {
  preferences?: OnboardingPreferences;
}

interface OnboardingUpdatePayload {
  hasCompletedOnboarding: true;
  preferences?: {
    preferredOccasions: string[];
    favoriteColors: string[];
    preferredMaterials: MaterialPreference[];
    preferredAoDaiStyles: string[];
    sizeInfo: {
      preferredSize: Step2Data['size'];
      height: number | null;
      weight: number | null;
      chest: number | null;
      waist: number | null;
      hip: number | null;
      shoulder: number | null;
      bicep: number | null;
      fitPreference: Step2Data['fitPreference'];
    };
    preferredLocations: string[];
  };
}

export const OnboardingPage: React.FC = () => {
  const navigate = useNavigate();
  const { updatePreferences } = useAuth();
  const toast = useToast();
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [step1, setStep1] = useState<Step1Data>({ styles: [] });
  const [step2, setStep2] = useState<Step2Data>({
    colorTone: null, size: null, height: '', weight: '', chest: '', waist: '', hip: '', shoulder: '', bicep: '', fitPreference: null, materials: [],
  });
  const [step3, setStep3] = useState<Step3Data>({ purposes: [] });

  const [submitting, setSubmitting] = useState(false);
  const [activeTooltip, setActiveTooltip] = useState<string | null>(null);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isProfileLoading, setIsProfileLoading] = useState(true);
  const [profileLoadError, setProfileLoadError] = useState<string | null>(null);
  const [profileReloadKey, setProfileReloadKey] = useState(0);

  // Nếu người dùng đã có sở thích -> nạp lại để CHỈNH SỬA (không bắt làm lại từ đầu)
  useEffect(() => {
    let active = true;
    setIsProfileLoading(true);
    setProfileLoadError(null);
    httpClient.get<CurrentUserResponse>('/users/me').then((me) => {
      if (!active) return;
      const p = me?.preferences;
      const hasData = p && (p.preferredAoDaiStyles?.length || p.favoriteColors?.length || p.preferredMaterials?.length || p.sizeInfo || p.preferredOccasions?.length);
      if (!hasData) return;
      setIsEditing(true);
      setStep1({
        styles: (p.preferredAoDaiStyles || []).map((value: unknown) =>
          String(value).toLowerCase() as StylePreference,
        ),
      });
      setStep2({
        colorTone: (p.favoriteColors?.[0] ? String(p.favoriteColors[0]).toLowerCase() : null) as Step2Data['colorTone'],
        size: (p.sizeInfo?.preferredSize ?? null) as Step2Data['size'],
        height: p.sizeInfo?.height != null ? String(p.sizeInfo.height) : '',
        weight: p.sizeInfo?.weight != null ? String(p.sizeInfo.weight) : '',
        chest: p.sizeInfo?.chest != null ? String(p.sizeInfo.chest) : '',
        waist: p.sizeInfo?.waist != null ? String(p.sizeInfo.waist) : '',
        hip: p.sizeInfo?.hip != null ? String(p.sizeInfo.hip) : '',
        shoulder: p.sizeInfo?.shoulder != null ? String(p.sizeInfo.shoulder) : '',
        bicep: p.sizeInfo?.bicep != null ? String(p.sizeInfo.bicep) : '',
        fitPreference: ['SLIM', 'REGULAR', 'COMFORT'].includes(String(p.sizeInfo?.fitPreference)) ? p.sizeInfo?.fitPreference as Step2Data['fitPreference'] : null,
        materials: (p.preferredMaterials || []).map((value: unknown) =>
          String(value).toUpperCase() as MaterialPreference,
        ),
      });
      setStep3({
        purposes: (p.preferredOccasions || []).map((value: unknown) =>
          String(value).toLowerCase() as OccasionPreference,
        ),
      });
    }).catch(() => {
      if (active) setProfileLoadError('Không tải được hồ sơ đã lưu. Dữ liệu chưa bị xóa; hãy tải lại trước khi chỉnh sửa.');
    }).finally(() => {
      if (active) setIsProfileLoading(false);
    });
    return () => { active = false; };
  }, [profileReloadKey]);

  const canProceed =
    (step === 1 && step1.styles.length > 0) ||
    (step === 2 && step2.size !== null) ||
    (step === 3 && step3.purposes.length > 0);

  const savePreferences = async (isSkipped = false) => {
    if (isProfileLoading || profileLoadError) {
      setErrorMsg('Cần tải xong hồ sơ đã lưu trước khi cập nhật để tránh ghi đè số đo.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (!isSkipped) {
        for (const key of ['height', 'weight', 'chest', 'waist', 'hip', 'shoulder', 'bicep'] as const) {
          if (step2[key] && (!Number.isFinite(Number(step2[key])) || Number(step2[key]) <= 0 || Number(step2[key]) > (key === 'weight' ? 1000 : 300))) throw new Error('Invalid measurements');
        }
      }
      const payload: OnboardingUpdatePayload = {
        hasCompletedOnboarding: true,
      };
      
      if (!isSkipped) {
        payload.preferences = {
          preferredOccasions: step3.purposes.map((purpose) => purpose.toUpperCase()),
          favoriteColors: step2.colorTone ? [step2.colorTone.toUpperCase()] : [],
          preferredMaterials: step2.materials,
          preferredAoDaiStyles: step1.styles.map((style) => style.toUpperCase()),
          sizeInfo: {
            preferredSize: step2.size || null,
            height: step2.height ? Number(step2.height) : null,
            weight: step2.weight ? Number(step2.weight) : null,
            chest: step2.chest ? Number(step2.chest) : null,
            waist: step2.waist ? Number(step2.waist) : null,
            hip: step2.hip ? Number(step2.hip) : null,
            shoulder: step2.shoulder ? Number(step2.shoulder) : null,
            bicep: step2.bicep ? Number(step2.bicep) : null,
            fitPreference: step2.fitPreference,
          },
          preferredLocations: []
        };
      }

      await updatePreferences(payload);
      setSubmitting(false);
      toast.success(
        isEditing
          ? 'Đã cập nhật sở thích & số đo cá nhân!'
          : 'Khảo sát hoàn tất! Đang chuyển đến danh mục Áo Dài dành riêng cho bạn...',
      );
      navigate(ROUTES.RENTALS);
    } catch (err) {
      console.error('Failed to save onboarding preferences:', err);
      setErrorMsg(err instanceof Error && err.message === 'Invalid measurements'
        ? 'Số đo chưa hợp lệ. Hãy nhập số dương; số đo chiều dài không quá 300 cm, cân nặng không quá 1000 kg.'
        : 'Không thể lưu thông tin. Vui lòng kiểm tra kết nối mạng và thử lại.');
      setSubmitting(false);
    }
  };

  const handleNext = () => {
    if (step < 3) {
      setStep((p) => (p + 1) as 1|2|3);
    } else {
      savePreferences(false);
    }
  };

  const handleBack = () => { if (step > 1) setStep((p) => (p - 1) as 1|2|3); };
  const handleSkip = () => { savePreferences(true); };

  const selectedCardStyle = (isSelected: boolean): React.CSSProperties => ({
    border: isSelected ? '2px solid var(--color-primary)' : '1px solid var(--color-light-border)',
    backgroundColor: isSelected ? 'var(--color-light-bg)' : 'white',
    boxShadow: isSelected ? '0 8px 24px rgba(161,30,34,0.08)' : 'var(--shadow-sm)',
  });

  const toggleValue = <T extends string>(values: T[], value: T): T[] =>
    values.includes(value)
      ? values.filter((existing) => existing !== value)
      : [...values, value];

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: 'var(--color-light-bg)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '40px 20px',
      fontFamily: 'var(--font-body)',
      boxSizing: 'border-box',
    }}>
      <div style={{
        position: 'relative',
        width: '100%',
        maxWidth: '880px',
        backgroundColor: 'white',
        borderRadius: 'var(--radius-lg)',
        border: '1px solid var(--color-light-border)',
        boxShadow: 'var(--shadow-lg)',
        padding: '48px',
        minHeight: '620px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        overflow: 'visible',
      }}>
        
        {/* Watermark */}
        <div style={{ position: 'absolute', top: 0, right: 0, width: '220px', height: '220px', opacity: 0.08, pointerEvents: 'none', color: 'var(--color-primary)' }}>
          <svg viewBox="0 0 100 100" fill="currentColor" style={{ width: '100%', height: '100%' }}>
            <path d="M50 0 L60 40 L100 50 L60 60 L50 100 L40 60 L0 50 L40 40 Z" />
            <circle cx="50" cy="50" r="10" fill="none" stroke="currentColor" strokeWidth="2" />
          </svg>
        </div>

        <div>
          {/* Header */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px' }}>
            <h1 style={{ fontFamily: 'var(--font-header)', fontSize: '28px', fontWeight: 700, color: 'var(--color-primary)', margin: 0 }}>Silk & Stone</h1>
            <span style={{ fontSize: '13px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.1em' }}>BƯỚC {step} / 3</span>
          </div>

          {/* Progress Bar */}
          <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '40px', padding: '0 4px' }}>
            <div style={{ position: 'absolute', left: 0, right: 0, top: '50%', height: '2px', backgroundColor: 'var(--color-light-border)', transform: 'translateY(-50%)', zIndex: 1 }} />
            <div style={{ position: 'absolute', left: 0, top: '50%', height: '2px', backgroundColor: 'var(--color-primary)', transform: 'translateY(-50%)', transition: 'width 0.3s ease', zIndex: 1, width: `${((step - 1) / 2) * 100}%` }} />
            {[1, 2, 3].map((s) => {
              const isActive = s === step;
              const isCompleted = s < step;
              return (
                <button key={s} onClick={() => setStep(s as 1|2|3)} style={{
                  position: 'relative', width: '14px', height: '14px', borderRadius: '50%', cursor: 'pointer', zIndex: 2,
                  backgroundColor: isActive || isCompleted ? 'var(--color-primary)' : 'var(--color-light-border)',
                  border: isActive || isCompleted ? '2px solid var(--color-primary)' : '2px solid white',
                  boxShadow: isActive ? '0 0 0 3px rgba(161,30,34,0.15)' : 'none',
                  padding: 0, transition: 'all 0.3s ease',
                }}>
                  {isCompleted && <span style={{ position: 'absolute', top: '3px', left: '3px', width: '4px', height: '4px', borderRadius: '50%', backgroundColor: 'white' }} />}
                </button>
              );
            })}
          </div>

          {/* Step 1 */}
          {step === 1 && (
            <div>
              <h2 style={{ fontFamily: 'var(--font-header)', fontSize: '32px', fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 32px 0' }}>Chọn trường phái Áo Dài yêu thích</h2>
              <p style={{ margin: '-22px 0 24px', color: 'var(--color-text-secondary)', fontSize: '13px' }}>Bạn có thể chọn nhiều phong cách.</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '24px' }}>
                {[
                  { key: 'traditional', img: traditionalImg, label: 'Truyền Thống' },
                  { key: 'modern', img: modernImg, label: 'Cách Tân' },
                  { key: 'edgy', img: edgyImg, label: 'Phá Cách' },
                ].map((item) => (
                  <div key={item.key} onClick={() => setStep1((previous) => ({
                    styles: toggleValue(previous.styles, item.key as StylePreference),
                  }))} style={{
                    cursor: 'pointer', borderRadius: 'var(--radius-md)', overflow: 'hidden', display: 'flex', flexDirection: 'column',
                    transition: 'var(--transition-smooth)', ...selectedCardStyle(step1.styles.includes(item.key as StylePreference)),
                  }}>
                    <div style={{ height: '260px', overflow: 'hidden', backgroundColor: 'var(--color-light-bg)' }}>
                      <img src={item.img} alt={item.label} style={{ width: '100%', height: '100%', objectFit: 'cover', transition: 'transform 0.5s ease' }} />
                    </div>
                    <div style={{ padding: '16px 12px', textAlign: 'center', fontWeight: 700, fontSize: '13px', letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--color-text-primary)', borderTop: '1px solid var(--color-light-border)' }}>
                      {item.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Step 2 */}
          {step === 2 && (
            <div>
              {isProfileLoading && <p style={{ padding: '10px 12px', borderRadius: '8px', background: '#FFF7ED', color: '#7C2D12', fontSize: '13px' }}>Đang tải số đo đã lưu từ hồ sơ…</p>}
              {profileLoadError && (
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#FEF2F2', color: '#991B1B', fontSize: '13px', marginBottom: '14px' }}>
                  <div>{profileLoadError}</div>
                  <button type="button" onClick={() => setProfileReloadKey((key) => key + 1)} style={{ marginTop: '8px', border: 0, padding: 0, background: 'transparent', color: '#8E1B2E', fontWeight: 700, cursor: 'pointer', textDecoration: 'underline' }}>Tải lại số đo hồ sơ</button>
                </div>
              )}
              <h2 style={{ fontFamily: 'var(--font-header)', fontSize: '32px', fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 32px 0' }}>Chọn tone màu sắc ưa thích</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '16px', marginBottom: '40px' }}>
                {[
                  { key: 'pastel', color: '#FCE7F3', label: 'Pastel nhẹ nhàng', tooltip: 'Bao gồm: Trắng, Hồng, Vàng/Kem' },
                  { key: 'red_gold', color: '#DC2626', label: 'Đỏ/Vàng lễ hội', tooltip: 'Bao gồm: Đỏ, Vàng/Kem, Vàng' },
                  { key: 'dark', color: '#1F2937', label: 'Tone trầm sang trọng', tooltip: 'Bao gồm: Đen, Xám, Nâu, Xanh dương' },
                  { key: 'colorful', color: 'linear-gradient(135deg, #10B981 0%, #F59E0B 100%)', label: 'Hoa văn sặc sỡ', tooltip: 'Bao gồm: Vàng, Xanh lá, Hồng, Xanh dương, Đỏ' },
                ].map((c) => (
                  <div key={c.key} onClick={() => setStep2(p => ({ ...p, colorTone: c.key as Step2Data['colorTone'] }))} style={{
                    cursor: 'pointer', padding: '18px', borderRadius: 'var(--radius-md)', display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center',
                    transition: 'var(--transition-smooth)', position: 'relative', ...selectedCardStyle(step2.colorTone === c.key),
                  }}>
                    {/* Info Icon with detailed color list tooltip */}
                    <div 
                      style={{
                        position: 'absolute',
                        top: '8px',
                        right: '8px',
                        color: 'var(--color-text-secondary)',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: activeTooltip === c.key ? 1 : 0.6,
                        transition: 'opacity 0.2s',
                        zIndex: 5,
                      }}
                      onMouseEnter={() => setActiveTooltip(c.key)}
                      onMouseLeave={() => setActiveTooltip(null)}
                    >
                      <Info size={14} />

                      {/* Custom Tooltip Card */}
                      {activeTooltip === c.key && (
                        <div style={{
                          position: 'absolute',
                          bottom: 'calc(100% + 8px)',
                          left: '50%',
                          transform: 'translateX(-50%)',
                          backgroundColor: '#1E293B',
                          color: '#F8FAFC',
                          padding: '8px 12px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: 500,
                          lineHeight: '1.4',
                          whiteSpace: 'nowrap',
                          boxShadow: '0 4px 12px rgba(15, 23, 42, 0.15)',
                          zIndex: 100,
                          pointerEvents: 'none',
                          border: '1px solid #334155',
                        }}>
                          {c.tooltip}
                          {/* Triangle arrow pointing down */}
                          <div style={{
                            position: 'absolute',
                            top: '100%',
                            left: '50%',
                            transform: 'translateX(-50%)',
                            borderWidth: '5px',
                            borderStyle: 'solid',
                            borderColor: '#1E293B transparent transparent transparent',
                          }} />
                        </div>
                      )}
                    </div>

                    <div style={{ width: '36px', height: '36px', borderRadius: '8px', marginBottom: '10px', border: '1px solid var(--color-light-border)', background: c.color }} />
                    <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{c.label}</span>
                  </div>
                ))}
              </div>

              <h3 style={{ fontFamily: 'var(--font-header)', fontSize: '24px', fontWeight: 700, margin: '28px 0 8px' }}>Chất liệu yêu thích</h3>
              <p style={{ margin: '0 0 14px', color: 'var(--color-text-secondary)', fontSize: '12px' }}>Không bắt buộc. Bạn có thể chọn nhiều chất liệu hoặc để trống nếu chưa có ưu tiên.</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '28px' }}>
                {([
                  ['SILK', 'Lụa'],
                  ['VELVET', 'Nhung'],
                  ['BROCADE', 'Gấm'],
                  ['ORGANZA', 'Organza'],
                  ['LINEN', 'Linen'],
                ] as Array<[MaterialPreference, string]>).map(([value, label]) => {
                  const selected = step2.materials.includes(value);
                  return (
                    <button
                      type="button"
                      key={value}
                      onClick={() => setStep2((previous) => ({
                        ...previous,
                        materials: toggleValue(previous.materials, value),
                      }))}
                      style={{
                        padding: '9px 16px', borderRadius: '999px', cursor: 'pointer', fontWeight: 700, fontSize: '12px',
                        border: selected ? '2px solid var(--color-primary)' : '1px solid var(--color-light-border)',
                        backgroundColor: selected ? 'var(--color-light-bg)' : 'white',
                        color: selected ? 'var(--color-primary)' : 'var(--color-text-primary)',
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <h3 style={{ fontFamily: 'var(--font-header)', fontSize: '24px', fontWeight: 700, margin: '32px 0 16px 0' }}>Kích thước & Số đo</h3>
              <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.1em', display: 'block', marginBottom: '12px' }}>Size thường mặc (tham khảo)</span>
              <div style={{ display: 'flex', gap: '12px', marginBottom: '32px' }}>
                {(['S', 'M', 'L', 'XL', 'XXL'] as const).map((sz) => (
                  <button key={sz} onClick={() => setStep2(p => ({ ...p, size: sz }))} style={{
                    width: '48px', height: '40px', borderRadius: '8px', fontWeight: 700, fontSize: '14px', cursor: 'pointer', transition: 'var(--transition-smooth)',
                    border: step2.size === sz ? '2px solid var(--color-primary)' : '1px solid var(--color-light-border)',
                    backgroundColor: step2.size === sz ? 'var(--color-light-bg)' : 'white',
                    color: step2.size === sz ? 'var(--color-primary)' : 'var(--color-text-primary)',
                  }}>{sz}</button>
                ))}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '20px', borderTop: '1px solid var(--color-light-border)', paddingTop: '24px' }}>
                {[
                  { label: 'Chiều cao (cm)', key: 'height' as const },
                  { label: 'Cân nặng (kg)', key: 'weight' as const },
                  { label: 'Vòng ngực (cm)', key: 'chest' as const },
                  { label: 'Vòng eo (cm)', key: 'waist' as const },
                  { label: 'Vòng mông (cm)', key: 'hip' as const },
                  { label: 'Ngang vai (cm)', key: 'shoulder' as const },
                  { label: 'Vòng bắp tay (cm)', key: 'bicep' as const },
                ].map((m) => (
                  <div key={m.key} style={{ display: 'flex', flexDirection: 'column' }}>
                    <label style={{ fontSize: '10px', fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>{m.label}</label>
                    <input type="number" value={step2[m.key]} onChange={(e) => setStep2(p => ({ ...p, [m.key]: e.target.value }))}
                      style={{ width: '100%', textAlign: 'center', border: 'none', borderBottom: '1px solid var(--color-light-border)', padding: '6px 0', fontSize: '15px', fontWeight: 600, color: 'var(--color-text-primary)', background: 'transparent', outline: 'none' }} />
                  </div>
                ))}
              </div>

              <label style={{ display: 'block', marginTop: '20px' }}>Sở thích mặc
                <select aria-label="Sở thích mặc" value={step2.fitPreference ?? ''} onChange={e => setStep2(p => ({ ...p, fitPreference: (e.target.value || null) as Step2Data['fitPreference'] }))}>
                  <option value="">Chưa chọn</option><option value="SLIM">Ôm</option><option value="REGULAR">Vừa</option><option value="COMFORT">Thoải mái</option>
                </select>
              </label>
              <p style={{ fontSize: '13px', lineHeight: 1.6 }}>Các số đo cơ thể là tùy chọn. Hệ thống không suy đoán chúng từ chiều cao/cân nặng; size được đối chiếu theo bảng riêng của từng mẫu áo.</p>
              <details><summary>Hướng dẫn đo cơ thể</summary><p>Dùng thước dây đo cả vòng ngực tại phần nở nhất, eo tại phần nhỏ nhất, mông tại phần nở nhất và bắp tay tại phần rộng nhất. Ngang vai đo từ mỏm vai này sang mỏm vai kia. Giữ thước ngang, không siết và không tự cộng độ rộng.</p></details>
            </div>
          )}

          {/* Step 3 */}
          {step === 3 && (
            <div>
              <h2 style={{ fontFamily: 'var(--font-header)', fontSize: '32px', fontWeight: 700, color: 'var(--color-text-primary)', margin: '0 0 32px 0' }}>Mục đích thuê & Cá nhân hóa</h2>
              <p style={{ margin: '-22px 0 24px', color: 'var(--color-text-secondary)', fontSize: '13px' }}>Chọn một hoặc nhiều dịp bạn thường quan tâm.</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '16px', marginBottom: '32px' }}>
                {[
                  { key: 'graduation', icon: <GraduationCap size={20} />, label: 'Chụp ảnh kỷ yếu' },
                  { key: 'wedding', icon: <Heart size={20} />, label: 'Dự đám cưới' },
                  { key: 'festival', icon: <PartyPopper size={20} />, label: 'Lễ hội truyền thống' },
                  { key: 'event', icon: <Sparkles size={20} />, label: 'Biểu diễn/Sự kiện' },
                ].map((p) => (
                  <div key={p.key} onClick={() => setStep3((previous) => ({
                    purposes: toggleValue(previous.purposes, p.key as OccasionPreference),
                  }))} style={{
                    cursor: 'pointer', padding: '20px', borderRadius: 'var(--radius-md)', display: 'flex', alignItems: 'center', gap: '16px',
                    transition: 'var(--transition-smooth)', ...selectedCardStyle(step3.purposes.includes(p.key as OccasionPreference)),
                  }}>
                    <div style={{ padding: '10px', backgroundColor: 'var(--color-light-bg)', color: 'var(--color-primary)', borderRadius: '8px', border: '1px solid var(--color-light-border)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{p.icon}</div>
                    <span style={{ fontWeight: 600, color: 'var(--color-text-primary)', fontSize: '14px' }}>{p.label}</span>
                  </div>
                ))}
              </div>

            </div>
          )}
        </div>

        {errorMsg && (
          <div style={{ color: '#E53E3E', fontSize: '13px', fontWeight: 600, marginBottom: '16px', backgroundColor: '#FFF5F5', padding: '10px 14px', borderRadius: '6px', border: '1px solid #FED7D7' }}>
            {errorMsg}
          </div>
        )}

        {/* Footer Actions */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--color-light-border)', paddingTop: '32px', marginTop: 'auto' }}>
          <div>
            {step > 1 && (
              <button onClick={handleBack} style={{
                padding: '10px 24px', border: '1px solid var(--color-text-secondary)', background: 'transparent', color: 'var(--color-text-primary)',
                fontWeight: 700, fontSize: '12px', textTransform: 'uppercase', letterSpacing: '0.08em', borderRadius: '4px', cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: '8px', transition: 'var(--transition-smooth)',
              }}>
                <ArrowLeft size={16} /> Trở lại
              </button>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
            <button onClick={handleSkip} disabled={submitting} style={{
              background: 'transparent', border: 'none', color: 'var(--color-text-secondary)', fontWeight: 700, fontSize: '12px',
              textTransform: 'uppercase', letterSpacing: '0.08em', cursor: 'pointer',
              opacity: submitting ? 0.5 : 1,
            }}>Bỏ qua</button>
            <button onClick={handleNext} disabled={submitting || !canProceed} style={{
              padding: '12px 28px', backgroundColor: canProceed ? 'var(--color-primary)' : '#CBD5E1', color: canProceed ? 'white' : '#94A3B8', border: 'none', fontWeight: 700, fontSize: '12px',
              textTransform: 'uppercase', letterSpacing: '0.1em', borderRadius: '4px', cursor: canProceed ? 'pointer' : 'not-allowed',
              boxShadow: canProceed ? '0 4px 12px rgba(161,30,34,0.15)' : 'none', display: 'flex', alignItems: 'center', gap: '8px', transition: 'var(--transition-smooth)',
              opacity: submitting ? 0.8 : 1,
            }}>
              {step === 3 ? (submitting ? 'Đang lưu...' : 'Hoàn tất') : 'Tiếp tục'} <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default OnboardingPage;
