// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { arenaRoomRef, ArenaRuntimeTestHarness, mockMatch, session, waitForState } from './arena-runtime-test-harness.ts';

import type { ArenaLayoutSpec, ArenaSimulationState, PlayerVitalsState, Vec3Tuple } from '@ar-eye-hunter/arena-contracts.ts';
import { FALLBACK_ARENA_LAYOUT } from '@ar-eye-hunter/arena-layout.ts';
import { createInitialArenaState, toArenaSnapshot, upsertPlayerPose } from '@ar-eye-hunter/simulation.ts';
import { createRallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { GameRealtimeMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import { createArenaRallarGameMatch } from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

type ArenaMatchConfig = Parameters<typeof createArenaRallarGameMatch>[0];

const GUEST = 'peer-1';
const TARGET = 'target';
const DIRECTOR = session.sessionId;
const pageOpenedAtEpochMs = Date.now() - 60_000;

/** The target runs sideways, further with each position than a shot at the one before still reaches. */
const STRIDE = 3;
const toPlace = (seq: number): Vec3Tuple => [seq * STRIDE, 1.72, 9];
/** Stands before this place alone. */
const COVERED_SEQ = 7;
const LAYOUT: ArenaLayoutSpec = {
    ...FALLBACK_ARENA_LAYOUT,
    props: [{ ...FALLBACK_ARENA_LAYOUT.props[0]!, position: [COVERED_SEQ * STRIDE, 1.4, 5], size: [2, 2.8, 1] }]
};

describe('where a director looks for the target of a guest\'s shot', () => {
    const arena = new ArenaRuntimeTestHarness();
    let config: ArenaMatchConfig;

    beforeEach(async () => {
        arena.reset();
        // Its three clocks differ, so a place dated by one of them cannot be read by another.
        arena.clock = { ...arena.clock, nowMonotonicMs: () => Date.now() - pageOpenedAtEpochMs };
        directRoom(3);
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)![0];
        vi.useFakeTimers({ now: Date.now(), toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'] });
        const now = Date.now();
        const state = [GUEST, DIRECTOR].reduce<ArenaSimulationState>(
            (held, sessionId) => upsertPlayerPose(held, { ...createPlayerPoseFixture(sessionId, 0, now), position: [0, 1.72, 0] }, now),
            { ...createInitialArenaState(44, now), layout: LAYOUT }
        );
        await act(async () => config.onSnapshot?.(toEnvelope('snapshot', 'director-before', toArenaSnapshot(state, arenaRoomRef.groupId, now))));
    });
    afterEach(async () => {
        await arena.dispose();
        mockMatch.publishEvent.mockReset().mockResolvedValue({ status: 'sent' });
    });

    it.each([
        { player: 'another guest', targetSessionId: TARGET },
        { player: 'the director\'s own player', targetSessionId: DIRECTOR }
    ])('counts a shot at the place where the guest was shown $player, who stays where they are now', async ({ targetSessionId }) => {
        await runTarget([1, 2], targetSessionId);

        await shoot(GUEST, { shownSeq: 1, at: toPlace(1), targetSessionId });

        const target = arena.current?.arenaSnapshot?.players.find((player) => player.sessionId === targetSessionId);
        expect(arena.current?.playerHitRefusals).toEqual({});
        expect(target).toMatchObject({ position: toPlace(2), vitals: { health: 96.4 } });
    });

    it('counts no shot at the place where the target is now when the guest was shown another one', async () => {
        await runTarget([1, 2]);
        await shoot(GUEST, { shownSeq: 1, at: toPlace(2) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
    });

    it('goes back no further than the place the director held 150 ms ago', async () => {
        await runTarget([1, 2, 3, 4, 5]);
        await act(async () => void await vi.advanceTimersByTimeAsync(50));

        await shoot(GUEST, { shownSeq: 1, at: toPlace(2) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });

        await shoot(GUEST, { shownSeq: 1, at: toPlace(3) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
    });

    it.each([
        { named: 'no place', shownSeq: undefined },
        { named: 'a place the director never took', shownSeq: 9 }
    ])('looks where the target is now for a shot that names $named', async ({ shownSeq }) => {
        await runTarget([1, 2]);
        await shoot(GUEST, { shownSeq, at: toPlace(1) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
        await shoot(GUEST, { shownSeq, at: toPlace(2) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
    });

    it('looks where the target is now for the director\'s own shots', async () => {
        await runTarget([1, 2]);
        await shoot(DIRECTOR, { shownSeq: 1, at: toPlace(1) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
    });

    it('counts no shot at a target that is eliminated now', async () => {
        await runTarget([1]);
        await sendTarget(2, { health: 0, maxHealth: 100, kills: 0, deaths: 1, deadUntilEpochMs: Date.now() + 5_000 });
        await shoot(GUEST, { shownSeq: 1, at: toPlace(1) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'dead-player': 1 });
    });

    it('counts no shot whose target was behind cover where the guest was shown it', async () => {
        await runTarget([COVERED_SEQ, COVERED_SEQ + 1]);
        await shoot(GUEST, { shownSeq: COVERED_SEQ, at: toPlace(COVERED_SEQ) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
        await shoot(GUEST, { shownSeq: COVERED_SEQ + 1, at: toPlace(COVERED_SEQ + 1) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
    });

    it('takes no place from a position that is from before the target\'s return', async () => {
        const returned = { health: 100, maxHealth: 100, kills: 0, deaths: 1, respawnedAtEpochMs: Date.now() };
        await sendTarget(1, returned);
        await sendTarget(2, { ...returned, deaths: 0, respawnedAtEpochMs: undefined });
        await shoot(GUEST, { shownSeq: 2, at: toPlace(2) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
        await shoot(GUEST, { shownSeq: 2, at: toPlace(1) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
    });

    it('knows no earlier place once another page has directed the room in between', async () => {
        await runTarget([1, 2]);
        directRoom(5);
        await shoot(GUEST, { shownSeq: 1, at: toPlace(1) });
        expect(arena.current?.playerHitRefusals).toEqual({ 'missed-player': 1 });
    });

    function directRoom(directorEpoch: number): void {
        mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorEpoch });
    }

    /** One position each 50 ms, as a page at full pace sends them; the last one has just come. */
    async function runTarget(seqs: readonly number[], sessionId = TARGET): Promise<void> {
        for (const seq of seqs) {
            await act(async () => void await vi.advanceTimersByTimeAsync(50));
            await sendTarget(seq, undefined, sessionId);
        }
    }

    async function sendTarget(seq: number, vitals?: PlayerVitalsState, sessionId = TARGET): Promise<void> {
        const pose = createPlayerPoseFixture(sessionId, seq, Date.now());
        await act(async () =>
            config.onInput?.(toEnvelope('input', sessionId, {
                protocol: 'ar-eye-hunter.v1',
                kind: 'player-pose-intent',
                pose: { ...pose, position: toPlace(seq), vitals: vitals ?? pose.vitals }
            }))
        );
    }

    async function shoot(
        sessionId: string,
        { shownSeq, at, targetSessionId = TARGET }: Readonly<{ shownSeq: number | undefined; at: Vec3Tuple; targetSessionId?: string; }>
    ): Promise<void> {
        const sentAtEpochMs = Date.now();
        await act(async () =>
            config.onIntent?.(toEnvelope<GameRealtimeMessage>('intent', sessionId, {
                protocol: 'ar-eye-hunter.v1',
                kind: 'player-hit-intent',
                intent: {
                    shot: {
                        sessionId,
                        username: sessionId,
                        color: '#00ffaa',
                        origin: [at[0], at[1], 0],
                        direction: [0, 0, 1],
                        seq: 1,
                        sentAtEpochMs,
                        weaponKind: 'pulse-rifle'
                    },
                    targetSessionId,
                    targetSeq: shownSeq,
                    predictedImpact: at,
                    sentAtEpochMs
                }
            }))
        );
    }
});

function toEnvelope<T>(kind: 'input' | 'intent' | 'snapshot', senderId: string, payload: T) {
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
