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
    poseChannel,
    session,
    settleDirectorStateRecovery,
    waitForState
} from './arena-runtime-test-harness.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialArenaState, PLAYER_RESPAWN_MS, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';
import { createRelayedPoseMessage } from './relayed-pose-fixture.ts';

const GUESTS = Array.from({ length: 15 }, (_, index) => `guest-${index + 1}`);
const [GUEST] = GUESTS;
const POSE_INTERVAL_MS = 50;

const arena = new ArenaRuntimeTestHarness();
let nowMonotonicMs = 10_000;
beforeEach(() => {
    arena.reset();
    nowMonotonicMs = 10_000;
    arena.clock = { ...arena.clock, nowMonotonicMs: () => nowMonotonicMs };
});
afterEach(async () => {
    await arena.dispose();
    mockMatch.publishSnapshot.mockReset();
});

describe('the director answers a pose that states fewer eliminations than its arena holds', () => {
    it('at once, with the arena that holds the elimination', async () => {
        await directArenaWithEliminated([GUEST]);
        await receivePoses([GUEST], 1, 0);
        expect(answers()).toHaveLength(1);
        expect(answers()[0].players.find((player) => player.sessionId === GUEST)?.vitals).toMatchObject({ health: 0, deaths: 1 });
    });

    it.each([1, 2])('not when the pose counts the elimination, or one more: %d', async (deaths) => {
        await directArenaWithEliminated([GUEST]);
        await receivePoses([GUEST], 1, deaths);
        expect(answers()).toHaveLength(0);
    });

    it('also to a player whose pose arrived through other players\' links', async () => {
        await directArenaWithEliminated([GUEST]);
        await receiveRelayedPose(GUEST, 1, 0);
        expect(answers()).toHaveLength(1);
    });

    it('not while the page, directing anew, asks its players for the room\'s arena, and at once when that ends', async () => {
        await directArenaWithEliminated([GUEST]);
        const { readSnapshot } = readMatchConfig();
        for (const directorIsFresh of [false, true]) {
            mockMatch.status.mockReturnValue({ ...mockMatch.status(), localPeerId: session.sessionId, directorIsFresh });
            readSnapshot!();
        }
        await receivePoses([GUEST], 1, 0);
        expect(answers()).toHaveLength(0);
        await settleDirectorStateRecovery();
        await receivePoses([GUEST], 2, 0);
        expect(answers()).toHaveLength(1);
    });

    it('again only when a whole second has passed', async () => {
        await directArenaWithEliminated([GUEST]);
        await receivePoses([GUEST], 1, 0);
        nowMonotonicMs += 999;
        await receivePoses([GUEST], 2, 0);
        expect(answers()).toHaveLength(1);
        nowMonotonicMs += 1;
        await receivePoses([GUEST], 3, 0);
        expect(answers()).toHaveLength(2);
    });

    it('once a second for as long as the page has not heard, and no more once it has', async () => {
        await directArenaWithEliminated([GUEST]);
        await playPoses([GUEST], { fromSeq: 1, durationMs: 2_500, deaths: 0 });
        expect(answers()).toHaveLength(3);
        await playPoses([GUEST], { fromSeq: 100, durationMs: 2_500, deaths: 1 });
        expect(answers()).toHaveLength(3);
    });

    it('with one snapshot a second for the whole room, however many players have not heard', async () => {
        await directArenaWithEliminated(GUESTS);
        await playPoses(GUESTS, { fromSeq: 1, durationMs: 2_500, deaths: 0 });
        expect(answers()).toHaveLength(3);
        expect(answers()[0].players.filter((player) => player.vitals.deaths === 1)).toHaveLength(GUESTS.length);
    });
});

/** A scheduled snapshot is reliable; an answer, like the one after a hit, is not. */
function answers(): readonly ArenaSnapshot[] {
    return mockMatch.publishSnapshot.mock.calls.filter(([, options]) => options.reliable === false).map(([snapshot]) => snapshot);
}

async function directArenaWithEliminated(sessionIds: readonly string[]): Promise<void> {
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    mockRallar.rooms.state.mockReturnValue({ ...mockRallar.rooms.state(), currentRoom: createRoomOf(sessionIds) });
    mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorPeerId: session.sessionId, directorIsFresh: true });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    const nowEpochMs = Date.now();
    const vitals = { health: 0, maxHealth: 100, kills: 0, deaths: 1, deadUntilEpochMs: nowEpochMs + PLAYER_RESPAWN_MS };
    const state = sessionIds.reduce(
        (held, sessionId) => upsertPlayerPose(held, { ...createPlayerPoseFixture(sessionId, 0, nowEpochMs), vitals }, nowEpochMs),
        createInitialArenaState(44, nowEpochMs)
    );
    await act(async () => {
        expect(arena.current!.publishArenaSnapshot(toArenaSnapshot(state, arenaRoomRef.groupId, nowEpochMs), undefined)).toBe(true);
    });
}

function createRoomOf(sessionIds: readonly string[]) {
    const room = createGroupSnapshotFixture({ ...arenaRoomRef, sessionIds: [session.sessionId, ...sessionIds] });
    return {
        ...room,
        activeSessions: room.activeSessions.map((presence) => ({ ...presence, expiresAtEpochMs: Date.now() + 60_000 }))
    };
}

interface PlayedPoses {
    readonly fromSeq: number;
    readonly durationMs: number;
    readonly deaths: number;
}

async function playPoses(sessionIds: readonly string[], { fromSeq, durationMs, deaths }: PlayedPoses): Promise<void> {
    for (let step = 0; step * POSE_INTERVAL_MS < durationMs; step += 1) {
        await receivePoses(sessionIds, fromSeq + step, deaths);
        nowMonotonicMs += POSE_INTERVAL_MS;
    }
}

function readMatchConfig() {
    return vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
}

function toPoseIntent(sessionId: string, seq: number, deaths: number): GameRealtimeMessage {
    const pose = createPlayerPoseFixture(sessionId, seq, Date.now());
    return { protocol: 'ar-eye-hunter.v1', kind: 'player-pose-intent', pose: { ...pose, vitals: { ...pose.vitals!, deaths } } };
}

async function receiveRelayedPose(sessionId: string, seq: number, deaths: number): Promise<void> {
    const payload = toPoseIntent(sessionId, seq, deaths);
    const message = createRelayedPoseMessage(sessionId, payload);
    await act(async () => {
        await Promise.all([...poseChannel.listeners].map((listener) => listener(payload, message)));
    });
}

async function receivePoses(sessionIds: readonly string[], seq: number, deaths: number): Promise<void> {
    const { onInput } = readMatchConfig();
    await act(async () => {
        for (const sessionId of sessionIds) {
            await onInput!(createRallarGameEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'input',
                roomRef: arenaRoomRef,
                senderId: sessionId,
                senderGenerationId: `${sessionId}-generation`,
                seq,
                directorEpoch: 1,
                payload: toPoseIntent(sessionId, seq, deaths)
            }));
        }
    });
}
