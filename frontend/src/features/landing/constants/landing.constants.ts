export interface Banner {
  _id?: string;
  imageUrl: string;
  title?: string;
  subtitle?: string;
  linkUrl?: string;
  isActive?: boolean;
}

export const CAROUSEL_AUTOPLAY_INTERVAL_MS = 5000;

export const DEFAULT_BANNERS: Banner[] = [
  {
    imageUrl: '/images/hero-silk-stone-v2.webp',
    title: 'Áo dài di sản Cố đô',
    subtitle: 'Lụa tơ tằm và phom dáng truyền thống dành cho những buổi chụp tại Huế',
    linkUrl: '#rentals',
  },
  {
    imageUrl: '/images/hero-gam-moi-v2.webp',
    title: 'Bộ sưu tập gấm thêu tay',
    subtitle: 'Chất gấm mềm nhẹ, họa tiết cung đình dệt nổi tinh tế',
    linkUrl: '#rentals',
  },
  {
    imageUrl: '/images/hero-hue-heritage-v2.webp',
    title: 'Chụp ngoại cảnh Đại Nội & Sông Hương',
    subtitle: 'Đặt lịch nhiếp ảnh gia địa phương am hiểu ánh sáng và góc chụp cổ kính',
    linkUrl: '#photographers',
  },
];

export interface PopularLocationItem {
  id?: string;
  code?: string;
  name: string;
  description: string;
  image: string;
  destination: string;
}

export const DEFAULT_POPULAR_LOCATIONS: PopularLocationItem[] = [
  {
    code: 'dai-noi-hue',
    name: 'Đại Nội Huế',
    description: 'Dấu ấn hoàng cung triều Nguyễn',
    image: '/images/location-hue-v2.webp',
    destination: '/photographers?location=Hu%E1%BA%BF',
  },
  {
    code: 'lang-khai-dinh',
    name: 'Lăng Khải Định',
    description: 'Kiến trúc giao thoa đầy ấn tượng',
    image:
      'https://commons.wikimedia.org/wiki/Special:FilePath/Tomb%20of%20emperor%20Khai%20Dinh%20in%20Hue%20%2838647360925%29.jpg?width=1600',
    destination: '/photographers?location=Hu%E1%BA%BF',
  },
  {
    code: 'cau-truong-tien',
    name: 'Cầu Trường Tiền',
    description: 'Biểu tượng thơ mộng bên sông Hương',
    image:
      'https://commons.wikimedia.org/wiki/Special:FilePath/2024-07%20C%E1%BA%A7u%20Tr%C6%B0%E1%BB%9Dng%20Ti%E1%BB%81n%20-%20Truong%20Tien%20Bridge%20-%20Hu%E1%BA%BF%20-%20img%2009.jpg?width=1600',
    destination: '/photographers?location=Hu%E1%BA%BF',
  },
];

