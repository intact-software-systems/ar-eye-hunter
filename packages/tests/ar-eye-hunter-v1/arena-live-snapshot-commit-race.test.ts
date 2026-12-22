// @vitest-environment happy-dom
import { act } from 'react';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';
import {
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';

import type { ArenaSimulationState, ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { applyArenaRematchCommand, type ArenaRematchCommand } from '@ar-eye-hunter/arena-rematch.ts';
import {
    createInitialArenaState,
    hydrateArenaSnapshot,
    spawnWeaponPickup,
    toArenaSnapshot,
    upsertPlayerPose
} from '@ar-eye-hunter/simulation.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import { readRallarGameParticipants } from '@shared/rallar-game/read-rallar-game-participants.ts';
import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

const GUEST = 'peer-b';
const OTHER_PLAYER = 'peer-1';
const actEnvironment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; };

const arena = new ArenaRuntimeTestHarness();
beforeEach(() => arena.reset());
afterEach(async () => {
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
    await arena.dispose();
    mockMatch.publishSnapshot.mockReset();
});

/**
 * React runs a commit's effects in a later task than the commit, so a message can be accepted between the two.
 * What the director accepted there must stay the arena its next change is built on.
 */
describe('a change the director accepts between a commit and that commit\'s effects', () => {
    it('stays in the arena the next accepted pose is built on', async () => {
        await mountDirectorWithReadyGuest();

        const committed = await runAtCommits([
            () => receiveGuestCancel(),
            () => receiveGuestPose(4)
        ], 3);

        expect(committed.map(isGuestReady)).toEqual([true, false, false]);
        expect(guestSeq(committed.at(-1))).toBe(4);
    });

    it('refuses the renderer\'s advance of the arena the change replaced', async () => {
        await mountDirectorWithReadyGuest();
        let rendered: ArenaSnapshot | undefined;
        let published: boolean | undefined;

        const committed = await runAtCommits([
            (snapshot) => {
                rendered = snapshot;
                receiveGuestCancel();
            },
            () => {
                const advanced = toArenaSnapshot(spawnWeaponPickup(hydrateArenaSnapshot(rendered!), Date.now()), 'arena-1', Date.now());
                published = arena.current!.publishArenaSnapshot(advanced, rendered);
                receiveGuestPose(4);
            }
        ], 3);

        expect(published).toBe(false);
        expect(isGuestReady(committed.at(-1))).toBe(false);
    });

    it('is kept together with a pose frame received just before it', async () => {
        await mountDirectorWithReadyGuest();

        const committed = await runAtCommits([
            () => {
                receivePoseFrame(OTHER_PLAYER);
                receiveGuestCancel();
            },
            () => receiveGuestPose(4)
        ], 3);

        const last = committed.at(-1);
        expect(isGuestReady(last)).toBe(false);
        expect(last?.players.map((player) => player.sessionId)).toContain(OTHER_PLAYER);
    });
});

async function mountDirectorWithReadyGuest(): Promise<void> {
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: session.sessionId, directorIsFresh: true });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    const ready = toArenaSnapshot(createReadyGuestArena(), 'arena-1', Date.now());
    await act(async () => {
        expect(arena.current!.publishArenaSnapshot(ready, undefined)).toBe(true);
    });
}

/**
 * Accepts a guest pose, whose commit starts the race, and runs `steps[n]` in the microtask after commit n: before the
 * task that runs the commit's effects. Returns the first `commitCount` or more snapshots React committed.
 */
async function runAtCommits(
    steps: readonly ((snapshot: ArenaSnapshot | undefined) => void)[],
    commitCount: number
): Promise<readonly (ArenaSnapshot | undefined)[]> {
    // `act` would run each commit's effects at once and close the gap under test.
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    const committed: (ArenaSnapshot | undefined)[] = [];
    arena.onSnapshotCommit = (snapshot) => {
        const step = steps[committed.length];
        committed.push(snapshot);
        if (step) {
            queueMicrotask(() => step(snapshot));
        }
    };
    receiveGuestPose(3);
    await vi.waitFor(() => expect(committed.length).toBeGreaterThanOrEqual(commitCount));
    return committed;
}

function receiveGuestPose(seq: number): void {
    const config = readMatchConfig();
    void config.onInput?.(createGuestEnvelope('input', seq, {
        protocol: 'ar-eye-hunter.v1',
        kind: 'player-pose-intent',
        pose: createPlayerPoseFixture(GUEST, seq, Date.now())
    }));
}

function receivePoseFrame(sessionId: string): void {
    void readMatchConfig().onLive?.(createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind: 'live',
        roomRef: arenaRoomRef,
        senderId: session.sessionId,
        senderGenerationId: `generation-${session.sessionId}`,
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: Date.now(),
        payload: {
            protocol: 'ar-eye-hunter.v1' as const,
            kind: 'director-pose-frame' as const,
            poses: [createPlayerPoseFixture(sessionId, 1, Date.now())]
        }
    }));
}

function receiveGuestCancel(): void {
    const config = readMatchConfig();
    void config.onIntent?.(createGuestEnvelope('intent', 1, {
        protocol: 'ar-eye-hunter.v1',
        kind: 'match-rematch-intent',
        command: createGuestReadyCommand(false)
    }));
}

function readMatchConfig() {
    return vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
}

function createGuestEnvelope(kind: 'input' | 'intent', seq: number, payload: GameRealtimeMessage) {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind,
        roomRef: arenaRoomRef,
        senderId: GUEST,
        senderGenerationId: `generation-${GUEST}`,
        seq,
        directorEpoch: 1,
        sentAtEpochMs: Date.now(),
        payload
    });
}

function createReadyGuestArena(): ArenaSimulationState {
    const nowEpochMs = Date.now();
    const withGuest = upsertPlayerPose(createInitialArenaState(44, nowEpochMs), createPlayerPoseFixture(GUEST, 1, nowEpochMs), nowEpochMs);
    const completed: ArenaSimulationState = {
        ...withGuest,
        match: {
            matchId: 'completed',
            status: 'complete',
            enrollment: 'open',
            durationMs: 60_000,
            directorSessionId: session.sessionId,
            startedAtEpochMs: nowEpochMs - 60_001,
            endsAtEpochMs: nowEpochMs - 1,
            completedAtEpochMs: nowEpochMs,
            baseline: {},
            results: [{ sessionId: GUEST, username: GUEST, scoreDelta: 0, killsDelta: 0, deathsDelta: 0, rank: 1 }]
        }
    };
    return applyArenaRematchCommand(completed, createGuestReadyCommand(true), {
        nowEpochMs,
        leaderSessionId: session.sessionId,
        participants: readParticipants()
    }).right!.state;
}

function createGuestReadyCommand(ready: boolean): ArenaRematchCommand {
    return {
        kind: 'ready',
        ready,
        sessionId: GUEST,
        completedGameId: 'completed',
        settingsKey: 'duration:60000:0',
        participationKey: readParticipants().find((player) => player.sessionId === GUEST)!.participationKey
    };
}

function readParticipants() {
    return readRallarGameParticipants(mockRallar.rooms.state().currentRoom, Date.now());
}

function isGuestReady(snapshot: ArenaSnapshot | undefined): boolean | undefined {
    return snapshot?.match?.rematch?.preparation.players.find((player) => player.sessionId === GUEST)?.ready;
}

function guestSeq(snapshot: ArenaSnapshot | undefined): number | undefined {
    return snapshot?.players.find((player) => player.sessionId === GUEST)?.seq;
}
