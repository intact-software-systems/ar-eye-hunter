import { describe, expect, it } from 'vitest';

import type { PlayerHitAccepted, ShotAccepted } from '@ar-eye-hunter/arena-contracts.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import type { ArenaCombatTickMessage } from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import {
    ARENA_COMBAT_TICK_MAX_BYTES,
    ARENA_COMBAT_TICK_MS,
    ArenaCombatTick
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-runtime/match/arena-combat-tick.ts';

describe('the tick that collects a director\'s shots and judged hits', () => {
    it('sends everything of one tick as one message, a tick after its first entry', () => {
        const { tick, clock, sent } = createTick();
        tick.addShot(createShot(1));
        clock.advance(100);
        tick.addHit(createHit(1));
        tick.addShot(createShot(2));
        clock.advance(ARENA_COMBAT_TICK_MS - 101);
        expect(sent).toEqual([]);

        clock.advance(1);

        expect(sent.map(toSeqs)).toEqual([{ shots: [1, 2], hits: [1] }]);
        clock.advance(10 * ARENA_COMBAT_TICK_MS);
        expect(sent).toHaveLength(1);
    });

    it('keeps the hits in the order they were judged', () => {
        const { tick, clock, sent } = createTick();
        [3, 1, 2].forEach((seq) => tick.addHit(createHit(seq)));
        clock.advance(ARENA_COMBAT_TICK_MS);

        expect(sent.map(toSeqs)).toEqual([{ shots: [], hits: [3, 1, 2] }]);
    });

    it('sends eight messages a second under steady fire', () => {
        const { tick, clock, sent } = createTick();
        for (let seq = 1; seq <= 40; seq += 1) {
            tick.addShot(createShot(seq));
            clock.advance(25);
        }

        expect(sent).toHaveLength(8);
    });

    it('divides a tick that would be too large, and keeps the order', () => {
        const { tick, clock, sent } = createTick();
        const seqs = Array.from({ length: 200 }, (_, index) => index + 1);
        seqs.forEach((seq) => tick.addShot(createShot(seq, 'é'.repeat(500))));
        expect(sent.length).toBeGreaterThan(1);
        clock.advance(ARENA_COMBAT_TICK_MS);

        sent.forEach(({ shots }) => {
            const bytes = shots.reduce((sum, shot) => sum + new TextEncoder().encode(JSON.stringify(shot)).length, 0);
            expect(bytes).toBeLessThanOrEqual(ARENA_COMBAT_TICK_MAX_BYTES);
        });
        expect(sent.flatMap((message) => toSeqs(message).shots)).toEqual(seqs);
    });

    it('sends an entry that is too large by itself in a tick of its own', () => {
        const { tick, clock, sent } = createTick();
        tick.addHit(createHit(1));
        tick.addShot(createShot(2, 'x'.repeat(ARENA_COMBAT_TICK_MAX_BYTES)));
        tick.addHit(createHit(3));
        clock.advance(ARENA_COMBAT_TICK_MS);

        expect(sent.map(toSeqs)).toEqual([{ shots: [], hits: [1] }, { shots: [2], hits: [] }, { shots: [], hits: [3] }]);
    });

    it('sends an open tick with the next entry when a hidden page\'s timer is late', () => {
        const { tick, clock, sent } = createTick();
        tick.addShot(createShot(1));
        clock.advanceWithoutTimers(ARENA_COMBAT_TICK_MS);
        tick.addHit(createHit(1));

        expect(sent.map(toSeqs)).toEqual([{ shots: [1], hits: [1] }]);
        clock.advance(ARENA_COMBAT_TICK_MS);
        expect(sent).toHaveLength(1);
    });

    it('sends the open tick when asked, and nothing when none is open', () => {
        const { tick, sent } = createTick();
        tick.publishOpen();
        tick.addHit(createHit(1));
        tick.publishOpen();
        tick.publishOpen();

        expect(sent.map(toSeqs)).toEqual([{ shots: [], hits: [1] }]);
    });

    it('holds nothing back while collecting is suspended, and collects again afterwards', () => {
        const { tick, clock, sent } = createTick();
        tick.addShot(createShot(1));
        const resume = tick.suspend();
        tick.addShot(createShot(2));
        expect(sent.map(toSeqs)).toEqual([{ shots: [1], hits: [] }, { shots: [2], hits: [] }]);

        // A hand-over and a leave can overlap: the page collects again once both have ended.
        const resumeLeave = tick.suspend();
        resume();
        resume();
        tick.addShot(createShot(0));
        expect(sent.splice(2).map(toSeqs)).toEqual([{ shots: [0], hits: [] }]);

        resumeLeave();
        tick.addShot(createShot(3));
        expect(sent).toHaveLength(2);
        clock.advance(ARENA_COMBAT_TICK_MS);
        expect(sent).toHaveLength(3);
    });
});

/** Runs its timers only through `advance`; a hidden page's clock moves on while its timers wait. */
class ManualClock implements Timers {
    private now = 0;
    private readonly pending = new Set<Readonly<{ run: () => void; dueMs: number; }>>();

    nowMs = (): number => this.now;

    schedule = (run: () => void | Promise<void>, delayMs: number): () => void => {
        const timer = { run: () => void run(), dueMs: this.now + delayMs };
        this.pending.add(timer);
        return () => void this.pending.delete(timer);
    };

    advanceWithoutTimers(elapsedMs: number): void {
        this.now += elapsedMs;
    }

    advance(elapsedMs: number): void {
        this.now += elapsedMs;
        for (const timer of [...this.pending].filter(({ dueMs }) => dueMs <= this.now)) {
            this.pending.delete(timer);
            timer.run();
        }
    }
}

function createTick() {
    const clock = new ManualClock();
    const sent: ArenaCombatTickMessage[] = [];
    const tick = new ArenaCombatTick({ timers: clock, publish: (message) => sent.push(message) });
    return { tick, clock, sent };
}

function toSeqs({ shots, hits }: ArenaCombatTickMessage) {
    return { shots: shots.map(({ shot }) => shot.seq), hits: hits.map(({ intent }) => intent.shot.seq) };
}

function createShot(seq: number, username = 'player'): ShotAccepted {
    return { shot: { seq, username } } as ShotAccepted;
}

function createHit(seq: number): PlayerHitAccepted {
    return { intent: { shot: { seq } } } as PlayerHitAccepted;
}
