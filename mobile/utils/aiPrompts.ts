import type { DestinationCity } from '@/contexts/DestinationContext';

export interface AiStarterCard {
  id: string;
  title: string;
  subtitle: string;
  icon: 'sparkles-outline' | 'resize-outline' | 'color-palette-outline' | 'image-outline';
  accentBg: string;
  accentColor: string;
  action: 'SEND' | 'PICK_IMAGE';
  prompt?: string;
}

export function buildAiGreetingText(destination?: Pick<DestinationCity, 'name' | 'shortName' | 'heroSpot'> | null): string {
  const spot = destination?.heroSpot || 'Đại Nội Huế & Cung An Định';
  const cityName = destination?.name || 'Cố đô Huế';
  return `Xin chào! Mình là TàGo AI Stylist. Mình có thể tư vấn phom dáng cổ phục & áo dài, chọn size chuẩn và gợi ý trang phục hợp bối cảnh tại ${cityName} (${spot}).`;
}

export function buildAiStarterCards(
  destination?: Pick<DestinationCity, 'shortName' | 'heroSpot' | 'highlights'> | null,
): AiStarterCard[] {
  const spot = destination?.highlights?.[0] || destination?.heroSpot || 'Đại Nội Huế';
  const cityShort = destination?.shortName || 'Huế';

  return [
    {
      id: 'style-by-spot',
      title: 'Chọn kiểu dáng',
      subtitle: `Mặc gì chụp đẹp ở ${spot}?`,
      icon: 'sparkles-outline',
      accentBg: '#FFF0F3',
      accentColor: '#BA0049',
      action: 'SEND',
      prompt: `Chụp ảnh ở ${spot} (${cityShort}) nên mặc áo dài truyền thống, Nhật Bình hay Ngũ Thân?`,
    },
    {
      id: 'size-advisor',
      title: 'Tư vấn size',
      subtitle: 'Cao 1m58, 49kg mặc size gì?',
      icon: 'resize-outline',
      accentBg: '#EFF6FF',
      accentColor: '#2563EB',
      action: 'SEND',
      prompt: 'Mình cao 1m58 nặng 49kg nên chọn áo dài size gì để lên phom đẹp?',
    },
    {
      id: 'color-golden-hour',
      title: 'Phối màu giờ vàng',
      subtitle: 'Màu áo nổi bật khi chụp nắng chiều',
      icon: 'color-palette-outline',
      accentBg: '#FFFBEB',
      accentColor: '#D97706',
      action: 'SEND',
      prompt: `Gợi ý màu cổ phục và chất liệu lụa hay gấm lên hình đẹp vào nắng chiều tại ${cityShort}`,
    },
    {
      id: 'photo-consult',
      title: 'Tư vấn qua ảnh',
      subtitle: 'Gửi ảnh để AI chọn phom & màu hợp',
      icon: 'image-outline',
      accentBg: '#ECFDF5',
      accentColor: '#059669',
      action: 'PICK_IMAGE',
    },
  ];
}

export function buildAiFollowUpChips(
  destination?: Pick<DestinationCity, 'shortName'> | null,
): Array<{ label: string; prompt: string }> {
  const cityShort = destination?.shortName || 'Huế';
  return [
    {
      label: 'Mẫu dưới 400k',
      prompt: `Gợi ý thêm các mẫu áo dài giá thuê dưới 400.000đ tại ${cityShort}`,
    },
    {
      label: 'Tông đỏ / vàng',
      prompt: 'Gợi ý các mẫu cổ phục tông đỏ hoặc vàng nổi bật khi lên ảnh',
    },
    {
      label: 'Lụa hay gấm?',
      prompt: 'Chất liệu lụa hay gấm chụp ngoại cảnh ít nhăn và mát hơn?',
    },
    {
      label: 'Phụ kiện đi kèm',
      prompt: 'Nên phối thêm mấn, quạt hay trâm cài nào cho hợp bộ này?',
    },
  ];
}
