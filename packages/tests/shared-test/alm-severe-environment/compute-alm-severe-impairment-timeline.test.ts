import { describe, expect, it } from 'vitest';

import {
    computeAlmSevereImpairmentTimeline,
    type AlmSevereImpairmentChange
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/compute-alm-severe-impairment-timeline.ts';
import type { AlmSevereConditionName } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';

import { toAlmSevereTestCondition } from './alm-severe-test-conditions.ts';

const RUN_SEEDS = Array.from({ length: 100 }, (_, index) => index + 1);
const UNIMPAIRED = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 0
};

interface StallSpan {
    readonly startMs: number;
    readonly endMs: number;
}

function computeTimeline(
    conditionName: AlmSevereConditionName,
    runSeed: number,
    badPhaseMs: number
): readonly AlmSevereImpairmentChange[] {
    return computeAlmSevereImpairmentTimeline({
        condition: toAlmSevereTestCondition(conditionName),
        runSeed,
        badPhaseMs
    });
}

/** Each stall with the change right after it, which must be the one that ends it. */
function toStallSpans(timeline: readonly AlmSevereImpairmentChange[]): readonly StallSpan[] {
    return timeline.flatMap((change, index) => {
        if (change.kind !== 'stall') {
            return [];
        }
        const next = timeline[index + 1];
        expect(next?.kind).toBe('resume');
        return [{ startMs: change.offsetMs, endMs: next?.offsetMs ?? NaN }];
    });
}

function toStretchSeeds(timeline: readonly AlmSevereImpairmentChange[]): readonly number[] {
    return timeline.flatMap((change) => change.kind === 'impair' || change.kind === 'resume' ? [change.impairment.datagram.seed] : []);
}

/** What "poor" does to both relays in one stretch. */
function toPoorImpairment(seed: number): object {
    const stream = { latencyMs: 100, jitterMs: 300, lossRatio: 0, bytesPerSecond: 'uncapped', queueLimitMs: 'unbounded', seed };
    return { stream, datagram: { ...stream, lossRatio: 0.05 } };
}

describe('computeAlmSevereImpairmentTimeline', () => {
    /**
     * Worked out outside this code, from the generator's first numbers for seed 101, of which its own test pins the
     * first four: 0.13565, 0.76480, 0.54061, 0.64302, 0.38408, 0.69336, 0.58752, 0.96333, 0.22859. They are used in
     * turn as a spacing, 7,500 + floor(draw x 15,001), and a length, 1,000 + floor(draw x 4,001). So the first stall
     * starts at 7,500 + 2,034 = 9,534 and lasts 1,000 + 3,059 = 4,059; the second starts 7,500 + 8,109 after the
     * first did. The fifth would start at 65,646, past the end. The seeds are the 32-bit FNV-1a hashes of
     * `101/stretch-1` to `101/stretch-5`.
     */
    it('is this one for "poor" over 60 s with seed 101', () => {
        expect(computeTimeline('poor', 101, 60_000)).toEqual([
            { kind: 'impair', offsetMs: 0, impairment: toPoorImpairment(3_301_088_051) },
            { kind: 'stall', offsetMs: 9534 },
            { kind: 'resume', offsetMs: 13_593, impairment: toPoorImpairment(3_317_865_670) },
            { kind: 'stall', offsetMs: 25_143 },
            { kind: 'resume', offsetMs: 28_715, impairment: toPoorImpairment(3_334_643_289) },
            { kind: 'stall', offsetMs: 38_404 },
            { kind: 'resume', offsetMs: 42_178, impairment: toPoorImpairment(3_351_420_908) },
            { kind: 'stall', offsetMs: 54_717 },
            { kind: 'resume', offsetMs: 59_571, impairment: toPoorImpairment(3_368_198_527) },
            { kind: 'restore', offsetMs: 60_000, impairment: { stream: UNIMPAIRED, datagram: UNIMPAIRED } }
        ]);
    });

    it.each([59_571, 59_000, 54_000])('leaves out, and does not shorten, a stall that would not end within %i ms', (badPhaseMs) => {
        const timeline = computeTimeline('poor', 101, badPhaseMs);

        expect(toStallSpans(timeline)).toEqual([
            { startMs: 9534, endMs: 13_593 },
            { startMs: 25_143, endMs: 28_715 },
            { startMs: 38_404, endMs: 42_178 }
        ]);
        expect(timeline.at(-1)).toMatchObject({ kind: 'restore', offsetMs: badPhaseMs });
    });

    it.each(
        [
            { name: 'poor', badPhaseMs: 60_000, length: [1000, 5000], spacing: [7500, 22_500] },
            { name: 'mobile-like', badPhaseMs: 150_000, length: [500, 2000], spacing: [15_000, 45_000] }
        ] as const
    )('keeps every stall of "$name" whole, apart and inside the bad phase', ({ name, badPhaseMs, length, spacing }) => {
        for (const runSeed of RUN_SEEDS) {
            const timeline = computeTimeline(name, runSeed, badPhaseMs);
            const spans = toStallSpans(timeline);
            spans.forEach(({ startMs, endMs }, index) => {
                const previous = spans[index - 1] ?? { startMs: 0, endMs: 0 };
                expect(startMs).toBeGreaterThan(previous.endMs);
                expect(startMs - previous.startMs).toBeGreaterThanOrEqual(spacing[0]);
                expect(startMs - previous.startMs).toBeLessThanOrEqual(spacing[1]);
                expect(endMs - startMs).toBeGreaterThanOrEqual(length[0]);
                expect(endMs - startMs).toBeLessThanOrEqual(length[1]);
                expect(endMs).toBeLessThan(badPhaseMs);
            });
            expect(timeline.at(-1)).toMatchObject({ kind: 'restore', offsetMs: badPhaseMs });
        }
    });

    it('is the same for the same seed and another for another', () => {
        const timelines = RUN_SEEDS.map((runSeed) => JSON.stringify(computeTimeline('poor', runSeed, 60_000)));

        expect(RUN_SEEDS.map((runSeed) => JSON.stringify(computeTimeline('poor', runSeed, 60_000)))).toEqual(timelines);
        expect(new Set(timelines).size).toBe(RUN_SEEDS.length);
    });

    it('gives every stretch of a run, and of runs with neighbouring seeds, a valid seed of its own', () => {
        const seeds = RUN_SEEDS.flatMap((runSeed) => toStretchSeeds(computeTimeline('mobile-like', runSeed, 150_000)));

        expect(seeds.length).toBeGreaterThan(RUN_SEEDS.length);
        expect(new Set(seeds).size).toBe(seeds.length);
        expect(seeds.filter((seed) => !Number.isInteger(seed) || seed < 0 || seed >= 2 ** 32)).toEqual([]);
    });

    it('changes nothing under "good"', () => {
        expect(computeTimeline('good', 101, 60_000)).toEqual([]);
    });

    it.each(['narrow', 'past-the-limit'] as const)('sets "%s" once and restores it, without a stall', (name) => {
        expect(computeTimeline(name, 101, 60_000).map(({ kind, offsetMs }) => ({ kind, offsetMs }))).toEqual([
            { kind: 'impair', offsetMs: 0 },
            { kind: 'restore', offsetMs: 60_000 }
        ]);
    });
});
