/**
 * Tính giá thuê áo dài có áp chiến dịch giá toàn shop (giảm giá hoặc phụ thu dịp lễ).
 *
 * Chiến dịch áp theo NGÀY THUÊ, không theo ngày đặt: khách đặt hôm nay cho ngày 30/12 sẽ
 * bị phụ thu Tết nếu 30/12 nằm trong khoảng chiến dịch, dù hôm nay chưa tới dịp đó.
 * Thuê nhiều ngày vắt qua ranh giới chiến dịch thì tính TỪNG NGÀY.
 *
 * Mọi nơi tính giá thuê (đặt trực tiếp, checkout giỏ hàng, hiển thị) phải gọi các hàm ở đây
 * để giá khách thấy và giá bị thu luôn khớp. Frontend có bản sao cùng công thức tại
 * `frontend/src/shared/pricing/campaignPricing.ts` — sửa một bên thì sửa cả bên kia.
 */

export type CampaignType = 'DISCOUNT' | 'SURCHARGE';

export interface CampaignPricingRule {
  type?: CampaignType | null;
  discountPercent: number;
  startDate: Date | string;
  endDate: Date | string;
}

const DAY_MS = 24 * 60 * 60 * 1000;
// Ngày của chiến dịch và ngày thuê được so theo lịch Việt Nam (UTC+7) để không lệch múi giờ.
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Khoá ngày YYYY-MM-DD theo giờ Việt Nam. */
export function toVnDayKey(value: Date | string): string {
  const date = new Date(value);
  return new Date(date.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Thời điểm 00:00 (giờ Việt Nam) của ngày chứa `value`. */
export function getStartOfVnDay(value: Date | string = new Date()): Date {
  const [year, month, day] = toVnDayKey(value).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day) - VN_OFFSET_MS);
}

export function isCampaignDay(
  campaign: CampaignPricingRule | null | undefined,
  day: Date | string,
): boolean {
  if (!campaign) return false;
  const key = toVnDayKey(day);
  return (
    key >= toVnDayKey(campaign.startDate) && key <= toVnDayKey(campaign.endDate)
  );
}

/** Dạng chiến dịch trả về cho client (listing, chi tiết sản phẩm, gian hàng, banner). */
export function toPublicCampaign(
  campaign: CampaignPricingRule & { occasion: string },
) {
  return {
    occasion: campaign.occasion,
    type: campaign.type ?? 'DISCOUNT',
    discountPercent: campaign.discountPercent,
    startDate: campaign.startDate,
    endDate: campaign.endDate,
  };
}

/** Áp chiến dịch lên một mức giá (giá ngày hoặc giá giờ) cho đúng một ngày thuê. */
export function applyCampaignToRate(
  rate: number,
  campaign: CampaignPricingRule | null | undefined,
  day: Date | string,
): number {
  if (!campaign || !isCampaignDay(campaign, day)) return rate;
  const ratio = campaign.discountPercent / 100;
  const multiplier = campaign.type === 'SURCHARGE' ? 1 + ratio : 1 - ratio;
  return Math.round(rate * multiplier);
}

/** Giá giờ gốc: mặc định 20% giá ngày (làm tròn 1.000đ, tối thiểu 10.000đ), trước khi áp chiến dịch. */
export function resolveHourlyRate(
  basePrice: number,
  hourlyPrice?: number | null,
): number {
  if (typeof hourlyPrice === 'number' && hourlyPrice > 0) {
    return hourlyPrice;
  }
  const safeBase = Number(basePrice) || 0;
  if (safeBase <= 0) return 0;
  const rounded = Math.round((safeBase * 0.2) / 1000) * 1000;
  return Math.min(safeBase, Math.max(10000, rounded));
}

/** Tổng tiền thuê theo giờ cho 1 ngày, áp trần không vượt quá giá thuê trọn 1 ngày. */
export function calculateHourlyRentalTotal(
  basePrice: number,
  hourlyPrice: number | null | undefined,
  campaign: CampaignPricingRule | null | undefined,
  day: Date | string,
  durationHours: number,
): { total: number; hourlyRate: number; dailyCap: number; hours: number } {
  const safeHours = Math.max(2, durationHours);
  const hourlyRate = applyCampaignToRate(
    resolveHourlyRate(basePrice, hourlyPrice),
    campaign,
    day,
  );
  const dailyCap = applyCampaignToRate(Number(basePrice) || 0, campaign, day);
  const total =
    dailyCap > 0
      ? Math.min(hourlyRate * safeHours, dailyCap)
      : hourlyRate * safeHours;
  return { total, hourlyRate, dailyCap, hours: safeHours };
}

/** Số ngày thuê tính tiền, giữ đúng công thức cũ: tính cả ngày đầu và ngày cuối. */
export function countRentalDays(
  from: Date | string,
  to: Date | string,
): number {
  // `rentalTo` for a daily rental is intentionally persisted at 23:59:59.999
  // (the contractual end of that calendar day).  Counting milliseconds and
  // then adding one turns 04/12–12/12 into ten days.  Rental billing is based
  // on Vietnam calendar days, not on elapsed 24-hour periods.
  const toDayIndex = (value: Date | string): number => {
    const [year, month, day] = toVnDayKey(value).split('-').map(Number);
    return Date.UTC(year, month - 1, day) / DAY_MS;
  };
  return Math.max(1, Math.abs(toDayIndex(to) - toDayIndex(from)) + 1);
}

/** Tổng tiền thuê theo ngày, áp chiến dịch cho từng ngày nằm trong khoảng chiến dịch. */
export function calculateDailyRentalTotal(
  basePrice: number,
  campaign: CampaignPricingRule | null | undefined,
  from: Date | string,
  to: Date | string,
): { total: number; days: number } {
  const days = countRentalDays(from, to);
  const start = new Date(from).getTime();
  let total = 0;
  for (let i = 0; i < days; i += 1) {
    total += applyCampaignToRate(
      basePrice,
      campaign,
      new Date(start + i * DAY_MS),
    );
  }
  return { total, days };
}
