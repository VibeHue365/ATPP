import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { EyeOff, ExternalLink, Heart, Sparkles, Store } from 'lucide-react';
import { useAuth } from '../../../auth/hooks/useAuth';
import { useToast } from '../../../../components/feedback/Toast';
import { httpClient } from '../../../../services/httpClient';
import { getFirstMediaUrl } from '../../../../shared/media/mediaUrl';
import { ROUTES } from '../../../../config/routes';

type FavoriteTab = 'aodai' | 'photographer' | 'shop';

interface FavoriteProduct {
  _id: string;
  targetType: string;
  missing?: boolean;
  name?: string;
  images?: string[];
  basePrice?: number;
  materials?: string[];
  isPublic?: boolean;
}

interface FavoriteProvider {
  _id: string;
  targetType: string;
  missing?: boolean;
  businessName?: string;
  capabilities?: string[];
  media?: { coverUrl?: string; logoUrl?: string; images?: string[] } | null;
  city?: string | null;
  isPublic?: boolean;
}

interface FavoritesResponse {
  products: FavoriteProduct[];
  providers: FavoriteProvider[];
}

const tabButtonStyle = (active: boolean): React.CSSProperties => ({
  padding: '6px 14px',
  borderRadius: '8px',
  border: active ? '1px solid #8E1B2E' : '1px solid #E5DFD5',
  backgroundColor: active ? '#FDF2F4' : '#FFFFFF',
  color: active ? '#8E1B2E' : '#574D4F',
  fontSize: '12px',
  fontWeight: 700,
  cursor: 'pointer',
});

const cardStyle = (clickable: boolean): React.CSSProperties => ({
  backgroundColor: '#FFFFFF',
  borderRadius: '12px',
  border: '1px solid #ECE5DB',
  overflow: 'hidden',
  cursor: clickable ? 'pointer' : 'default',
  transition: 'all 0.2s',
  boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
});

// Icons are display:block (Tailwind preflight), so centre them with auto margins, not text-align.
const emptyIconStyle: React.CSSProperties = { display: 'block', margin: '0 auto 8px' };

const HeartBadge: React.FC<{ onRemove: () => void; removing: boolean }> = ({ onRemove, removing }) => (
  <button
    type="button"
    aria-label="Bỏ khỏi danh sách yêu thích"
    title="Bỏ yêu thích"
    disabled={removing}
    onClick={(e) => {
      e.stopPropagation();
      onRemove();
    }}
    style={{
      position: 'absolute',
      top: '8px',
      right: '8px',
      backgroundColor: '#FFFFFF',
      border: 'none',
      borderRadius: '50%',
      padding: '6px',
      boxShadow: '0 2px 6px rgba(0,0,0,0.15)',
      display: 'flex',
      color: '#8E1B2E',
      cursor: removing ? 'wait' : 'pointer',
    }}
  >
    <Heart size={14} fill="currentColor" />
  </button>
);

const HiddenNotice: React.FC<{ text: string; onRemove: () => void; removing: boolean }> = ({ text, onRemove, removing }) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 700, color: '#92400E' }}>
      <EyeOff size={12} /> {text}
    </span>
    <button
      type="button"
      disabled={removing}
      onClick={(e) => {
        e.stopPropagation();
        onRemove();
      }}
      style={{
        border: '1px solid #E5DFD5',
        background: '#FFFFFF',
        color: '#8E1B2E',
        borderRadius: '6px',
        padding: '3px 8px',
        fontSize: '11px',
        fontWeight: 700,
        cursor: removing ? 'wait' : 'pointer',
      }}
    >
      Bỏ thích
    </button>
  </div>
);

const EmptyState: React.FC<{ icon: React.ReactNode; title: string; desc: string; action: string; onAction: () => void }> = ({
  icon,
  title,
  desc,
  action,
  onAction,
}) => (
  <div style={{ padding: '40px 20px', textAlign: 'center', backgroundColor: '#FCFAF7', borderRadius: '12px', border: '1px dashed #E2DACF' }}>
    {icon}
    <p style={{ margin: '0 0 6px 0', fontSize: '13.5px', fontWeight: 700, color: '#4A3F35' }}>{title}</p>
    <p style={{ margin: '0 0 16px 0', fontSize: '12px', color: '#8C827A' }}>{desc}</p>
    <button
      type="button"
      onClick={onAction}
      style={{
        padding: '8px 18px',
        backgroundColor: '#8E1B2E',
        color: '#FFFFFF',
        border: 'none',
        borderRadius: '8px',
        fontSize: '12.5px',
        fontWeight: 700,
        cursor: 'pointer',
      }}
    >
      {action}
    </button>
  </div>
);

export const ProfileFavoritesTab: React.FC = () => {
  const { user, toggleFavorite } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [favoriteType, setFavoriteType] = useState<FavoriteTab>('aodai');
  const [details, setDetails] = useState<FavoritesResponse>({ products: [], providers: [] });
  const [photographers, setPhotographers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Re-load whenever the saved favorites change (e.g. after "Bỏ thích").
  const favoritesKey = useMemo(
    () => (user?.favorites || []).map((f: any) => `${f.targetType}:${f.targetId}`).join('|'),
    [user?.favorites],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.allSettled([
      // Every favorite with its visibility, including products hidden for now (in review, paused).
      httpClient.get<FavoritesResponse>('/users/me/favorites'),
      // Richer photographer cards (cover photo, starting price) when the photographer is listed.
      httpClient.get<any>('/photographers?limit=48').then((res: any) => (Array.isArray(res) ? res : res?.data || [])),
    ])
      .then(([favRes, photoRes]) => {
        if (!active) return;
        if (favRes.status === 'fulfilled' && favRes.value) {
          setDetails({ products: favRes.value.products || [], providers: favRes.value.providers || [] });
        }
        if (photoRes.status === 'fulfilled') setPhotographers(photoRes.value);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [favoritesKey]);

  const isPhotographyProvider = (p: FavoriteProvider) =>
    (p.capabilities || []).includes('PHOTOGRAPHY') || (p.missing && String(p.targetType).toUpperCase() === 'PHOTOGRAPHER');

  const favoriteProducts = details.products;
  const favoritePhotographers = details.providers.filter(isPhotographyProvider);
  // Shops that only rent áo dài had no tab before, so they were counted but never shown.
  const favoriteShops = details.providers.filter((p) => !isPhotographyProvider(p));

  const findPhotographerCard = (providerId: string) =>
    photographers.find((p) => String(p.providerId ?? '') === providerId || String(p._id ?? p.id ?? '') === providerId);

  const removeFavorite = async (targetType: string, id: string) => {
    setRemovingId(id);
    try {
      const type = String(targetType).toUpperCase() as 'PRODUCT' | 'PHOTOGRAPHER' | 'PROVIDER';
      await toggleFavorite(type, id);
      toast.success('Đã bỏ khỏi danh sách yêu thích.');
    } catch {
      toast.error('Không thể cập nhật danh sách yêu thích.');
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="lume-dashboard-card" style={{ gap: '20px' }}>
      <div className="lume-dashboard-card-header" style={{ marginBottom: 0 }}>
        <h3 className="lume-dashboard-card-title">Danh sách yêu thích của bạn</h3>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" onClick={() => setFavoriteType('aodai')} style={tabButtonStyle(favoriteType === 'aodai')}>
            Áo dài ({favoriteProducts.length})
          </button>
          <button type="button" onClick={() => setFavoriteType('photographer')} style={tabButtonStyle(favoriteType === 'photographer')}>
            Nhiếp ảnh gia ({favoritePhotographers.length})
          </button>
          <button type="button" onClick={() => setFavoriteType('shop')} style={tabButtonStyle(favoriteType === 'shop')}>
            Cửa hàng ({favoriteShops.length})
          </button>
        </div>
      </div>

      {loading ? (
        <div style={{ padding: '40px', textAlign: 'center', color: '#8C827A', fontSize: '13px' }}>Đang tải danh sách yêu thích...</div>
      ) : favoriteType === 'aodai' ? (
        favoriteProducts.length === 0 ? (
          <EmptyState
            icon={<Heart size={32} color="#C4B7A6" style={emptyIconStyle} />}
            title="Chưa có áo dài nào trong danh sách yêu thích"
            desc="Bấm biểu tượng trái tim khi xem bộ sưu tập áo dài để lưu lại tại đây."
            action="Khám phá áo dài ngay"
            onAction={() => navigate('/rentals')}
          />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '16px' }}>
            {favoriteProducts.map((prod) => {
              const available = !prod.missing && prod.isPublic;
              return (
                <div key={prod._id} style={cardStyle(!!available)} onClick={() => available && navigate(`/rentals/${prod._id}`)}>
                  <div style={{ height: '220px', position: 'relative', overflow: 'hidden', backgroundColor: '#F5F2ED' }}>
                    {prod.images?.[0] && (
                      <img
                        src={getFirstMediaUrl(prod.images[0])}
                        alt={prod.name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover', filter: available ? 'none' : 'grayscale(0.6)', opacity: available ? 1 : 0.7 }}
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    )}
                    <HeartBadge
                      removing={removingId === prod._id}
                      onRemove={() => void removeFavorite(prod.targetType || 'PRODUCT', prod._id)}
                    />
                  </div>
                  <div style={{ padding: '12px' }}>
                    <h4 style={{ margin: '0 0 4px 0', fontSize: '13.5px', fontWeight: 750, color: '#231F20' }}>
                      {prod.missing ? 'Sản phẩm không còn tồn tại' : prod.name}
                    </h4>
                    {available ? (
                      <>
                        <p style={{ margin: '0 0 8px 0', fontSize: '11.5px', color: '#8C827A' }}>{prod.materials?.[0] || 'Lụa truyền thống'}</p>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '13.5px', fontWeight: 800, color: '#8E1B2E' }}>
                            {(prod.basePrice || 0).toLocaleString('vi-VN')}đ/ngày
                          </span>
                          <span style={{ fontSize: '11.5px', color: '#574D4F', display: 'flex', alignItems: 'center', gap: '2px' }}>
                            Xem <ExternalLink size={11} />
                          </span>
                        </div>
                      </>
                    ) : (
                      <HiddenNotice
                        text={prod.missing ? 'Đã bị xóa' : 'Tạm ẩn'}
                        removing={removingId === prod._id}
                        onRemove={() => void removeFavorite(prod.targetType || 'PRODUCT', prod._id)}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : favoriteType === 'photographer' ? (
        favoritePhotographers.length === 0 ? (
          <EmptyState
            icon={<Sparkles size={32} color="#C4B7A6" style={emptyIconStyle} />}
            title="Chưa có nhiếp ảnh gia nào trong danh sách yêu thích"
            desc="Khám phá đội ngũ thợ chụp tài hoa và concept cổ phong độc quyền."
            action="Khám phá thợ ảnh"
            onAction={() => navigate('/photographers')}
          />
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '16px' }}>
            {favoritePhotographers.map((provider) => {
              const listed = findPhotographerCard(provider._id);
              const available = !provider.missing && provider.isPublic !== false;
              const cover = getFirstMediaUrl(
                listed?.packages?.[0]?.images?.[0],
                listed?.coverImage,
                listed?.image,
                provider.media?.coverUrl,
                provider.media?.images?.[0],
              );
              const detailId = listed?.providerId || listed?._id || provider._id;
              return (
                <div
                  key={provider._id}
                  style={cardStyle(available)}
                  onClick={() => available && navigate(detailId ? `/photographers/${detailId}` : '/photographers')}
                >
                  <div style={{ height: '180px', position: 'relative', overflow: 'hidden', backgroundColor: '#F5F2ED' }}>
                    {cover && (
                      <img
                        src={cover}
                        alt={provider.businessName}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).style.display = 'none';
                        }}
                      />
                    )}
                    <HeartBadge
                      removing={removingId === provider._id}
                      onRemove={() => void removeFavorite(provider.targetType || 'PROVIDER', provider._id)}
                    />
                  </div>
                  <div style={{ padding: '12px' }}>
                    <h4 style={{ margin: '0 0 4px 0', fontSize: '14px', fontWeight: 750, color: '#231F20' }}>
                      {provider.missing ? 'Nhiếp ảnh gia không còn tồn tại' : listed?.businessName || listed?.name || provider.businessName}
                    </h4>
                    {available ? (
                      <>
                        <p style={{ margin: '0 0 8px 0', fontSize: '11.5px', color: '#8C827A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {listed?.quote || 'Nhiếp ảnh gia chuyên nghiệp tại Huế'}
                        </p>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                          <span style={{ fontSize: '13px', fontWeight: 800, color: '#8E1B2E' }}>
                            {listed?.packages?.[0]?.price || listed?.price
                              ? `Từ ${Number(listed?.packages?.[0]?.price || listed?.price).toLocaleString('vi-VN')}đ`
                              : provider.city || 'Huế'}
                          </span>
                          <span style={{ fontSize: '11.5px', color: '#574D4F', display: 'flex', alignItems: 'center', gap: '2px' }}>
                            Xem gói chụp <ExternalLink size={11} />
                          </span>
                        </div>
                      </>
                    ) : (
                      <HiddenNotice
                        text={provider.missing ? 'Đã bị xóa' : 'Tạm ngừng hoạt động'}
                        removing={removingId === provider._id}
                        onRemove={() => void removeFavorite(provider.targetType || 'PROVIDER', provider._id)}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : favoriteShops.length === 0 ? (
        <EmptyState
          icon={<Store size={32} color="#C4B7A6" style={emptyIconStyle} />}
          title="Chưa có cửa hàng nào trong danh sách yêu thích"
          desc="Bấm trái tim ở trang cửa hàng để lưu lại các tiệm áo dài bạn thích."
          action="Khám phá cửa hàng"
          onAction={() => navigate(ROUTES.STORES)}
        />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '16px' }}>
          {favoriteShops.map((shop) => {
            const available = !shop.missing && shop.isPublic !== false;
            const cover = getFirstMediaUrl(shop.media?.coverUrl, shop.media?.images?.[0], shop.media?.logoUrl);
            return (
              <div
                key={shop._id}
                style={cardStyle(available)}
                onClick={() => available && navigate(ROUTES.PROVIDER_STORE.replace(':id', shop._id))}
              >
                <div style={{ height: '140px', position: 'relative', overflow: 'hidden', backgroundColor: '#F5F2ED' }}>
                  {cover && (
                    <img
                      src={cover}
                      alt={shop.businessName}
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                      onError={(e) => {
                        (e.currentTarget as HTMLImageElement).style.display = 'none';
                      }}
                    />
                  )}
                  <HeartBadge
                    removing={removingId === shop._id}
                    onRemove={() => void removeFavorite(shop.targetType || 'PROVIDER', shop._id)}
                  />
                </div>
                <div style={{ padding: '12px' }}>
                  <h4 style={{ margin: '0 0 4px 0', fontSize: '14px', fontWeight: 750, color: '#231F20' }}>
                    {shop.missing ? 'Cửa hàng không còn tồn tại' : shop.businessName}
                  </h4>
                  {available ? (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '11.5px', color: '#8C827A' }}>Tiệm áo dài · {shop.city || 'Huế'}</span>
                      <span style={{ fontSize: '11.5px', color: '#574D4F', display: 'flex', alignItems: 'center', gap: '2px' }}>
                        Xem cửa hàng <ExternalLink size={11} />
                      </span>
                    </div>
                  ) : (
                    <HiddenNotice
                      text={shop.missing ? 'Đã bị xóa' : 'Tạm ngừng hoạt động'}
                      removing={removingId === shop._id}
                      onRemove={() => void removeFavorite(shop.targetType || 'PROVIDER', shop._id)}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
