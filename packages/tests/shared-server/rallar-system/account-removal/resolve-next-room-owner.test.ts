import { expect, it } from 'vitest';

import { resolveNextRoomOwner } from '@shared-server/rallar-system/account-removal/account-room-departure.ts';
import type { GroupMember } from '@shared/api/group-types.ts';

import { createTestRoomMember } from './create-test-room-member.ts';

it('hands a room to its administrator, then to who joined first', () => {
    const owner = createTestRoomMember('owner', { role: 'owner', joinedAtEpochMs: 1 });
    const early = createTestRoomMember('early', { role: 'member', joinedAtEpochMs: 2 });
    const late = createTestRoomMember('late', { role: 'admin', joinedAtEpochMs: 9 });

    expect(resolveNextRoomOwner([owner, early, late], 'owner')).toBe('late');
    expect(resolveNextRoomOwner([owner, early], 'owner')).toBe('early');
});

it('hands a room to no spectator, guest or person who left', () => {
    const owner = createTestRoomMember('owner', { role: 'owner', joinedAtEpochMs: 1 });
    const spectator = createTestRoomMember('spectator', { role: 'spectator', joinedAtEpochMs: 2 });
    const guest: GroupMember = {
        ...createTestRoomMember('guest', { role: 'member', joinedAtEpochMs: 3 }),
        guestLease: { admittedAtEpochMs: 3, expiresAtEpochMs: 10 }
    };

    expect(resolveNextRoomOwner([owner, spectator, guest], 'owner')).toBeNull();
});
