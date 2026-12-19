// @vitest-environment happy-dom
import {
    ArenaRuntimeTestHarness,
    mockMatch,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RallarDirectorStatus } from '@shared-web/browser/rallar.ts';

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
