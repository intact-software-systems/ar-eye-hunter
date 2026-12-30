import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';

import { enterTemporaryGame } from '@shared-web/game/temporary-game-seat.ts';
import { GROUP_SPECTATOR_CAPACITY_METADATA_KEY } from '@shared/api/group-spectating.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';

vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        setup: async () => {},
        auth: { activateGuest: async () => {} },
        start: async () => ({ connected: true, session: { sessionId: 'session' } }),
        rooms: {
            join: vi.fn(async (room: GroupRef) => ({
                group: { ...room, temporaryPlayerRoom: true, metadata: room.groupId === 'room-2' ? { [GROUP_SPECTATOR_CAPACITY_METADATA_KEY]: 1 } : {} },
                members: [{ principalId: 'player', status: 'active', role: 'owner' }]
            })).mockRejectedValueOnce(new Error('Presence unavailable'))
        }
    }
}));

afterEach(() => {
    vi.unstubAllGlobals();
});

it('recovers the same hosted room after presence fails and releases the request once seated', async () => {
    const scope = { applicationId: 'cards', workspaceId: 'default' };
    const entry = { kind: 'host', capacity: 4 } as const;
    const signal = new AbortController().signal;
    const access = {
        clientId: 'player',
        sessionId: 'session',
        accessToken: 'bearer',
        issuedAtEpochMs: 1,
        expiresAtEpochMs: 14_400_001
    };
    vi.stubGlobal('location', new URL('https://cards.example'));
    const rooms = new Map<string, GroupRef>();
    vi.stubGlobal('fetch', async (url: string) => {
        const room = rooms.get(url) ?? { ...scope, groupId: 'room-' + (rooms.size + 1) };
        rooms.set(url, room);
        return Response.json({ room, access });
    });

    await expect(enterTemporaryGame(scope, entry, signal)).rejects.toThrow('Presence unavailable');
    const recovered = await enterTemporaryGame(scope, entry, signal);
    expect(recovered.roomRef).toEqual({ ...scope, groupId: 'room-1' });
    expect(recovered.invitationSecret).toBeDefined();
    expect(recovered.watchSecret).toBeUndefined();
    const next = await enterTemporaryGame(scope, entry, signal);
    expect(next.roomRef).toEqual({ ...scope, groupId: 'room-2' });
    expect(next.watchSecret).toBe(await hashRoomInvitationSecret(next.invitationSecret!));
});
