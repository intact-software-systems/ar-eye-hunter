// @vitest-environment happy-dom
import {
    arenaMembershipSnapshot,
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    arenaSnapshot,
    emitSocketLifecycle,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    renderArenaOperations,
    requireButton,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import type { RallarDirectorStatus } from '@shared-web/browser/rallar.ts';
import { createRallarGameEnvelope, type RallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRole, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    storeRoomDirectorSuccession,
    type RoomDirectorSuccession
} from '@shared/api/room-directors/room-director-succession-record.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { createInitialArenaState, toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import type { DirectorAttemptState } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-connection-contracts.ts';
import { ArenaDirectorOfferAnswers } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-director-offer-answers.ts';
import { ArenaDirectorStateRecovery } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-director-state-recovery.ts';
import type { ArenaDirectorRelease } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/hand-over-arena-director.ts';
import { useArenaDirectorAppointment } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/use-arena-director-appointment.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';

/** AR Eye's director heartbeat TTL: `DEFAULT_RALLAR_GAME_HEARTBEAT_TTL_MS` in `packages/shared-web/game/match.ts`. */
const HEARTBEAT_TTL_MS = 10_000;
/** The page reads the director's status once a second (`registerArenaSessionTimers`). */
const DIRECTOR_POLL_MS = 1_000;
/** How long a page the server refused waits before it asks an unchanged room again (D1207). */
const REFUSED_RETRY_MS = 15_000;
/** A player-hosted room's reconnect window (`PLAYER_HOSTED_ROOM_DIRECTOR_POLICY`). */
const RECONNECT_WINDOW_MS = 5_000;
/** The director's whole hand-over lasts two heartbeat TTLs (`handOverArenaDirector`). */
const HAND_OVER_BOUND_MS = 2 * HEARTBEAT_TTL_MS;
const CLOCK_SET_BACK_MS = 600_000;
const DIRECTOR_PRINCIPAL_ID = 'director-principal';

const appointment = {
    version: 1,
    mode: 'appointed-spa',
    sessionId: 'director-session',
    principalId: DIRECTOR_PRINCIPAL_ID,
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

/** The status a page reads with no fresh heartbeat: a closed tab's, and any page's that cannot place the server time. */
function directorInactive(): RallarDirectorStatus {
    return {
        ...otherMemberDirecting(),
        state: 'inactive',
        isFresh: false,
        active: false,
        freshness: 'stale',
        lastHeartbeatAtEpochMs: Date.now() - HEARTBEAT_TTL_MS - 1
    };
}

interface DirectedRoomInput {
    /** Whether the room's presence holds the appointed session. */
    readonly directorPresent: boolean;
    readonly role: GroupRole;
    readonly metadata?: ApiJsonObject;
}

/** The arena another member's session directs, as this page's room cache holds it. */
function setDirectedRoom(input: DirectedRoomInput): GroupSnapshot {
    const room = arenaMembershipSnapshot();
    const own = room.members.find((member) => member.principalId === session.clientId)!;
    const directorPresence = room.activeSessions.find((presence) => presence.sessionId === appointment.sessionId)!;
    const snapshot: GroupSnapshot = {
        ...room,
        group: { ...room.group, metadata: input.metadata ?? { rallarDirector: appointment } },
        members: [
            ...room.members.map((member) => member.principalId === session.clientId ? { ...member, role: input.role } : member),
            { ...own, principalId: DIRECTOR_PRINCIPAL_ID, role: 'member' }
        ],
        activeSessions: [
            ...room.activeSessions.filter((presence) => presence.sessionId !== appointment.sessionId),
            ...(input.directorPresent ? [{ ...directorPresence, principalId: DIRECTOR_PRINCIPAL_ID }] : [])
        ]
    };
    mockRallar.rooms.state.mockReturnValue({
        rooms: [],
        currentRoomId: 'arena-1',
        currentRoomRef: arenaRoomRef,
        currentRoom: snapshot,
        members: [{
            principalId: session.clientId,
            username: session.username,
            role: input.role,
            status: 'active',
            isOwner: input.role === 'owner',
            isOnline: true,
            sessionIds: [session.sessionId]
        }]
    });
    return snapshot;
}

/** The page's cached snapshot of its room expired: it still shows the room, and reads no director for it (D1363). */
function expireCurrentRoom(): void {
    mockRallar.rooms.state.mockReturnValue(toExpiredRoomState(mockRallar.rooms.state()));
    mockRallar.director.status.mockImplementation(() => ({
        ...directorInactive(),
        role: 'none',
        state: 'none',
        appointment: undefined,
        freshness: 'none'
    }));
}

/** The page's director attempt, as its diagnostics show it, before it made any. */
const NO_ATTEMPT: DirectorAttemptState = { status: 'idle' };
/** The attempt the page finished on the election's answer, the test match's `appointIfElected`. */
const ELECTION_ANSWERED = { source: 'auto', resultStatus: 'not-elected', reason: 'The local peer is not the elected host.' } as const;

/** The server's answer to a page whose room does not show yet the director another page became. */
const REFUSED = {
    status: 'refused',
    election: { candidates: [], nowEpochMs: 1, capabilityTtlMs: 15_000 },
    reason: 'Cannot appoint a fallback director while another director is active.'
} as const;

/** The page's room cache takes a newer version of its room. */
function setCurrentRoom(currentRoom: GroupSnapshot): void {
    mockRallar.rooms.state.mockReturnValue({ ...mockRallar.rooms.state(), currentRoom });
}

/** The room after `changes` more changes of who is present. */
function toChangedRoom(room: GroupSnapshot, changes: number): GroupSnapshot {
    const { presenceRevision } = room.causalRevision;
    return { ...room, causalRevision: { ...room.causalRevision, presenceRevision: presenceRevision + changes } };
}

/** Mounts a page whose first attempt the server refuses; answers when that attempt started. */
async function renderRefused(arena: ArenaRuntimeTestHarness): Promise<number> {
    await arena.render();
    await waitForState(() => arena.current?.directorAttempt.status === 'refused');
    return arena.current!.directorAttempt.startedAtEpochMs!;
}

/** The attempt as the page's Ops panel shows it. */
async function readAttemptNote(arena: ArenaRuntimeTestHarness): Promise<string | undefined> {
    const container = document.createElement('div');
    const root = createRoot(container);
    await renderArenaOperations(arena, root);
    const note = container.querySelector('.attempt-note')?.textContent;
    await act(async () => root.unmount());
    return note;
}

async function advance(durationMs: number): Promise<void> {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(durationMs);
    });
}

describe('an AR Eye room whose director tab closes', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => {
        arena.reset();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
        mockRallar.director.status.mockImplementation(otherMemberDirecting);
    });
    afterEach(() => arena.dispose());

    it('reads the director\'s status no more once its arena unmounts', async () => {
        setDirectedRoom({ directorPresent: true, role: 'member' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(2 * DIRECTOR_POLL_MS);
        await arena.unmount();
        mockRallar.director.status.mockClear();

        await advance(3 * DIRECTOR_POLL_MS);

        expect(mockRallar.director.status).not.toHaveBeenCalled();
    });

    // A closed tab's session leaves the room's presence when its socket closes or its presence lease expires
    // (`computeGroupPresenceSummary`), not when its heartbeats stop.
    it('has another member page attempt the appointment at the next status read once the session leaves presence', async () => {
        setDirectedRoom({ directorPresent: true, role: 'member' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(2 * DIRECTOR_POLL_MS);
        expect(arena.current?.directorAttempt).toEqual(NO_ATTEMPT);

        mockRallar.director.status.mockImplementation(directorInactive);
        setDirectedRoom({ directorPresent: false, role: 'member' });
        await advance(DIRECTOR_POLL_MS);

        expect(arena.current?.directorAttempt).toMatchObject(ELECTION_ANSWERED);
    });

    it('backs off its attempts while another page is elected, and reports its capability once in the TTL', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        setDirectedRoom({ directorPresent: false, role: 'member' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(16 * DIRECTOR_POLL_MS);

        // Attempts at 0, 1, 3, 7 and 15 s: the retry waits 1 s, doubling to 8 s; a poll each second would attempt 17 times.
        expect(mockMatch.appointIfElected.mock.calls.length).toBeGreaterThanOrEqual(3);
        expect(mockMatch.appointIfElected.mock.calls.length).toBeLessThanOrEqual(5);
        // The election counts a report for 15 s; a page reports again once half of it has passed.
        expect(mockMatch.reportCapability.mock.calls.length).toBeLessThanOrEqual(3);
    });

    it('backs off its attempts while each one fails on the network', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        mockMatch.appointIfElected.mockRejectedValue(new TypeError('Failed to fetch'));
        setDirectedRoom({ directorPresent: false, role: 'member' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(16 * DIRECTOR_POLL_MS);

        // As above: attempts at 0, 1, 3, 7 and 15 s, not one each second.
        expect(mockMatch.appointIfElected.mock.calls.length).toBeGreaterThanOrEqual(3);
        expect(mockMatch.appointIfElected.mock.calls.length).toBeLessThanOrEqual(5);
    });

    // The server judges presence leases by their end, so it may appoint the page later though its room did not change.
    it('keeps the server\'s refusal on screen in plain text, and asks an unchanged room again after 15 s', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        mockMatch.appointIfElected.mockResolvedValue(REFUSED);
        setDirectedRoom({ directorPresent: false, role: 'member' });
        const refusedAtEpochMs = await renderRefused(arena);

        await advance(REFUSED_RETRY_MS - DIRECTOR_POLL_MS);
        expect(arena.current?.directorAttempt.startedAtEpochMs).toBe(refusedAtEpochMs);
        expect(await readAttemptNote(arena)).toBe('auto refused: Cannot appoint a fallback director while another director is active.');

        await advance(2 * DIRECTOR_POLL_MS);
        expect(arena.current?.directorAttempt.startedAtEpochMs).toBeGreaterThan(refusedAtEpochMs);
    });

    it('asks again at the next status read each time its room changed after a refusal', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        mockMatch.appointIfElected.mockResolvedValue(REFUSED);
        const room = setDirectedRoom({ directorPresent: false, role: 'member' });
        let askedAtEpochMs = await renderRefused(arena);

        for (const changes of [1, 2, 3]) {
            setCurrentRoom(toChangedRoom(room, changes));
            await advance(DIRECTOR_POLL_MS);
            expect(arena.current?.directorAttempt.startedAtEpochMs).toBeGreaterThan(askedAtEpochMs);
            askedAtEpochMs = arena.current!.directorAttempt.startedAtEpochMs!;
        }
    });

    it('asks again at the next status read when its room changed while the server was refusing', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        const room = setDirectedRoom({ directorPresent: false, role: 'member' });
        mockMatch.appointIfElected.mockImplementation(async () => {
            setCurrentRoom(toChangedRoom(room, 1));
            return REFUSED;
        });
        const refusedAtEpochMs = await renderRefused(arena);

        await advance(DIRECTOR_POLL_MS);

        expect(arena.current?.directorAttempt.startedAtEpochMs).toBeGreaterThan(refusedAtEpochMs);
    });

    it.each([
        ['the server refused it', () => mockMatch.appointIfElected.mockResolvedValue(REFUSED)],
        ['its attempts failed', () => mockMatch.appointIfElected.mockRejectedValue(new TypeError('Failed to fetch'))]
    ])('asks at once on a new connection though it was waiting because %s', async (_name, answer) => {
        mockRallar.director.status.mockImplementation(directorInactive);
        answer();
        setDirectedRoom({ directorPresent: false, role: 'member' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        // The attempts that fail run at 0, 1, 3 and 7 s, so the next one is due at 15 s, as after a refusal.
        await advance(8 * DIRECTOR_POLL_MS);
        const reconnectedAtEpochMs = Date.now();
        expect(arena.current?.directorAttempt.startedAtEpochMs).toBeLessThan(reconnectedAtEpochMs);

        await emitSocketLifecycle({ kind: 'disconnected', reason: 'server-clock-ended: test' });
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(DIRECTOR_POLL_MS);

        expect(arena.current?.directorAttempt.startedAtEpochMs).toBeGreaterThanOrEqual(reconnectedAtEpochMs);
    });

    it('has the player\'s own click ask again after the server refused the page', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        mockMatch.appointIfElected.mockResolvedValue(REFUSED);
        setDirectedRoom({ directorPresent: false, role: 'member' });
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'refused');
        await advance(DIRECTOR_POLL_MS);

        mockMatch.appointIfElected.mockResolvedValue({ ...REFUSED, status: 'appointed', reason: undefined });
        await act(async () => arena.current?.appointSelfAsDirector());

        expect(arena.current?.directorAttempt).toMatchObject({ source: 'manual', status: 'succeeded' });
    });

    it('attempts again within its backoff though the device clock was set back meanwhile', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        setDirectedRoom({ directorPresent: false, role: 'member' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(2 * DIRECTOR_POLL_MS);
        const attemptedAtEpochMs = arena.current!.directorAttempt.startedAtEpochMs!;

        vi.setSystemTime(Date.now() - CLOCK_SET_BACK_MS);
        await advance(9 * DIRECTOR_POLL_MS);

        // A later attempt is dated by the device clock as it now is.
        expect(arena.current?.directorAttempt.startedAtEpochMs).toBeLessThan(attemptedAtEpochMs);
    });

    it('ends its hand-over at the bound though the device clock was set back meanwhile', async () => {
        mockRallar.director.status.mockImplementation(freshDirectorStatus);
        setDirectedRoom({ directorPresent: false, role: 'owner' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const started = startArenaMatch(createInitialArenaState(44, Date.now()), {
            matchId: 'played',
            directorSessionId: session.sessionId,
            durationMs: 60_000,
            sentAtEpochMs: Date.now()
        }, Date.now());
        await deliverDirectorSnapshot(toArenaSnapshot(started.state, 'arena-1', Date.now()));
        let release: ArenaDirectorRelease | undefined;
        void arena.current!.handOverDirector(new AbortController().signal).then((answer) => release = answer);
        await advance(2 * DIRECTOR_POLL_MS);

        vi.setSystemTime(Date.now() - CLOCK_SET_BACK_MS);
        await advance(HAND_OVER_BOUND_MS - 4 * DIRECTOR_POLL_MS);
        expect(release).toBeUndefined();
        await advance(3 * DIRECTOR_POLL_MS);

        expect(release).toBe('kept');
    });

    // A director page that froze or lost its relay stays in the room's presence until its lease expires.
    it('has another member page attempt the appointment once a director in the room sent no heartbeat for one TTL more', async () => {
        mockRallar.director.status.mockImplementation(directorSilent);
        setDirectedRoom({ directorPresent: true, role: 'member' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(HEARTBEAT_TTL_MS - 2 * DIRECTOR_POLL_MS);
        expect(arena.current?.directorAttempt).toEqual(NO_ATTEMPT);

        await advance(3 * DIRECTOR_POLL_MS);

        expect(arena.current?.directorAttempt).toMatchObject(ELECTION_ANSWERED);
    });
});

/** The appointed session is in the room's presence, but its heartbeats stopped one TTL ago. */
function directorSilent(): RallarDirectorStatus {
    return { ...directorInactive(), state: 'stale', active: true };
}

describe('an AR Eye owner page that loads into a room another session directs', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => {
        arena.reset();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    });
    afterEach(() => arena.dispose());

    // An owner or admin may appoint over a live director (`resolveRallarGroupDirectorAppointmentEligibility`), so an
    // attempt here would take the room, and the completed match it holds, from a director still in the room.
    it('does not attempt the appointment while the appointed session is in the room\'s presence', async () => {
        mockRallar.director.status.mockImplementation(otherMemberDirecting);
        setDirectedRoom({ directorPresent: true, role: 'owner' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(HEARTBEAT_TTL_MS + DIRECTOR_POLL_MS);

        expect(arena.current?.directorAttempt).toEqual(NO_ATTEMPT);
    });

    // A director's heartbeats reach the page on its socket first (`sendHeartbeat`), so a page
    // whose socket is down reads every director as silent.
    it('counts a present director\'s silence only while its own socket is open', async () => {
        mockRallar.director.status.mockImplementation(directorSilent);
        setDirectedRoom({ directorPresent: true, role: 'owner' });
        const open = mockRallar.ws.status();
        mockRallar.ws.status.mockReturnValue({ ...open, connectState: 'disconnected', readyState: 'closed', isOpen: false });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(2 * HEARTBEAT_TTL_MS);
        expect(arena.current?.directorAttempt).toEqual(NO_ATTEMPT);

        mockRallar.ws.status.mockReturnValue(open);
        await advance(HEARTBEAT_TTL_MS - 2 * DIRECTOR_POLL_MS);
        expect(arena.current?.directorAttempt).toEqual(NO_ATTEMPT);

        await advance(3 * DIRECTOR_POLL_MS);
        expect(arena.current?.directorAttempt).toMatchObject(ELECTION_ANSWERED);
    });

    // A page does not appoint itself over a live director, so in a room another player entered first the owner's own
    // click is what takes the room.
    it('has the owner\'s enabled Appoint this SPA appoint its own session over the live director', async () => {
        mockRallar.director.status.mockImplementation(otherMemberDirecting);
        setDirectedRoom({ directorPresent: true, role: 'owner' });
        mockMatch.appointIfElected.mockResolvedValue({
            status: 'appointed',
            election: { candidates: [], nowEpochMs: Date.now(), capabilityTtlMs: 15_000 },
            directorStatus: { ...otherMemberDirecting(), isDirector: true, role: 'director' }
        });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(2 * DIRECTOR_POLL_MS);
        const container = document.createElement('div');
        document.body.append(container);
        const root = createRoot(container);
        await renderArenaOperations(arena, root);
        const appoint = requireButton(container, 'Appoint this SPA');
        expect(container.querySelector('.director-panel strong')?.textContent).toBe('fresh');
        expect(appoint.disabled).toBe(false);

        await act(async () => appoint.click());

        expect(arena.current?.directorAttempt).toMatchObject({ source: 'manual', status: 'succeeded' });
        await act(async () => root.unmount());
        container.remove();
    });

    // `BrowserDirectorStatusRuntime` reads no director as active without a server-time window.
    it('does not attempt the appointment while it cannot place the server time and the director is present', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        mockRallar.deadlineAfter.mockReturnValue(undefined);
        setDirectedRoom({ directorPresent: true, role: 'owner' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(HEARTBEAT_TTL_MS + DIRECTOR_POLL_MS);

        expect(arena.current?.directorStatus.active).toBe(false);
        // An attempt reports the page's capability before it asks the election, so no attempt sends either.
        expect(arena.current?.directorAttempt).toEqual(NO_ATTEMPT);
    });

    // The room the page holds may be stale until the page places the server's time again.
    it('does not attempt the appointment while it cannot place the server time, though its room names no one present', async () => {
        mockRallar.director.status.mockImplementation(directorInactive);
        mockRallar.deadlineAfter.mockReturnValue(undefined);
        setDirectedRoom({ directorPresent: false, role: 'owner' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await advance(HEARTBEAT_TTL_MS + DIRECTOR_POLL_MS);

        expect(arena.current?.directorAttempt).toEqual(NO_ATTEMPT);
    });

    it('does not attempt the appointment by an expired room, though that room names the director absent', async () => {
        mockRallar.director.status.mockImplementation(otherMemberDirecting);
        setDirectedRoom({ directorPresent: true, role: 'owner' });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');

        setDirectedRoom({ directorPresent: false, role: 'owner' });
        expireCurrentRoom();
        await advance(HEARTBEAT_TTL_MS + 3 * DIRECTOR_POLL_MS);

        expect(arena.current?.directorAttempt).toEqual(NO_ATTEMPT);
    });
});

/** The room took director succession at a hand-over, and the server recorded its director's loss. */
function createLostDirectorSuccession(reconnectUntilEpochMs: number): RoomDirectorSuccession {
    return {
        revision: 1,
        reconnectWindowMs: RECONNECT_WINDOW_MS,
        deputyWindowMs: 2_000,
        deputyPrincipalId: null,
        spectatorDirectorEpoch: null,
        directorLeaseExpiresAtEpochMs: 1,
        loss: {
            directorEpoch: appointment.epoch,
            lostAtEpochMs: 1,
            reconnectUntilEpochMs,
            deputyUntilEpochMs: reconnectUntilEpochMs,
            declined: false
        }
    };
}

function setLostSuccessionRoom(succession: RoomDirectorSuccession): void {
    setDirectedRoom({
        directorPresent: false,
        role: 'member',
        metadata: storeRoomDirectorSuccession({ rallarDirector: appointment }, succession)
    });
    const lostView: RoomDirectorOperations.View = { revision: 7, appointment, succession };
    mockRallar.rooms.readDirector.mockResolvedValue(lostView);
    mockRallar.rooms.changeDirector.mockResolvedValue({
        revision: 8,
        appointment: { ...appointment, sessionId: session.sessionId, principalId: session.clientId, epoch: appointment.epoch + 1 },
        succession: { ...succession, loss: null }
    });
}

/** The director seat as the server holds it: a page's claim or appointment gives it to that page. */
function holdDirectorSeat(succession: RoomDirectorSuccession): { sessionId: string; } {
    const seat: { sessionId: string; } = { sessionId: appointment.sessionId };
    mockRallar.rooms.changeDirector.mockImplementation(async () => {
        seat.sessionId = session.sessionId;
        return {
            revision: 8,
            appointment: { ...appointment, sessionId: session.sessionId, principalId: session.clientId, epoch: appointment.epoch + 1 },
            succession: { ...succession, loss: null }
        };
    });
    return seat;
}

const claimPlayer = { operation: 'claim-player', expectedDirectorEpoch: appointment.epoch };

describe('an AR Eye room on director succession whose director tab closes', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => {
        arena.reset();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
        mockRallar.director.status.mockImplementation(directorInactive);
        mockRallar.compareDeadline.mockImplementation((deadlineEpochMs) => Date.now() >= deadlineEpochMs ? 'at-or-after' : 'before');
    });
    afterEach(() => arena.dispose());

    // The server refuses the appointment without a succession command once a room uses succession
    // (`computeGroupDirectorAppointment`), so the page claims the lost seat by the succession rule.
    it('has a page holding the room\'s state claim the lost seat once the reconnect window has passed', async () => {
        setLostSuccessionRoom(createLostDirectorSuccession(Date.now() + 2 * DIRECTOR_POLL_MS));
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await deliverDirectorSnapshot(arenaSnapshot(4));
        await advance(4 * DIRECTOR_POLL_MS);

        expect(mockRallar.rooms.changeDirector).toHaveBeenCalledWith(
            arenaRoomRef,
            claimPlayer,
            expect.any(String),
            expect.anything()
        );
        // The election would answer not elected: only the succession claim appoints this page.
        expect(arena.current?.directorAttempt).toMatchObject({ source: 'auto', resultStatus: 'appointed' });
    });

    it.each([
        { page: 'holding none of the room\'s state', receive: async () => {} },
        { page: 'that heard only the match start (D1430)', receive: deliverMatchStart }
    ])('has a page $page claim the seat only one reconnect window later', async ({ receive }) => {
        const reconnectUntilEpochMs = Date.now() + 2 * DIRECTOR_POLL_MS;
        setLostSuccessionRoom(createLostDirectorSuccession(reconnectUntilEpochMs));
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        expect(arena.current?.arenaSnapshot).toBeUndefined();
        await receive();
        await advance(4 * DIRECTOR_POLL_MS);
        expect(arena.current?.directorAttempt).toMatchObject({
            source: 'auto',
            resultStatus: 'not-elected',
            reason: 'The room\'s director succession keeps its appointment.'
        });

        await advance(RECONNECT_WINDOW_MS + 8 * DIRECTOR_POLL_MS);

        expect(mockRallar.rooms.changeDirector).toHaveBeenCalledWith(
            arenaRoomRef,
            claimPlayer,
            expect.any(String),
            expect.anything()
        );
    });

    it('claims no lost seat when its room expires while it reads the seat', async () => {
        const succession = createLostDirectorSuccession(Date.now());
        setLostSuccessionRoom(succession);
        const read = Promise.withResolvers<RoomDirectorOperations.View>();
        mockRallar.rooms.readDirector.mockReturnValue(read.promise);
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await deliverDirectorSnapshot(arenaSnapshot(4));
        const seat = holdDirectorSeat(succession);
        await advance(2 * DIRECTOR_POLL_MS);
        expect(arena.current?.directorAttempt).toMatchObject({ source: 'auto', status: 'pending' });

        expireCurrentRoom();
        read.resolve({ revision: 7, appointment, succession });
        await advance(2 * DIRECTOR_POLL_MS);

        expect(seat.sessionId).toBe(appointment.sessionId);
        expect(arena.current?.directorAttempt.resultStatus).not.toBe('appointed');
    });

    it('sends no owner\'s appointment by an expired room', async () => {
        const succession = { ...createLostDirectorSuccession(Date.now() + 60_000), loss: null };
        setDirectedRoom({
            directorPresent: true,
            role: 'owner',
            metadata: storeRoomDirectorSuccession({ rallarDirector: appointment }, succession)
        });
        mockRallar.director.status.mockImplementation(otherMemberDirecting);
        mockRallar.rooms.readDirector.mockResolvedValue({ revision: 7, appointment, succession });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const seat = holdDirectorSeat(succession);
        expireCurrentRoom();

        await act(async () => arena.current?.appointSelfAsDirector());

        expect(seat.sessionId).toBe(appointment.sessionId);
        // The match judges the room itself, and appoints nobody by an expired one.
        expect(arena.current?.directorAttempt).toMatchObject({ ...ELECTION_ANSWERED, source: 'manual' });
    });

    it('has an owner\'s Appoint this SPA appoint its own session in a room on succession', async () => {
        const succession = createLostDirectorSuccession(Date.now() + 60_000);
        const directed = { ...succession, loss: null };
        setDirectedRoom({
            directorPresent: true,
            role: 'owner',
            metadata: storeRoomDirectorSuccession({ rallarDirector: appointment }, directed)
        });
        mockRallar.director.status.mockImplementation(otherMemberDirecting);
        mockRallar.rooms.readDirector.mockResolvedValue({ revision: 7, appointment, succession: directed });
        mockRallar.rooms.changeDirector.mockResolvedValue({
            revision: 8,
            appointment: { ...appointment, sessionId: session.sessionId, principalId: session.clientId, epoch: appointment.epoch + 1 },
            succession: directed
        });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');

        await act(async () => arena.current?.appointSelfAsDirector());

        expect(mockRallar.rooms.changeDirector).toHaveBeenCalledWith(
            arenaRoomRef,
            {
                operation: 'appoint',
                expectedDirectorEpoch: appointment.epoch,
                targetPrincipalId: session.clientId,
                targetSessionId: session.sessionId
            },
            expect.any(String),
            expect.anything()
        );
        expect(arena.current?.directorAttempt).toMatchObject({ source: 'manual', status: 'succeeded' });
    });
});

/** The room's director tells this page of a match's start, and sends it no arena. */
async function deliverMatchStart(): Promise<void> {
    const nowEpochMs = Date.now();
    const started = startArenaMatch(
        createInitialArenaState(undefined, nowEpochMs),
        { matchId: 'match', directorSessionId: appointment.sessionId, durationMs: 60_000, sentAtEpochMs: nowEpochMs },
        nowEpochMs
    );
    if (!started.accepted) {
        throw new Error(`The match start was refused: ${started.reason}`);
    }
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    await act(async () => {
        await config?.onEvent?.(createRallarGameEnvelope({
            protocol: 'ar-eye-hunter.v1',
            kind: 'event',
            roomRef: arenaRoomRef,
            senderId: appointment.sessionId,
            senderGenerationId: 'director-generation',
            seq: 1,
            directorEpoch: appointment.epoch,
            payload: { protocol: 'ar-eye-hunter.v1', kind: 'director-match-started', accepted: started.acceptedMatch }
        }));
    });
}

/** The room's director publishes its arena to this page (`createArenaMatchRuntime`'s snapshot handler). */
async function deliverDirectorSnapshot(snapshot: ArenaSnapshot): Promise<void> {
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    const envelope: RallarGameEnvelope<ArenaSnapshot> = {
        protocol: 'ar-eye-hunter.v1',
        kind: 'snapshot',
        roomRef: arenaRoomRef,
        senderId: appointment.sessionId,
        senderGenerationId: 'director-generation',
        seq: 1,
        sentAtEpochMs: Date.now(),
        directorEpoch: appointment.epoch,
        payload: snapshot
    };
    await act(async () => {
        await config?.onSnapshot?.(envelope);
    });
}

describe('an AR Eye page without a match runtime, as a tournament room has', () => {
    beforeEach(() => {
        new ArenaRuntimeTestHarness().reset();
        mockRallar.director.status.mockImplementation(directorInactive);
        setDirectedRoom({ directorPresent: false, role: 'member' });
    });

    it('starts no automatic attempt, so its director attempt state stays as it was', async () => {
        const container = document.createElement('div');
        const root = createRoot(container);
        const holder: { attempt?: (source: 'auto' | 'manual') => Promise<void>; directorAttempt?: DirectorAttemptState; } = {};
        const timers = createDefaultElapsedTimers();
        const offerAnswers = new ArenaDirectorOfferAnswers();
        const stateRecovery = new ArenaDirectorStateRecovery({ timers, answers: offerAnswers });
        function Holder() {
            const [directorAttempt, setDirectorAttempt] = useState<DirectorAttemptState>({ status: 'idle' });
            holder.directorAttempt = directorAttempt;
            holder.attempt = useArenaDirectorAppointment({
                arenaMatchRef: { current: undefined },
                arenaSnapshotRef: { current: undefined },
                holdsOwnArenaRef: { current: false },
                offerAnswers,
                stateRecovery,
                isCurrentNetworkGeneration: () => true,
                currentNetworkSignal: () => new AbortController().signal,
                timers,
                nowDeviceEpochMs: Date.now,
                networkGenerationRef: { current: 1 },
                roomIdRef: { current: 'arena-1' },
                setDirectorAttempt,
                setDirectorStatus: () => {},
                setGameDiagnostics: () => {}
            }).attemptDirectorAppointment;
            return null;
        }
        await act(async () => root.render(createElement(Holder)));

        for (let attempt = 0; attempt < 3; attempt += 1) {
            await act(async () => holder.attempt?.('auto'));
        }

        expect(holder.directorAttempt).toEqual({ status: 'idle' });
        await act(async () => root.unmount());
    });
});
