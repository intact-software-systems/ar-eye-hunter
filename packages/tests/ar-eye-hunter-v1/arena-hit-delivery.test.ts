// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arenaRoomRef, ArenaRuntimeTestHarness, mockMatch, waitForState } from './arena-runtime-test-harness.ts';

import type { ArenaSnapshot, PlayerHitAccepted } from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialArenaState, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { createRallarGameEnvelope, type RallarGameSendResult } from '@shared-web/game/mod.ts';
import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

type ArenaMatchConfig = Parameters<typeof createArenaRallarGameMatch>[0];

const ATTACKER = 'peer-1';
const TARGET = 'target';
/** What a send over the snapshot lane takes while no player has the lane open (`ARENA_RALLAR_DEFAULTS`). */
const SHUT_LANE_WAIT_MS = 1_000;
const HIT_INTERVAL_MS = 200;
const HIT_COUNT = 25;

/** The director's way out: what it sent, and how each send ends. */
class DirectorEgress {
    readonly hits: PlayerHitAccepted[] = [];
    readonly snapshots: ArenaSnapshot[] = [];
    openSends = 0;
    mostOpenSends = 0;
    sendSnapshot: () => Promise<RallarGameSendResult> = async () => ({ status: 'sent' });
    sendHit: (accepted: PlayerHitAccepted) => Promise<void> = async () => {};

    install(): void {
        mockMatch.publishEvent.mockImplementation(async (event) => {
            if (event.kind === 'director-player-hit-accepted') {
                this.hits.push(event.accepted);
                await this.sendHit(event.accepted);
            }
            return { status: 'sent' };
        });
        mockMatch.publishSnapshot.mockImplementation(async (snapshot: ArenaSnapshot) => {
            this.snapshots.push(snapshot);
            this.openSends += 1;
            this.mostOpenSends = Math.max(this.mostOpenSends, this.openSends);
            try {
                return await this.sendSnapshot();
            }
            finally {
                this.openSends -= 1;
            }
        });
    }
}

describe('the hits a director judges while it sends its arena', () => {
    const arena = new ArenaRuntimeTestHarness();
    let egress: DirectorEgress;

    beforeEach(() => {
        arena.reset();
        egress = new DirectorEgress();
        egress.install();
    });
    afterEach(async () => {
        await arena.dispose();
        mockMatch.publishEvent.mockReset().mockResolvedValue({ status: 'sent' });
        mockMatch.publishSnapshot.mockReset();
    });

    it('judges five hits a second in time while no player has the snapshot lane open', async () => {
        const config = await mountDirector(arena);
        egress.sendSnapshot = async () => {
            await new Promise((resolve) => setTimeout(resolve, SHUT_LANE_WAIT_MS));
            return { status: 'not-ready', transport: 'realtime' };
        };
        // The page's socket hands over one message after the other.
        let socket = Promise.resolve();
        for (let seq = 1; seq <= HIT_COUNT; seq += 1) {
            const hit = createHit(seq);
            socket = socket.then(async () => await config.onIntent?.(hit));
            await advance(HIT_INTERVAL_MS);
        }
        const heldAtLastHit = arena.current?.arenaSnapshot?.revision;
        await advance(2 * SHUT_LANE_WAIT_MS);

        expect(arena.current?.playerHitRefusals).toEqual({});
        expect(egress.hits.map((hit) => hit.intent.shot.seq)).toEqual(Array.from({ length: HIT_COUNT }, (_, index) => index + 1));
        expect(egress.mostOpenSends).toBe(1);
        expect(egress.snapshots.at(-1)?.revision).toBe(heldAtLastHit);
        expect(toRevisions(egress.snapshots)).toEqual(toRevisions(egress.snapshots).toSorted((left, right) => left - right));
        await socket;
    });

    it('sends no older arena after a newer one when the first of two hits is announced last', async () => {
        const config = await mountDirector(arena);
        const firstAnnounced = Promise.withResolvers<void>();
        egress.sendHit = async (accepted) => accepted.intent.shot.seq === 1 ? await firstAnnounced.promise : undefined;
        await act(async () => void config.onIntent?.(createHit(1)));
        await act(async () => config.onIntent?.(createHit(2)));
        await act(async () => firstAnnounced.resolve());

        const newest = arena.current!.arenaSnapshot!.revision;
        expect(toRevisions(egress.snapshots)).toEqual([newest, newest]);
    });

    it('shows a send that failed, and still sends the arena of the hits after it', async () => {
        const config = await mountDirector(arena);
        const failed = Promise.withResolvers<RallarGameSendResult>();
        egress.sendSnapshot = async () => await failed.promise;
        for (const seq of [1, 2, 3]) {
            await act(async () => void config.onIntent?.(createHit(seq)));
        }
        egress.sendSnapshot = async () => ({ status: 'sent' });
        await act(async () => failed.reject(new Error('The snapshot lane broke.')));

        expect(arena.current?.transportDiagnostics.error).toBe('The snapshot lane broke.');
        expect(egress.hits).toHaveLength(3);
        expect(egress.snapshots).toHaveLength(2);
        expect(egress.snapshots.at(-1)?.revision).toBe(arena.current?.arenaSnapshot?.revision);
    });
});

/** A page that directs its room, with more targets in one place than the shots of the test bring down. */
async function mountDirector(arena: ArenaRuntimeTestHarness): Promise<ArenaMatchConfig> {
    await arena.render();
    await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
    vi.useFakeTimers({ now: Date.now() });
    const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
    if (!config) {
        throw new Error('The connected arena has no match.');
    }
    await act(async () => config.onSnapshot?.(toEnvelope('snapshot', 'director-session', createDuelArena())));
    return config;
}

function createDuelArena(): ArenaSnapshot {
    const now = Date.now();
    const attacker = { ...createPlayerPoseFixture(ATTACKER, 1, now), position: [0, 1.72, 0] as const };
    const target = createPlayerPoseFixture(TARGET, 1, now);
    const state = [attacker, { ...target, position: [0, 1.72, 9] as const, vitals: { ...target.vitals!, health: 10_000 } }]
        .reduce((arena, pose) => upsertPlayerPose(arena, pose, now), createInitialArenaState(44, now));
    return toArenaSnapshot(state, arenaRoomRef.groupId, now);
}

function createHit(seq: number) {
    const sentAtEpochMs = Date.now();
    return toEnvelope<GameRealtimeMessage>('intent', ATTACKER, {
        protocol: 'ar-eye-hunter.v1',
        kind: 'player-hit-intent',
        intent: {
            shot: {
                sessionId: ATTACKER,
                username: ATTACKER,
                color: '#00ffaa',
                origin: [0, 1.72, 0],
                direction: [0, 0, 1],
                seq,
                sentAtEpochMs,
                weaponKind: 'pulse-rifle'
            },
            targetSessionId: TARGET,
            predictedImpact: [0, 1.72, 9],
            sentAtEpochMs
        }
    });
}

function toEnvelope<T>(kind: 'intent' | 'snapshot', senderId: string, payload: T) {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind,
        roomRef: arenaRoomRef,
        senderId,
        senderGenerationId: `generation-${senderId}`,
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs: Date.now(),
        payload
    });
}

function toRevisions(snapshots: readonly ArenaSnapshot[]): readonly number[] {
    return snapshots.map((snapshot) => snapshot.revision);
}

async function advance(elapsedMs: number): Promise<void> {
    await act(async () => void await vi.advanceTimersByTimeAsync(elapsedMs));
}
