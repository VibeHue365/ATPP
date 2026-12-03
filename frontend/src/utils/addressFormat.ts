/**
 * Chuẩn hóa đối tượng hoặc chuỗi địa chỉ cửa hàng / địa điểm nhận-trả thành chuỗi hiển thị an toàn.
 * Tránh lỗi React render trực tiếp object `{ addressLine, ward, district, city }` hoặc `{ address, geo }`.
 */
export function formatLocationAddress(input: unknown, fallback = ''): string {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    return trimmed || fallback;
  }

  if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    const rawStreet = obj.addressLine ?? obj.address ?? obj.fullAddress;
    const street = typeof rawStreet === 'string' ? rawStreet.trim() : '';
    const parts: string[] = [];
    if (street) parts.push(street);
    const streetLower = street.toLowerCase();

    for (const extra of [obj.ward, obj.district, obj.city]) {
      if (typeof extra === 'string') {
        const trimmed = extra.trim();
        if (trimmed && !streetLower.includes(trimmed.toLowerCase())) {
          parts.push(trimmed);
        }
      }
    }
    return parts.join(', ') || fallback;
  }

  return fallback;
}
