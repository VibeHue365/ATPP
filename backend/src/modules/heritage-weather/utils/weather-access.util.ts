import { ForbiddenException } from '@nestjs/common';
import { Model, Types } from 'mongoose';

export interface WeatherRequester {
  sub: string;
  roles?: string[];
}

export interface WeatherAccessTarget {
  customerId?: unknown;
  providerIds?: unknown[];
}

function toIdString(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'object' && '_id' in (value as Record<string, unknown>)) {
    const inner = (value as { _id?: unknown })._id;
    return inner ? String(inner) : null;
  }
  return String(value);
}

/**
 * Allows access only to ADMIN, the booking's customer, or a provider
 * belonging to the booking's `providerIds`.
 */
export async function assertWeatherAccess(
  target: WeatherAccessTarget,
  requester: WeatherRequester,
  providerModel?: Model<any>,
  errorMessage = 'Bạn không có quyền xem thông tin đơn hàng này.',
): Promise<void> {
  const roles = (requester.roles || []).map((r) => String(r).toUpperCase());
  if (roles.includes('ADMIN')) return;

  const ownerId = toIdString(target.customerId);
  if (ownerId && ownerId === requester.sub) return;

  const targetProviderIds = (target.providerIds || [])
    .map(toIdString)
    .filter((id): id is string => Boolean(id));

  if (
    targetProviderIds.length > 0 &&
    providerModel &&
    Types.ObjectId.isValid(requester.sub)
  ) {
    const provider = await providerModel
      .findOne({ userId: new Types.ObjectId(requester.sub) })
      .select('_id')
      .lean()
      .exec();
    const providerId = toIdString(provider?._id);
    if (providerId && targetProviderIds.includes(providerId)) return;
  }

  throw new ForbiddenException(errorMessage);
}
