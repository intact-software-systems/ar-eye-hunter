import { expect, it } from 'vitest';

import { resolveNextRoomOwner } from '@shared-server/rallar-system/account-removal/account-room-departure.ts';
import type { GroupMember } from '@shared/api/group-types.ts';

it('hands a room to its administrator, then to who joined first', () => {
    const owner = createMember('owner', { role: 'owner', joinedAtEpochMs: 1 });
    const early = createMember('early', { role: 'member', joinedAtEpochMs: 2 });
    const late = createMember('late', { role: 'admin', joinedAtEpochMs: 9 });

    expect(resolveNextRoomOwner([owner, early, late], 'owner')).toBe('late');
    expect(resolveNextRoomOwner([owner, early], 'owner')).toBe('early');
});

it('hands a room to no spectator, guest or person who left', () => {
    const owner = createMember('owner', { role: 'owner', joinedAtEpochMs: 1 });
    const spectator = createMember('spectator', { role: 'spectator', joinedAtEpochMs: 2 });
    const guest: GroupMember = {
        ...createMember('guest', { role: 'member', joinedAtEpochMs: 3 }),
        guestLease: { admittedAtEpochMs: 3, expiresAtEpochMs: 10 }
    };

    expect(resolveNextRoomOwner([owner, spectator, guest], 'owner')).toBeNull();
});

function createMember(
    principalId: string,
    { role, joinedAtEpochMs }: { readonly role: GroupMember['role']; readonly joinedAtEpochMs: number; }
): GroupMember {
    const stamp = {
        atEpochMs: joinedAtEpochMs,
        actor: { kind: 'session', sessionId: `${principalId}-session`, principalId },
        reason: null,
        traceId: null,
        requestId: null
    } as const;
    return {
        applicationId: 'app',
        workspaceId: 'main',
        groupId: 'room',
        principalId,
        role,
        status: 'active',
        joined: stamp,
        updated: stamp,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null
    };
}
