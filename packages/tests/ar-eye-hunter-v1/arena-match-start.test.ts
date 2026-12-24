// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createInitialArenaState, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { GroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { ApiMutationFailure } from '@shared/api/mutation/api-mutation-failure.ts';

import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    emitSocketLifecycle,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    renderArenaOperations,
    requireButton,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

// The harness registers the mocked match adapter, so it is imported first.
import { arenaRoomEntry } from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/arena-room-entry.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { TRUE_DEVICE_CLOCK } from './page-clock-fixture.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

/**
 * The host's start in a scheduled room, through the page's own Ops buttons (D1234). The room's two session calls, the
 * preview and the session start, are answered by `ScheduledRoomServer` at the test clock.
 */
const NOT_IN_TIME = 'The match did not start in time. Start it again.';
const INTERRUPTED = 'The match did not start: this page lost its connection or its place as the arena\'s director.';
const SUSPENDED = {
    kind: 'disconnected',
    reason: 'server-clock-ended: Browser page suspension invalidated its server clock.'
} as const;
const arena = new ArenaRuntimeTestHarness();
/** The harness's hold on its players' answers, still open when the page is ready. */
const HOLD_OPEN_MS = 500;
const SCHEDULE_CHANGED: ApiMutationFailure = {
    type: 'api-mutation-failure',
    version: 'canonical.v2',
    code: 'group-mutation-rejected',
    status: 400,
    message: 'The schedule has changed. Review it again.',
    issues: null,
    denial: null,
    retry: null
};
let operations: { readonly root: Root; readonly container: HTMLDivElement; };

beforeEach(() => {
    // The page's hooks take `Date.now` at their first render, so the test clock is there before it.
    vi.useFakeTimers();
    arena.reset();
    const container = document.createElement('div');
    document.body.append(container);
    operations = { root: createRoot(container), container };
});

afterEach(async () => {
    await act(async () => operations.root.unmount());
    operations.container.remove();
    await arena.dispose();
});

describe('the host\'s match start', () => {
    it('starts the match after server calls of more than 5 s, and shows it starting until then', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [2_600, 2_600];

        await clickStart('1m');
        expect(readMatchLabel()).toBe('Starting…');
        expect(readEnabledStartButtons()).toEqual([]);
        await pass(5_100);
        expect(readMatchLabel()).toBe('Starting…');
        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();

        await pass(200);
        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ status: 'active', durationMs: 60_000 });
        expect(arena.current?.matchStart).toEqual({ status: 'idle' });
        expect(server.calls).toEqual(['GET', 'POST']);
    });

    it('starts after the players\' whole answer window and slow server calls together', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1'], HOLD_OPEN_MS);
        server.delaysMs = [4_500, 4_500];

        await clickStart('5m');
        await pass(13_000);
        expect(readMatchLabel()).toBe('Starting…');
        expect(server.calls).toEqual(['GET', 'POST']);

        await pass(1_000);
        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ status: 'active', durationMs: 300_000 });
        expect(readRefusal()).toBeUndefined();
    });

    it.each([
        { ageMs: 29_900, starts: true },
        { ageMs: 30_100, starts: false }
    ])('starts at an age of $ageMs ms: $starts', async ({ ageMs, starts }) => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [1_000];
        await clickStart('1m');
        await pass(500);
        // A device clock put forward reads the same as a page that slept.
        vi.setSystemTime(Date.now() + ageMs - 1_000);
        await pass(550);

        expect(arena.current?.arenaSnapshot?.match !== undefined).toBe(starts);
        expect(readRefusal()).toBe(starts ? undefined : NOT_IN_TIME);
    });

    // The match clock catches up with the server in one step, and stands still while the page sleeps.
    it.each([
        { shows: 'the server time 40 s on', elapsedMs: 500, matchStepMs: 40_000, starts: true },
        { shows: 'the time before a sleep of 3 min', elapsedMs: 180_000, matchStepMs: -180_000, starts: false }
    ])('judges the start\'s age by the device while the match clock shows $shows: $starts', async ({ elapsedMs, matchStepMs, starts }) => {
        let stepMs = 0;
        arena.clock = { ...TRUE_DEVICE_CLOCK, nowMatchEpochMs: () => Date.now() + stepMs };
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [1_000];
        await clickStart('1m');
        vi.setSystemTime(Date.now() + elapsedMs);
        stepMs = matchStepMs;
        await pass(1_050);

        expect(arena.current?.arenaSnapshot?.match !== undefined).toBe(starts);
        expect(readRefusal()).toBe(starts ? undefined : NOT_IN_TIME);
    });

    it('waits for its players no longer when the device clock is set back meanwhile', async () => {
        await openScheduledArena([session.sessionId, 'peer-1'], HOLD_OPEN_MS);
        await clickStart('1m');
        await pass(500);
        vi.setSystemTime(Date.now() - 600_000);
        await pass(5_000);

        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ status: 'active' });
    });

    it('asks the server nothing for a start that came too late while it waited for its players', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const server = await openScheduledArena([session.sessionId, 'peer-1'], HOLD_OPEN_MS);
        server.failing = true;
        await clickStart('1m');
        await pass(500);
        vi.setSystemTime(Date.now() + 180_000);
        await pass(8_000);

        expect(server.calls).toEqual([]);
        expect(readRefusal()).toBe(NOT_IN_TIME);
    });

    it.each([
        { moment: 'before the session start was sent', delaysMs: [1_000], calls: ['GET'] },
        { moment: 'after the session start was sent', delaysMs: [0, 1_000], calls: ['GET', 'POST'] }
    ])('ends when the page is hidden $moment, and starts at the next click', async ({ delaysMs, calls }) => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        enterArenaRoom();
        server.delaysMs = [...delaysMs];
        await clickStart('1m');
        await pass(500);

        const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        await emitSocketLifecycle(SUSPENDED);
        await pass(1_000);
        expect(arena.current?.connectionState).toBe('rejoining');
        expect(server.calls).toEqual(calls);
        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();
        expect(readRefusal()).toBe(INTERRUPTED);
        expect(readEnabledStartButtons()).toEqual([]);

        visibility.mockReturnValue('visible');
        await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
        await pass(6_000);
        expect(arena.current?.connectionState).toBe('connected');
        expect(readRefusal()).toBe(`${INTERRUPTED} Start it again.`);
        expect(readEnabledStartButtons()).toEqual(['1m', '3m', '5m']);

        await clickStart('3m');
        await pass(6_000);
        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ status: 'active', durationMs: 180_000 });
        expect(readRefusal()).toBeUndefined();
    });

    it('keeps the start buttons off while the page is not connected', async () => {
        await openScheduledArena([session.sessionId, 'peer-1']);
        expect(readEnabledStartButtons()).toEqual(['1m', '3m', '5m']);
        mockRallar.start.mockReturnValue(new Promise(() => {}));
        await act(async () => arena.current?.reconnect());
        await pass(100);

        expect(arena.current?.connectionState).toBe('rejoining');
        expect(readEnabledStartButtons()).toEqual([]);
    });

    it('starts one match for two quick clicks', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [200, 200, 200, 200];

        // Both clicks reach the buttons of one render, before the page has drawn the first one's "Starting…".
        await act(async () => {
            requireButton(operations.container, '1m').click();
            requireButton(operations.container, '3m').click();
        });
        await pass(2_000);

        expect(server.calls).toEqual(['GET', 'POST']);
        expect(arena.current?.arenaSnapshot?.match?.durationMs).toBe(60_000);
        expect(readRefusal()).toBeUndefined();
    });

    it('does not start for a page that slept for minutes before the session started, and starts at the next click', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [1_000];
        await clickStart('1m');
        await pass(500);

        vi.setSystemTime(Date.now() + 180_000);
        await pass(1_000);

        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();
        expect(server.calls).toEqual(['GET']);
        expect(readRefusal()).toBe(NOT_IN_TIME);
        expect(readEnabledStartButtons()).toEqual(['1m', '3m', '5m']);

        await clickStart('1m');
        expect(readRefusal()).toBeUndefined();
        await pass(100);
        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ status: 'active' });
    });

    it('starts at the next click when the page slept after the server started the session', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [0, 1_000];
        await clickStart('1m');
        await pass(500);
        expect(server.calls).toEqual(['GET', 'POST']);

        vi.setSystemTime(Date.now() + 180_000);
        await pass(1_000);
        expect(server.schedule.startedAtEpochMs).toBeDefined();
        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();
        expect(readRefusal()).toBe(NOT_IN_TIME);

        await clickStart('3m');
        await pass(100);
        expect(server.calls).toEqual(['GET', 'POST', 'GET']);
        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ status: 'active', durationMs: 180_000 });
    });

    it('says that the server did not confirm the start, and starts at the next click', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.failing = true;
        await clickStart('1m');
        await pass(2_000);

        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();
        expect(readRefusal()).toBe('The match did not start: the server did not confirm it. Start it again.');

        server.failing = false;
        await clickStart('1m');
        await pass(100);
        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ status: 'active' });
    });

    it('names the lost connection, not the failed server call, for a start that lost both', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        enterArenaRoom();
        server.delaysMs = [0, 1_000];
        await clickStart('1m');
        await pass(500);
        server.failing = true;
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
        await emitSocketLifecycle(SUSPENDED);
        await pass(3_000);

        expect(readEnabledStartButtons()).toEqual([]);
        expect(readRefusal()).toBe(INTERRUPTED);
    });

    it('forgets a refused start the host dismissed', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.schedule = { ...server.schedule, startsAtEpochMs: Date.now() + 60_000 };
        await clickStart('1m');
        await pass(100);
        expect(readRefusal()).toBeDefined();

        await act(async () => arena.current?.dismissMatchStartRefusal());
        await pass(0);
        expect(readRefusal()).toBeUndefined();
        expect(readEnabledStartButtons()).toEqual(['1m', '3m', '5m']);
    });

    it.each([
        { body: JSON.stringify(SCHEDULE_CHANGED), text: SCHEDULE_CHANGED.message },
        { body: 'refused', text: 'The match did not start: the server refused it.' }
    ])('shows the server\'s refusal of the session start: $text', async ({ body, text }) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.startRefusal = body;
        await clickStart('1m');
        await pass(2_000);

        expect(server.calls).toEqual(['GET', 'POST']);
        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();
        expect(readRefusal()).toBe(text);
    });

    it('shows the scheduled session\'s own refusal', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.schedule = { ...server.schedule, startsAtEpochMs: Date.now() + 60_000 };
        await clickStart('1m');
        await pass(100);

        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();
        expect(readRefusal()).toBe('Wait until the scheduled start time before starting gameplay.');
        expect(readEnabledStartButtons()).toEqual(['1m', '3m', '5m']);
    });

    it('does not start once another director was appointed, and says so', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [1_000];
        await clickStart('1m');
        await pass(500);
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorEpoch: 2 });
        await pass(1_000);

        expect(server.calls).toEqual(['GET']);
        expect(arena.current?.arenaSnapshot?.match).toBeUndefined();
        expect(readRefusal()).toBe(`${INTERRUPTED} Start it again.`);
    });

    it('says so when the page\'s director heartbeat ended before the click', async () => {
        await openScheduledArena([session.sessionId, 'peer-1']);
        mockMatch.sendIntent.mockResolvedValue({ status: 'no-director', reason: 'Director expired' });
        await clickStart('1m');
        await pass(0);

        expect(readRefusal()).toBe(`${INTERRUPTED} Start it again.`);
        expect(readEnabledStartButtons()).toEqual(['1m', '3m', '5m']);
    });

    it('ends without a word when the host leaves the room while it waits', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [1_000];
        await clickStart('1m');
        await pass(500);
        await publishRoom({ ...mockRallar.rooms.state(), currentRoomId: undefined, currentRoomRef: undefined, currentRoom: undefined });
        await pass(1_000);

        expect(server.calls).toEqual(['GET']);
        expect(arena.current?.arenaSnapshot).toBeUndefined();
        expect(arena.current?.matchStart).toEqual({ status: 'idle' });
    });

    it('keeps a match that reached the page while it waited', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [1_000];
        await clickStart('1m');
        await pass(500);
        const held = arena.current?.arenaSnapshot;
        if (!held) {
            throw new Error('Expected the arena before the match.');
        }
        const match = {
            matchId: 'other-match',
            status: 'active',
            enrollment: 'open',
            durationMs: 180_000,
            directorSessionId: 'peer-1',
            startedAtEpochMs: Date.now(),
            endsAtEpochMs: Date.now() + 180_000,
            baseline: {}
        } as const;
        await act(async () => readMatchConfig().onSnapshot?.(toEnvelope('snapshot', { ...held, revision: held.revision + 1, match })));
        await pass(1_000);

        expect(server.calls).toEqual(['GET']);
        expect(arena.current?.arenaSnapshot?.match?.matchId).toBe('other-match');
        expect(readRefusal()).toBeUndefined();
    });

    // A match needs no second player: the host's buttons are on in an empty arena, and enrollment stays open.
    it('starts for the players that are there when it starts, the host alone too', async () => {
        const server = await openScheduledArena([session.sessionId, 'peer-1']);
        server.delaysMs = [1_000];
        await clickStart('1m');
        await pass(500);
        const state = mockRallar.rooms.state();
        const room = state.currentRoom as GroupSnapshot;
        const activeSessions = room.activeSessions.filter((presence) => presence.sessionId !== 'peer-1');
        await publishRoom({ ...state, members: [], currentRoom: { ...room, activeSessions } });
        await pass(1_000);

        expect(arena.current?.arenaSnapshot?.match).toMatchObject({ status: 'active', enrollment: 'open' });
        expect(Object.keys(arena.current?.arenaSnapshot?.match?.baseline ?? {})).toEqual([session.sessionId]);
    });
});

/** The server's side of the room's scheduled session: one live-standby session whose start time has come. */
class ScheduledRoomServer {
    schedule: GroupSessionSchedule = {
        revision: 1,
        liveStandby: true,
        startsAtEpochMs: Date.now() - 1_000,
        cancelledAtEpochMs: null
    };
    /** How long each next call takes; a call without an entry is answered at once. */
    delaysMs: number[] = [];
    failing = false;
    /** The body of the server's refusal of the session start. */
    startRefusal: string | undefined;
    readonly calls: string[] = [];
    private readonly aheadOfElapsedMs = Date.now() - performance.now();

    /** The server's own time, which the page's device clock does not move. */
    private readNowEpochMs(): number {
        return this.aheadOfElapsedMs + performance.now();
    }

    async answer(init: RequestInit | undefined): Promise<Response> {
        const method = init?.method ?? 'GET';
        this.calls.push(method);
        await new Promise((resolve) => setTimeout(resolve, this.delaysMs.shift() ?? 0));
        if (this.failing) {
            return new Response('unavailable', { status: 503 });
        }
        if (method === 'POST' && this.startRefusal !== undefined) {
            return new Response(this.startRefusal, { status: 400 });
        }
        if (method === 'POST') {
            this.schedule = { ...this.schedule, revision: this.schedule.revision + 1, startedAtEpochMs: this.readNowEpochMs() };
            return Response.json({ accepted: true });
        }
        const nowEpochMs = this.readNowEpochMs();
        return Response.json({
            roomRef: arenaRoomRef,
            displayName: 'Scheduled arena',
            schedule: this.schedule,
            timing: toGroupSessionTiming(this.schedule, nowEpochMs),
            serverNowEpochMs: nowEpochMs,
            maxPlayers: 4,
            availableSeats: 1,
            participation: 'admitted',
            isOrganizer: true,
            canEnter: true,
            canReserve: false,
            admissionDenial: null,
            standbyOpen: this.schedule.startedAtEpochMs === undefined,
            attendance: { checkedIn: 2, awaitingEntry: 0, offered: 0, waiting: 0, nextDeadlineEpochMs: null }
        });
    }
}

/**
 * The page directs its scheduled room, asked the room's players for its arena `heldMs` ago, and shows its Ops panel. By
 * default the players' answer window is over.
 */
async function openScheduledArena(playerSessionIds: readonly string[], heldMs = 5_100): Promise<ScheduledRoomServer> {
    const server = new ScheduledRoomServer();
    mockMatch.status.mockReturnValue({
        ...mockMatch.status(),
        started: true,
        localPeerId: session.sessionId,
        directorPeerId: session.sessionId,
        directorIsFresh: true,
        directorEpoch: 1
    });
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    const state = mockRallar.rooms.state();
    const room = state.currentRoom as GroupSnapshot;
    // A page that wakes renews its presence; here the presences outlast the longest sleep.
    const activeSessions = room.activeSessions.map((presence) => ({ ...presence, expiresAtEpochMs: Date.now() + 600_000 }));
    const group = { ...room.group, metadata: { ...room.group.metadata, rallarSessionSchedule: { ...server.schedule } } };
    mockRallar.rooms.state.mockReturnValue({ ...state, currentRoom: { ...room, group, activeSessions } });
    const answerOther = vi.mocked(globalThis.fetch).getMockImplementation();
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) =>
        String(url).includes('/session') ? await server.answer(init) : await answerOther!(url, init)
    );
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    let simulation = createInitialArenaState(44, Date.now());
    for (const sessionId of playerSessionIds) {
        simulation = upsertPlayerPose(simulation, createPlayerPoseFixture(sessionId, 1, Date.now()), Date.now());
    }
    await act(async () => readMatchConfig().onSnapshot?.(toEnvelope('snapshot', toArenaSnapshot(simulation, 'arena-1', Date.now()))));
    // The arena's other players answer nothing, so the page's hold ends with its reconnect window.
    await act(async () => void readMatchConfig().readSnapshot?.());
    await act(async () => void await vi.advanceTimersByTimeAsync(heldMs));
    mockMatch.sendIntent.mockImplementation(async (payload) => {
        await readMatchConfig().onIntent?.(toEnvelope('intent', payload as GameRealtimeMessage));
        return { status: 'sent', transport: 'local' };
    });
    await renderArenaOperations(arena, operations.root);
    return server;
}

/** The tab's room entry holds the arena, so a page that connects again enters it. */
function enterArenaRoom(): void {
    arenaRoomEntry.start();
    arenaRoomEntry.enter({ intent: 'join', roomRef: arenaRoomRef, joinCode: null, participation: 'preserve' });
}

function readMatchConfig() {
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    if (!config) {
        throw new Error('The page created no match.');
    }
    return config;
}

function toEnvelope<T>(kind: 'intent' | 'snapshot', payload: T) {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind,
        roomRef: arenaRoomRef,
        senderId: session.sessionId,
        senderGenerationId: 'generation-local',
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: Date.now(),
        payload
    });
}

async function publishRoom(state: ReturnType<typeof mockRallar.rooms.state>): Promise<void> {
    mockRallar.rooms.state.mockReturnValue(state);
    await act(async () => {
        for (const [listener] of mockRallar.rooms.onChange.mock.calls) {
            listener(state);
        }
    });
}

async function pass(ms: number): Promise<void> {
    await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
    });
    await renderArenaOperations(arena, operations.root);
}

async function clickStart(label: string): Promise<void> {
    await act(async () => requireButton(operations.container, label).click());
    await renderArenaOperations(arena, operations.root);
}

function readMatchLabel(): string | null | undefined {
    return operations.container.querySelector('.match-panel strong')?.textContent;
}

function readRefusal(): string | null | undefined {
    return operations.container.querySelector('.match-panel [role="alert"]')?.textContent;
}

function readEnabledStartButtons(): string[] {
    return ['1m', '3m', '5m'].filter((label) => !requireButton(operations.container, label).disabled);
}
