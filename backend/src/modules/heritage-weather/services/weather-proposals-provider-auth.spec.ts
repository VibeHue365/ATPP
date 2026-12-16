import { ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { ProposalStatus } from '../schemas/weather-proposal.schema';
import { WeatherProposalsService } from './weather-proposals.service';

describe('BUG-LOG-01 respondProposal resolves Provider._id from User._id', () => {
  const providerUserId = new Types.ObjectId();
  const providerId = new Types.ObjectId();
  const otherUserId = new Types.ObjectId();
  const proposalId = new Types.ObjectId();
  const bookingId = new Types.ObjectId();

  function setup(linkedProviderId: Types.ObjectId | null) {
    const providerResponses = new Map<string, any>();
    const proposalDoc: any = {
      _id: proposalId,
      bookingId,
      providerIds: [providerId],
      status: ProposalStatus.PENDING,
      additionalFeeDue: 0,
      providerResponses,
      temporaryHoldRef: null,
      save: jest.fn().mockResolvedValue(undefined),
    };
    const proposalModel = {
      findById: jest.fn().mockResolvedValue(proposalDoc),
    };
    const bookingModel = {
      findById: jest.fn().mockResolvedValue({ _id: bookingId }),
      updateOne: jest.fn().mockResolvedValue({}),
    };
    const providerModel = {
      findOne: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnValue({
          lean: jest.fn().mockReturnValue({
            exec: jest
              .fn()
              .mockResolvedValue(
                linkedProviderId ? { _id: linkedProviderId } : null,
              ),
          }),
        }),
      }),
    };
    const comboCoordinator = {
      isComboBooking: jest.fn().mockReturnValue(false),
      coordinateComboProposalResponse: jest.fn(),
    };

    const service = new WeatherProposalsService(
      proposalModel as any,
      bookingModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { del: jest.fn() } as any,
      {} as any,
      comboCoordinator as any,
      undefined,
      providerModel as any,
    );

    return { service, proposalDoc, providerResponses, providerModel };
  }

  it('authorizes provider when controller passes user.sub (User._id) instead of Provider._id', async () => {
    const { service, proposalDoc, providerResponses, providerModel } =
      setup(providerId);

    const res = await service.respondProposal(
      proposalId.toString(),
      providerUserId.toString(),
      { decision: 'REJECTED', rejectionReason: 'Bận lịch' },
    );

    expect(providerModel.findOne).toHaveBeenCalledWith({
      userId: providerUserId,
    });
    expect(res.status).toBe(ProposalStatus.REJECTED);
    expect(providerResponses.has(providerId.toString())).toBe(true);
    expect(proposalDoc.save).toHaveBeenCalledTimes(1);
  });

  it('still rejects an unrelated user with 403 ForbiddenException', async () => {
    const { service } = setup(new Types.ObjectId());

    await expect(
      service.respondProposal(proposalId.toString(), otherUserId.toString(), {
        decision: 'REJECTED',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
