// @vitest-environment happy-dom
import {
    arenaMembershipSnapshot,
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    mockMatch,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import type { RallarDirectorStatus } from '@shared-web/browser/rallar.ts';
import {
    storeRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';

/** AR Eye's director heartbeat TTL: `DEFAULT_RALLAR_GAME_HEARTBEAT_TTL_MS` in `packages/shared-web/game/match.ts`. */
const HEARTBEAT_TTL_MS = 10_000;
/** The page reads the director's status once a second (`registerArenaSessionTimers`). */
const DIRECTOR_POLL_MS = 1_000;
/** The room is without a director for at most one heartbeat TTL and one status read after its director goes away. */
const APPOINTMENT_BOUND_MS = HEARTBEAT_TTL_MS + DIRECTOR_POLL_MS;

const appointment = {
    version: 1,
    mode: 'appointed-spa',
    sessionId: 'director-session',
    principalId: 'director-principal',
    epoch: 3,
    appointedAtEpochMs: 1,
    heartbeatTtlMs: HEARTBEAT_TTL_MS
} as const;

/** Another member's page directs the room, and this page hears its heartbeats. */
function otherMemberDirecting(): RallarDirectorStatus {
    return {
        roomId: 'arena-1',
        role: 'client',
        state: 'fresh',
        appointment,
        isDirector: false,
        isFresh: true,
        active: true,
        freshness: 'fresh',
        lastHeartbeatAtEpochMs: Date.now(),
        nowEpochMs: Date.now()
    };
}

/** The director's tab closed: its heartbeats stopped and its session left the room's presence. */
function directorTabClosed(): RallarDirectorStatus {
    return {
        ...otherMemberDirecting(),
        state: 'inactive',
        isFresh: false,
        active: false,
        freshness: 'stale',
        lastHeartbeatAtEpochMs: Date.now() - HEARTBEAT_TTL_MS - 1
    };
}

describe('an AR Eye room whose director tab closes', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => {
        arena.reset();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
        mockRallar.director.status.mockImplementation(otherMemberDirecting);
        mockRallar.rooms.state.mockReturnValue({
            rooms: [],
            currentRoomId: 'arena-1',
            members: [{
                principalId: session.clientId,
                username: session.username,
                role: 'member',
                status: 'active',
                isOwner: false,
                isOnline: true,
                sessionIds: [session.sessionId]
            }]
        });
    });
    afterEach(() => arena.dispose());

    it('has another member page attempt the appointment within one heartbeat TTL and one status read', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await waitForState(() => arena.current?.directorStatus.isFresh === true);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2_000);
        });
        const attemptsWhileDirected = mockMatch.appointIfElected.mock.calls.length;

        mockRallar.director.status.mockImplementation(directorTabClosed);
        await act(async () => {
            await vi.advanceTimersByTimeAsync(APPOINTMENT_BOUND_MS);
        });

        expect(arena.current?.directorStatus.isFresh).toBe(false);
        expect(mockMatch.appointIfElected.mock.calls.length).toBeGreaterThan(attemptsWhileDirected);
    });
});

/** The room's director is in the room's presence, and this page, just loaded, has not yet heard its heartbeat. */
function directorNotYetHeard(): RallarDirectorStatus {
    return {
        ...otherMemberDirecting(),
        state: 'stale',
        isFresh: false,
        freshness: 'stale',
        lastHeartbeatAtEpochMs: undefined
    };
}

describe('an AR Eye owner page that loads into a room another session directs', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => {
        arena.reset();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
        mockRallar.director.status.mockImplementation(directorNotYetHeard);
        mockRallar.rooms.state.mockReturnValue({
            rooms: [],
            currentRoomId: 'arena-1',
            members: [{
                principalId: session.clientId,
                username: session.username,
                role: 'owner',
                status: 'active',
                isOwner: true,
                isOnline: true,
                sessionIds: [session.sessionId]
            }]
        });
    });
    afterEach(() => arena.dispose());

    // An owner or admin may appoint over a live director (`resolveRallarGroupDirectorAppointmentEligibility`), so an
    // attempt here would take the room, and the completed match it holds, from a director still in the room.
    it('does not attempt the appointment while the appointed session is in the room\'s presence', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(APPOINTMENT_BOUND_MS);
        });

        expect(arena.current?.directorStatus.active).toBe(true);
        expect(mockMatch.appointIfElected).not.toHaveBeenCalled();
    });
});

/** The room took director succession at a hand-over, and the server recorded its director's loss. */
const lostDirectorSuccession: RoomDirectorSuccession = {
    revision: 1,
    reconnectWindowMs: 5_000,
    deputyWindowMs: 2_000,
    deputyPrincipalId: null,
    spectatorDirectorEpoch: null,
    directorLeaseExpiresAtEpochMs: 1,
    loss: { directorEpoch: appointment.epoch, lostAtEpochMs: 1, reconnectUntilEpochMs: 2, deputyUntilEpochMs: 2, declined: false }
};

describe('an AR Eye room on director succession whose director tab closes', () => {
    const arena = new ArenaRuntimeTestHarness();
    const lostView: RoomDirectorOperations.View = { revision: 7, appointment, succession: lostDirectorSuccession };
    beforeEach(() => {
        arena.reset();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
        mockRallar.director.status.mockImplementation(directorTabClosed);
        const room = arenaMembershipSnapshot();
        mockRallar.rooms.state.mockReturnValue({
            rooms: [],
            currentRoomId: 'arena-1',
            currentRoomRef: arenaRoomRef,
            currentRoom: {
                ...room,
                group: {
                    ...room.group,
                    metadata: storeRoomDirectorSuccession({ rallarDirector: appointment }, lostDirectorSuccession)
                }
            },
            members: []
        });
        mockRallar.rooms.readDirector.mockResolvedValue(lostView);
        mockRallar.rooms.changeDirector.mockResolvedValue({ ...lostView, revision: 8 });
        mockRallar.compareDeadline.mockReturnValue('at-or-after');
    });
    afterEach(() => arena.dispose());

    // The server refuses the appointment without a succession command once a room uses succession
    // (`computeGroupDirectorAppointment`), so the page claims the lost seat by the succession rule.
    it('claims the lost seat as a player once its reconnect window has passed', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await act(async () => {
            await vi.advanceTimersByTimeAsync(APPOINTMENT_BOUND_MS);
        });

        expect(mockRallar.rooms.changeDirector).toHaveBeenCalledWith(
            arenaRoomRef,
            { operation: 'claim-player', expectedDirectorEpoch: appointment.epoch },
            expect.any(String),
            expect.anything()
        );
        expect(mockMatch.appointIfElected).not.toHaveBeenCalled();
    });
});
