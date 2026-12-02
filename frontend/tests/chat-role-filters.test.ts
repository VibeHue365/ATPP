import { describe, expect, it } from 'vitest';
import { roomMatchesChatFilter, type RoleChatMode } from '../src/features/chat/RoleChatWorkspace';
import type { ChatParticipantRole, ChatRoom, ChatRoomCategory } from '../src/types/chat.types';

const room = (
  roomCategory: ChatRoomCategory,
  participantRole: ChatParticipantRole,
  providerCapabilities: string[] = [],
): ChatRoom => ({
  id: `${roomCategory}-${participantRole}`,
  roomCategory,
  otherParticipant: {
    id: participantRole,
    fullName: participantRole,
    avatarUrl: null,
    participantRole,
    roleBadge: participantRole,
    providerCapabilities,
  },
  lastMessage: null,
  lastMessageAt: null,
});

const matches = (item: ChatRoom, mode: RoleChatMode, filter: string) =>
  roomMatchesChatFilter(item, mode, filter);

describe('role-aware chat filters', () => {
  const supportRoom = room('SUPPORT', 'ADMIN');

  it('keeps support out of the provider customer and staff filters', () => {
    expect(matches(supportRoom, 'provider', 'CUSTOMERS')).toBe(false);
    expect(matches(supportRoom, 'provider', 'STAFF')).toBe(false);
    expect(matches(room('CUSTOMER_TO_PROVIDER', 'CUSTOMER'), 'provider', 'CUSTOMERS')).toBe(true);
    expect(matches(room('OWNER_TO_STAFF', 'STAFF'), 'provider', 'STAFF')).toBe(true);
  });

  it('keeps support out of the staff customer and owner filters', () => {
    expect(matches(supportRoom, 'staff', 'CUSTOMERS')).toBe(false);
    expect(matches(supportRoom, 'staff', 'OWNER')).toBe(false);
    expect(matches(room('STAFF_TO_CUSTOMER', 'CUSTOMER'), 'staff', 'CUSTOMERS')).toBe(true);
    expect(matches(room('STAFF_TO_OWNER', 'PROVIDER'), 'staff', 'OWNER')).toBe(true);
  });

  it('separates customer conversations by provider capability and assigned staff', () => {
    const aoDai = room('CUSTOMER_TO_PROVIDER', 'PROVIDER', ['AODAI_RENTAL']);
    const photography = room('CUSTOMER_TO_PROVIDER', 'PROVIDER', ['PHOTOGRAPHY']);
    const both = room('CUSTOMER_TO_PROVIDER', 'PROVIDER', [
      'AODAI_RENTAL',
      'PHOTOGRAPHY',
    ]);

    expect(matches(aoDai, 'customer', 'AODAI')).toBe(true);
    expect(matches(aoDai, 'customer', 'PHOTOGRAPHY')).toBe(false);
    expect(matches(photography, 'customer', 'PHOTOGRAPHY')).toBe(true);
    expect(matches(photography, 'customer', 'BOTH')).toBe(false);
    expect(matches(both, 'customer', 'BOTH')).toBe(true);
    expect(matches(room('CUSTOMER_TO_STAFF', 'STAFF'), 'customer', 'STAFF')).toBe(true);
    expect(matches(supportRoom, 'customer', 'AODAI')).toBe(false);
    expect(matches(supportRoom, 'customer', 'PHOTOGRAPHY')).toBe(false);
    expect(matches(supportRoom, 'customer', 'BOTH')).toBe(false);
    expect(matches(supportRoom, 'customer', 'STAFF')).toBe(false);
    expect(matches(supportRoom, 'customer', 'SUPPORT')).toBe(true);
  });

  it('shows only admin conversations in the provider support filter', () => {
    expect(matches(supportRoom, 'provider', 'SUPPORT')).toBe(true);
    expect(matches(room('CUSTOMER_TO_PROVIDER', 'CUSTOMER'), 'provider', 'SUPPORT')).toBe(false);
    expect(matches(room('OWNER_TO_STAFF', 'STAFF'), 'provider', 'SUPPORT')).toBe(false);
  });

  it('lets admin filter each supported user role', () => {
    expect(matches(room('SUPPORT', 'CUSTOMER'), 'admin', 'CUSTOMERS')).toBe(true);
    expect(matches(room('SUPPORT', 'PROVIDER'), 'admin', 'PROVIDERS')).toBe(true);
    expect(matches(room('SUPPORT', 'STAFF'), 'admin', 'STAFF')).toBe(true);
    expect(matches(room('SUPPORT', 'CUSTOMER'), 'admin', 'STAFF')).toBe(false);
  });
});
