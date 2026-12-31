import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';

import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { enterTemporaryGame } from '@shared-web/game/temporary-game-seat.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

const scope = { applicationId: 'cards', workspaceId: 'default' };
const access = {
    clientId: 'guest',
    sessionId: 'session',
    accessToken: 'bearer',
    issuedAtEpochMs: 1,
    expiresAtEpochMs: 14_400_001
};
const presence = new Set<string>();

function snapshot(room: GroupRef) {
    return {
        group: { ...room, temporaryPlayerRoom: true, metadata: { rallarSpectatorCapacity: 1 } },
        members: [{ principalId: access.clientId, status: 'active', role: room.groupId.includes('player') ? 'member' : 'spectator' }]
    };
}

vi.mock('@shared-web/browser/state-read/state-snapshot-http-api.ts', () => ({
    findStateGroup: async (_id: string, room: GroupRef) => snapshot(room)
}));

vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        setup: async () => {},
        auth: { activateGuest: async () => {} },
        start: async () => ({ connected: true, session: { sessionId: access.sessionId } }),
        rooms: {
            join: async (room: GroupRef) => {
                presence.add(room.groupId);
                return snapshot(room);
            }
        }
    }
}));

afterEach(() => {
    vi.unstubAllGlobals();
    presence.clear();
});

it.each(
    [
        { kind: 'watch', groupId: 'saved-player' },
        { kind: 'join', groupId: 'saved-spectator' }
    ] as const
)('refuses $kind without publishing $groupId presence', async ({ kind, groupId }) => {
    vi.stubGlobal('location', new URL('https://cards.example'));
    const roomRef = { ...scope, groupId };
    await saveEventGuestAccess(guestRoomProofKey(roomRef), access);
    const entry = { kind, roomRef, secret: 'a'.repeat(64) };
    const signal = new AbortController().signal;
    await expect(enterTemporaryGame(scope, entry, signal)).rejects.toThrow();
    expect(presence.has(groupId)).toBe(false);

    const correct = kind === 'join' ? 'watch' : 'join';
    await expect(enterTemporaryGame(scope, { ...entry, kind: correct }, signal)).resolves.toMatchObject({ roomRef });
    expect(presence.has(groupId)).toBe(true);
});

it.each(
    [
        { kind: 'watch', groupId: 'new-spectator', expectedParticipation: 'spectator' },
        { kind: 'join', groupId: 'new-player', expectedParticipation: 'player' }
    ] as const
)('binds fresh $kind redemption to the requested participation', async ({ kind, groupId, expectedParticipation }) => {
    vi.stubGlobal('location', new URL('https://cards.example'));
    const roomRef = { ...scope, groupId };
    const entry = { kind, roomRef, secret: 'a'.repeat(64) };
    const requests: object[] = [];
    vi.stubGlobal('fetch', async (_url: string, request: RequestInit) => {
        requests.push(JSON.parse(String(request.body)));
        return Response.json(access);
    });
    await enterTemporaryGame(scope, entry, new AbortController().signal);
    expect(requests).toContainEqual(expect.objectContaining({ expectedParticipation }));
});
