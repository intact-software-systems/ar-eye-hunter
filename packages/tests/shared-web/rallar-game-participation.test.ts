import {
    isRallarGamePlayer,
    readRallarGameRoomParticipants,
    readRallarGameSessionParticipation
} from '@shared-web/game/match/rallar-game-participation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGameRoomStateFixture } from './rallar-game-room-state-fixture.ts';

const roomRef: GroupRef = { applicationId: 'game', workspaceId: 'default', groupId: 'room-1' };
const SERVER_NOW_EPOCH_MS = 1_800_000_000_000;

describe('Rallar Game session participation', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(SERVER_NOW_EPOCH_MS);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each([130_000, -130_000])('judges a lease by server time on a device %i ms from it', (skewMs) => {
        const room = createRoom();
        vi.setSystemTime(SERVER_NOW_EPOCH_MS + skewMs);

        expect(readRallarGameSessionParticipation(room, 'player-session', serverTime(0))).toMatchObject({
            status: 'present',
            role: 'member'
        });
        expect(readRallarGameSessionParticipation(room, 'player-session', serverTime(60_000))).toEqual({ status: 'absent' });
        expect(readRallarGameRoomParticipants(room, serverTime(0))?.map(({ sessionId }) => sessionId)).toEqual([
            'player-session'
        ]);
        expect(readRallarGameRoomParticipants(room, serverTime(60_000))).toEqual([]);
    });

    it('names the presence generation of a present session', () => {
        const room = createRoom();
        const participation = readRallarGameSessionParticipation(room, 'player-session', serverTime(0));

        expect(participation).toMatchObject({ generationId: room.activeSessions[0]!.generationId });
    });

    it('answers unknown, not absent, while the page holds no server time', () => {
        const room = createRoom();
        const clock = { deadlineAfter: () => undefined };

        expect(readRallarGameSessionParticipation(room, 'player-session', clock)).toEqual({ status: 'unknown' });
        expect(readRallarGameSessionParticipation(undefined, 'player-session', clock)).toEqual({ status: 'unknown' });
        expect(readRallarGameRoomParticipants(room, clock)).toBeUndefined();
    });

    it('counts only a present session that is not watching as a player', () => {
        const room = createRoom();

        expect(isRallarGamePlayer(readRallarGameSessionParticipation(room, 'player-session', serverTime(0)))).toBe(true);
        expect(isRallarGamePlayer(readRallarGameSessionParticipation(room, 'spectator-session', serverTime(0)))).toBe(false);
        expect(isRallarGamePlayer({ status: 'absent' })).toBe(false);
        expect(isRallarGamePlayer({ status: 'unknown' })).toBe(false);
    });
});

/** Both leases end 60 s after the server time the test starts at. */
function createRoom() {
    const room = createGameRoomStateFixture(roomRef, [
        createMember('player', 'member'),
        createMember('spectator', 'spectator')
    ]).currentRoom;
    if (!room) {
        throw new Error('Expected the fixture to select its room.');
    }
    return room;
}

function createMember(name: string, role: 'member' | 'spectator') {
    return {
        principalId: name,
        username: name,
        role,
        status: 'active' as const,
        isOwner: false,
        isOnline: true,
        sessionIds: [`${name}-session`],
        topicGrants: {}
    };
}

function serverTime(elapsedMs: number) {
    return { deadlineAfter: (durationMs: number) => SERVER_NOW_EPOCH_MS + elapsedMs + durationMs };
}
