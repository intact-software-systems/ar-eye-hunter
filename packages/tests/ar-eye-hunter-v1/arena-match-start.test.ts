// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createInitialArenaState, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { GroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    renderArenaOperations,
    requireButton,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

// The harness registers the mocked match adapter, so it is imported first.
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

/**
 * The host's start in a scheduled room, through the page's own Ops buttons (D1234). The room's two session calls, the
 * preview and the session start, are answered by `ScheduledRoomServer` at the test clock.
 */
const arena = new ArenaRuntimeTestHarness();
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
        expect(readRefusal()).toBe('The match did not start: this page was asleep. Start it again.');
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
        expect(readRefusal()).toBe('The match did not start: this page was asleep. Start it again.');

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
        expect(readRefusal()).toBe('The match did not start: this page lost its connection or no longer directs the arena.');
    });

    it('says so when the page\'s director heartbeat ended before the click', async () => {
        await openScheduledArena([session.sessionId, 'peer-1']);
        mockMatch.sendIntent.mockResolvedValue({ status: 'no-director', reason: 'Director expired' });
        await clickStart('1m');
        await pass(0);

        expect(readRefusal()).toBe('The match did not start: this page lost its connection or no longer directs the arena.');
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
    readonly calls: string[] = [];

    async answer(init: RequestInit | undefined): Promise<Response> {
        const method = init?.method ?? 'GET';
        this.calls.push(method);
        await new Promise((resolve) => setTimeout(resolve, this.delaysMs.shift() ?? 0));
        if (this.failing) {
            return new Response('unavailable', { status: 503 });
        }
        if (method === 'POST') {
            this.schedule = { ...this.schedule, revision: this.schedule.revision + 1, startedAtEpochMs: Date.now() };
            return Response.json({ accepted: true });
        }
        const nowEpochMs = Date.now();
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

/** The page directs its scheduled room, has recovered the room's arena from its players, and shows its Ops panel. */
async function openScheduledArena(playerSessionIds: readonly string[]): Promise<ScheduledRoomServer> {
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
    await act(async () => void await vi.advanceTimersByTimeAsync(5_100));
    mockMatch.sendIntent.mockImplementation(async (payload) => {
        await readMatchConfig().onIntent?.(toEnvelope('intent', payload as GameRealtimeMessage));
        return { status: 'sent', transport: 'local' };
    });
    await renderArenaOperations(arena, operations.root);
    return server;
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
