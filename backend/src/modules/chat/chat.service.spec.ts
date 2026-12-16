/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { ChatService } from './chat.service';

describe('ChatService', () => {
  const userId = new Types.ObjectId();
  const partnerId = new Types.ObjectId();
  const roomId = new Types.ObjectId();

  function query<T>(result: T) {
    return {
      populate: jest.fn().mockReturnThis(),
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      exec: jest.fn().mockResolvedValue(result),
    };
  }

  function create() {
    const roomModel = {
      find: jest.fn(),
      findOne: jest.fn(),
      findById: jest.fn(),
      create: jest.fn(),
      updateOne: jest.fn(),
    };
    const messageModel = {
      find: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    };
    const userModel = { findById: jest.fn() };
    // A partner id may also be a provider id; the service then chats with its owner.
    const providerModel = {
      findById: jest.fn().mockReturnValue({
        select: jest.fn().mockReturnThis(),
        lean: jest.fn().mockReturnThis(),
        exec: jest.fn().mockResolvedValue(null),
      }),
    };
    return {
      service: new ChatService(
        roomModel as never,
        messageModel as never,
        userModel as never,
        providerModel as never,
      ),
      roomModel,
      messageModel,
      userModel,
      providerModel,
    };
  }

  it('validates room and partner identifiers', async () => {
    const { service, userModel } = create();
    await expect(service.getMessages('invalid')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.getOrCreateRoom(userId.toString(), 'invalid'),
    ).rejects.toBeInstanceOf(BadRequestException);
    userModel.findById.mockReturnValue(query({ _id: userId }));
    await expect(
      service.getOrCreateRoom(userId.toString(), userId.toString()),
    ).rejects.toThrow('Cannot chat with yourself');
  });

  it('rejects a missing chat partner', async () => {
    const { service, userModel } = create();
    userModel.findById.mockReturnValue(query(null));
    await expect(
      service.getOrCreateRoom(userId.toString(), partnerId.toString()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('creates and maps a new one-to-one room', async () => {
    const { service, roomModel, userModel } = create();
    userModel.findById.mockReturnValue(query({ _id: partnerId }));
    roomModel.findOne.mockReturnValue(query(null));
    roomModel.create.mockResolvedValue({
      _id: roomId,
      lastMessageAt: new Date('2026-09-28T00:00:00Z'),
      populate: jest.fn().mockResolvedValue({
        _id: roomId,
        participants: [
          { _id: userId, profile: { fullName: 'Customer' } },
          {
            _id: partnerId,
            profile: { fullName: 'Provider' },
            roles: ['PROVIDER'],
          },
        ],
        lastMessageAt: new Date('2026-09-28T00:00:00Z'),
      }),
    });
    await expect(
      service.getOrCreateRoom(userId.toString(), partnerId.toString()),
    ).resolves.toMatchObject({
      id: roomId,
      otherParticipant: { id: partnerId, fullName: 'Provider' },
    });
    const expectedPairKey = [userId.toString(), partnerId.toString()]
      .sort()
      .join(':');
    expect(roomModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        participants: [userId, partnerId],
        participantPairKey: expectedPairKey,
      }),
    );
  });

  it('recovers cleanly on E11000 duplicate key race when creating a 1v1 room', async () => {
    const { service, roomModel, userModel } = create();
    const expectedPairKey = [userId.toString(), partnerId.toString()]
      .sort()
      .join(':');
    const winningRoom = {
      _id: roomId,
      lastMessageAt: new Date('2026-09-28T00:00:00Z'),
      populate: jest.fn().mockResolvedValue({
        _id: roomId,
        participants: [
          { _id: userId, profile: { fullName: 'Customer' } },
          {
            _id: partnerId,
            profile: { fullName: 'Provider' },
            roles: ['PROVIDER'],
          },
        ],
        lastMessageAt: new Date('2026-09-28T00:00:00Z'),
      }),
    };
    userModel.findById.mockReturnValue(query({ _id: partnerId }));
    roomModel.findOne
      .mockReturnValueOnce(query(null))
      .mockReturnValueOnce(query(winningRoom));
    roomModel.create.mockRejectedValue({ code: 11000 });

    await expect(
      service.getOrCreateRoom(userId.toString(), partnerId.toString()),
    ).resolves.toMatchObject({
      id: roomId,
      otherParticipant: { id: partnerId, fullName: 'Provider' },
    });
    expect(roomModel.findOne).toHaveBeenLastCalledWith({
      participantPairKey: expectedPairKey,
    });
  });

  it('creates a message and updates room activity', async () => {
    const { service, roomModel, messageModel } = create();
    const messageId = new Types.ObjectId();
    roomModel.findById.mockReturnValue(
      query({ participants: [userId, partnerId] }),
    );
    messageModel.create.mockResolvedValue({ _id: messageId });
    await service.createMessage(
      roomId.toString(),
      userId.toString(),
      'Xin chào',
      ['photo.jpg'],
    );
    expect(messageModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId,
        senderId: userId,
        messageText: 'Xin chào',
        attachments: ['photo.jpg'],
        isRead: false,
      }),
    );
    expect(roomModel.updateOne).toHaveBeenCalledWith(
      { _id: roomId },
      expect.objectContaining({
        $set: expect.objectContaining({ lastMessage: messageId }),
      }),
    );
  });

  it('marks only other users messages as read', async () => {
    const { service, roomModel, messageModel } = create();
    roomModel.findById.mockReturnValue(
      query({ participants: [userId, partnerId] }),
    );
    await service.markRoomAsRead(roomId.toString(), userId.toString());
    expect(messageModel.updateMany).toHaveBeenCalledWith(
      { roomId, senderId: { $ne: userId }, readBy: { $ne: userId } },
      { $set: { isRead: true }, $addToSet: { readBy: userId } },
    );
  });

  it('returns no participants for a deleted room', async () => {
    const { service, roomModel } = create();
    roomModel.findById.mockReturnValue(query(null));
    await expect(
      service.getRoomParticipants(roomId.toString()),
    ).resolves.toEqual([]);
  });
});
