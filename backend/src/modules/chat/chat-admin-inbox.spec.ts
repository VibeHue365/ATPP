import { Types } from 'mongoose';
import { ChatService } from './chat.service';

type Row = Record<string, any>;

function chain(result: unknown) {
  const query: Row = {};
  for (const method of ['select', 'populate', 'sort', 'skip', 'limit', 'lean']) {
    query[method] = jest.fn().mockReturnValue(query);
  }
  query.exec = jest.fn().mockResolvedValue(result);
  return query;
}

describe('ChatService admin support inbox', () => {
  it('maps an admin participant room as a support conversation', async () => {
    const adminId = new Types.ObjectId();
    const customerId = new Types.ObjectId();
    const roomId = new Types.ObjectId();
    const roomModel = {
      find: jest.fn().mockReturnValue(
        chain([
          {
            _id: roomId,
            participants: [
              { _id: adminId, roles: ['ADMIN'], defaultRole: 'ADMIN' },
              {
                _id: customerId,
                profile: { fullName: 'Lan Anh', avatarUrl: null },
                roles: ['CUSTOMER'],
                defaultRole: 'CUSTOMER',
              },
            ],
            lastMessage: null,
            lastMessageAt: new Date('2026-12-02T08:00:00Z'),
          },
        ]),
      ),
    };
    const messageModel = { aggregate: jest.fn().mockResolvedValue([]) };
    const service = new ChatService(
      roomModel as any,
      messageModel as any,
      {} as any,
    );

    const result = await service.getRooms(adminId.toString(), ['ADMIN']);

    expect(result[0]).toMatchObject({
      id: roomId,
      roomCategory: 'SUPPORT',
      otherParticipant: {
        id: customerId,
        participantRole: 'CUSTOMER',
        roleBadge: 'Khách hàng',
      },
    });
  });

  it('offers active non-admin users as new support contacts', async () => {
    const adminId = new Types.ObjectId();
    const customerId = new Types.ObjectId();
    const staffId = new Types.ObjectId();
    const roomModel = { find: jest.fn().mockReturnValue(chain([])) };
    const messageModel = { aggregate: jest.fn().mockResolvedValue([]) };
    const userModel = {
      find: jest.fn().mockReturnValue(
        chain([
          {
            _id: customerId,
            profile: { fullName: 'Lan Anh', avatarUrl: null },
            roles: ['CUSTOMER'],
            defaultRole: 'CUSTOMER',
          },
          {
            _id: staffId,
            profile: { fullName: 'Minh Tuấn', avatarUrl: null },
            roles: ['STAFF'],
            defaultRole: 'STAFF',
          },
        ]),
      ),
    };
    const service = new ChatService(
      roomModel as any,
      messageModel as any,
      userModel as any,
    );

    const result = await service.getAvailablePartners(adminId.toString(), ['ADMIN']);

    expect(result).toEqual([
      expect.objectContaining({ userId: customerId, partnerType: 'CUSTOMER' }),
      expect.objectContaining({ userId: staffId, partnerType: 'STAFF' }),
    ]);
  });

  it('creates or reuses the active admin support room for a customer', async () => {
    const customerId = new Types.ObjectId();
    const adminId = new Types.ObjectId();
    const userModel = {
      findOne: jest.fn().mockReturnValue(chain({ _id: adminId })),
    };
    const service = new ChatService({} as any, {} as any, userModel as any);
    const getOrCreateRoom = jest
      .spyOn(service, 'getOrCreateRoom')
      .mockResolvedValue({ id: new Types.ObjectId() } as any);

    await service.getOrCreateSupportRoom(customerId.toString(), ['CUSTOMER']);

    expect(getOrCreateRoom).toHaveBeenCalledWith(
      customerId.toString(),
      adminId.toString(),
      ['CUSTOMER'],
    );
  });
});
