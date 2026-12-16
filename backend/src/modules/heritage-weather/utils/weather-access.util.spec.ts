import { ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { assertWeatherAccess } from './weather-access.util';

describe('BUG-HID-01 assertWeatherAccess', () => {
  const customerId = new Types.ObjectId();
  const otherUserId = new Types.ObjectId();
  const providerUserId = new Types.ObjectId();
  const providerId = new Types.ObjectId();

  const makeProviderModel = (matchedId: Types.ObjectId | null) => ({
    findOne: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnValue({
        lean: jest.fn().mockReturnValue({
          exec: jest
            .fn()
            .mockResolvedValue(matchedId ? { _id: matchedId } : null),
        }),
      }),
    }),
  });

  it('allows ADMIN regardless of ownership', async () => {
    await expect(
      assertWeatherAccess(
        { customerId, providerIds: [providerId] },
        { sub: otherUserId.toString(), roles: ['ADMIN'] },
      ),
    ).resolves.toBeUndefined();
  });

  it('allows booking customer (raw ObjectId or populated object)', async () => {
    await expect(
      assertWeatherAccess(
        { customerId: { _id: customerId }, providerIds: [providerId] },
        { sub: customerId.toString(), roles: ['CUSTOMER'] },
      ),
    ).resolves.toBeUndefined();
  });

  it('allows provider linked to booking.providerIds', async () => {
    const providerModel = makeProviderModel(providerId);
    await expect(
      assertWeatherAccess(
        { customerId, providerIds: [providerId] },
        { sub: providerUserId.toString(), roles: ['PROVIDER'] },
        providerModel as any,
      ),
    ).resolves.toBeUndefined();
    expect(providerModel.findOne).toHaveBeenCalledWith({
      userId: providerUserId,
    });
  });

  it('blocks unrelated user or unrelated provider with 403 ForbiddenException', async () => {
    const providerModel = makeProviderModel(new Types.ObjectId());
    await expect(
      assertWeatherAccess(
        { customerId, providerIds: [providerId] },
        { sub: otherUserId.toString(), roles: ['CUSTOMER'] },
        providerModel as any,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
