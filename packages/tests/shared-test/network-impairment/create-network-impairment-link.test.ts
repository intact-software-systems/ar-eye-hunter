import { describe, expect, it } from 'vitest';

import {
    createNetworkImpairmentLink,
    type NetworkImpairmentLink,
    type NetworkImpairmentLinkDefinition,
    type NetworkImpairmentUnit,
    type NetworkImpairmentUnitDecision
} from '@shared-test/network-impairment/create-network-impairment-link.ts';
import type { NetworkImpairment } from '@shared-test/network-impairment/network-impairment.ts';

const UNIMPAIRED: NetworkImpairment = {
    latencyMs: 0,
    jitterMs: 0,
    lossRatio: 0,
    bytesPerSecond: 'uncapped',
    queueLimitMs: 'unbounded',
    seed: 20_261_224
};

function createValidLink(definition: NetworkImpairmentLinkDefinition): NetworkImpairmentLink {
    return createNetworkImpairmentLink(definition).fold(
        (issues) => {
            throw new Error(`The test's link definition was refused: ${issues.join('; ')}`);
        },
        (link) => link
    );
}

/** One unit of `sizeBytes` every millisecond from 0. */
function toSteadyUnits(count: number, sizeBytes: number): readonly NetworkImpairmentUnit[] {
    return Array.from({ length: count }, (_unused, index) => ({ sizeBytes, arrivalMs: index }));
}

function scheduleUnits(
    definition: NetworkImpairmentLinkDefinition,
    units: readonly NetworkImpairmentUnit[]
): readonly NetworkImpairmentUnitDecision[] {
    const link = createValidLink(definition);
    return units.map((unit) => link.scheduleUnit(unit));
}

function toDroppedIndexes(decisions: readonly NetworkImpairmentUnitDecision[]): readonly number[] {
    return decisions.flatMap((decision, index) => (decision.kind === 'drop' ? [index] : []));
}

describe('network impairment link', () => {
    it('releases every unit at its arrival time when nothing is impaired', () => {
        for (const kind of ['datagram', 'stream'] as const) {
            const link = createValidLink({ kind, impairment: UNIMPAIRED });

            expect([
                link.scheduleUnit({ sizeBytes: 1200, arrivalMs: -5 }),
                link.scheduleUnit({ sizeBytes: 0, arrivalMs: 3.25 }),
                link.scheduleUnit({ sizeBytes: 64_000, arrivalMs: 3.25 }),
                link.scheduleUnit({ sizeBytes: 1, arrivalMs: 9000 })
            ]).toEqual([
                { kind: 'release', releaseAtMs: -5 },
                { kind: 'release', releaseAtMs: 3.25 },
                { kind: 'release', releaseAtMs: 3.25 },
                { kind: 'release', releaseAtMs: 9000 }
            ]);
        }
    });

    it('repeats every decision for the same seed and arrivals, and loses other units for another seed', () => {
        const impairment = { ...UNIMPAIRED, latencyMs: 20, jitterMs: 15, lossRatio: 0.3, bytesPerSecond: 500_000 };
        const units = toSteadyUnits(400, 900);

        const first = scheduleUnits({ kind: 'datagram', impairment }, units);
        const second = scheduleUnits({ kind: 'datagram', impairment }, units);
        const otherSeed = scheduleUnits({ kind: 'datagram', impairment: { ...impairment, seed: 5 } }, units);

        expect(second).toEqual(first);
        expect(toDroppedIndexes(first).length).toBeGreaterThan(0);
        expect(toDroppedIndexes(otherSeed)).not.toEqual(toDroppedIndexes(first));
    });

    it('loses close to the stated share of units, and none at a ratio of 0', () => {
        const units = toSteadyUnits(10_000, 100);

        const lossy = scheduleUnits({ kind: 'datagram', impairment: { ...UNIMPAIRED, lossRatio: 0.2 } }, units);
        const lossless = scheduleUnits({ kind: 'datagram', impairment: UNIMPAIRED }, units);

        // 2,000 expected with a standard deviation of 40, so five deviations either way.
        expect(toDroppedIndexes(lossy).length).toBeGreaterThan(1800);
        expect(toDroppedIndexes(lossy).length).toBeLessThan(2200);
        expect(lossy.every((decision) => decision.kind === 'release' || decision.reason === 'loss')).toBe(true);
        expect(toDroppedIndexes(lossless)).toEqual([]);
    });

    it('delays every unit by the latency plus a jitter that varies across its whole bound', () => {
        const units = toSteadyUnits(1000, 100);
        const decisions = scheduleUnits(
            { kind: 'datagram', impairment: { ...UNIMPAIRED, latencyMs: 40, jitterMs: 10 } },
            units
        );
        const delays = decisions.map((decision, index) => decision.kind === 'release' ? decision.releaseAtMs - index : Number.NaN);

        expect(delays.every((delay) => delay >= 40 && delay <= 50)).toBe(true);
        expect(Math.min(...delays)).toBeLessThan(41);
        expect(Math.max(...delays)).toBeGreaterThan(49);
        expect(new Set(delays).size).toBeGreaterThan(900);
    });

    it('drains a burst at the capped rate and never drops from a stream, however long its backlog', () => {
        // 1,000 bytes at 100,000 bytes a second take 10 ms each, and the last waits 50 ms behind the others.
        const link = createValidLink({
            kind: 'stream',
            impairment: { ...UNIMPAIRED, latencyMs: 5, bytesPerSecond: 100_000 }
        });
        const burst = Array.from({ length: 6 }, () => link.scheduleUnit({ sizeBytes: 1000, arrivalMs: 0 }));
        const halfSize = link.scheduleUnit({ sizeBytes: 500, arrivalMs: 20 });
        const afterIdle = link.scheduleUnit({ sizeBytes: 1000, arrivalMs: 200 });

        expect(burst.map((decision) => decision.kind === 'release' && decision.releaseAtMs)).toEqual([15, 25, 35, 45, 55, 65]);
        expect(halfSize).toEqual({ kind: 'release', releaseAtMs: 70 });
        expect(afterIdle).toEqual({ kind: 'release', releaseAtMs: 215 });
    });

    it('tail-drops the datagrams beyond the queue limit without letting them hold the link', () => {
        // 10 ms a unit; the limit admits a unit that would wait 0, 10 or 20 ms and refuses one that would wait 30.
        const link = createValidLink({
            kind: 'datagram',
            impairment: { ...UNIMPAIRED, bytesPerSecond: 100_000, queueLimitMs: 25 }
        });
        const burst = Array.from({ length: 6 }, () => link.scheduleUnit({ sizeBytes: 1000, arrivalMs: 0 }));
        // The link is busy until 30, so this waits 24 ms; had the three dropped units held it, it would wait 54.
        const lateArrival = link.scheduleUnit({ sizeBytes: 1000, arrivalMs: 6 });
        const afterIdle = link.scheduleUnit({ sizeBytes: 1000, arrivalMs: 100 });

        expect(burst).toEqual([
            { kind: 'release', releaseAtMs: 10 },
            { kind: 'release', releaseAtMs: 20 },
            { kind: 'release', releaseAtMs: 30 },
            { kind: 'drop', reason: 'queue-limit' },
            { kind: 'drop', reason: 'queue-limit' },
            { kind: 'drop', reason: 'queue-limit' }
        ]);
        expect(lateArrival).toEqual({ kind: 'release', releaseAtMs: 40 });
        expect(afterIdle).toEqual({ kind: 'release', releaseAtMs: 110 });
        expect(link.getCounts()).toEqual({
            offered: { units: 8, bytes: 8000 },
            released: { units: 5, bytes: 5000 },
            lost: { units: 0, bytes: 0 },
            queueDropped: { units: 3, bytes: 3000 }
        });
    });

    it('charges a lost datagram for the link time it used, and counts it by its own size', () => {
        // Unit n has n + 1 bytes at 1,000 bytes a second, so the first n + 1 units take 1 + 2 + … + (n + 1) ms.
        const link = createValidLink({
            kind: 'datagram',
            impairment: { ...UNIMPAIRED, lossRatio: 0.5, bytesPerSecond: 1000 }
        });
        const decisions = Array.from({ length: 200 }, (_unused, index) => link.scheduleUnit({ sizeBytes: index + 1, arrivalMs: 0 }));
        const lostIndexes = toDroppedIndexes(decisions);
        const lostBytes = lostIndexes.reduce((bytes, index) => bytes + index + 1, 0);

        expect(lostIndexes.length).toBeGreaterThan(50);
        expect(lostIndexes.length).toBeLessThan(150);
        decisions.forEach((decision, index) => {
            if (decision.kind === 'release') {
                expect(decision.releaseAtMs).toBe(((index + 1) * (index + 2)) / 2);
            }
        });
        expect(link.getCounts()).toEqual({
            offered: { units: 200, bytes: 20_100 },
            released: { units: 200 - lostIndexes.length, bytes: 20_100 - lostBytes },
            lost: { units: lostIndexes.length, bytes: lostBytes },
            queueDropped: { units: 0, bytes: 0 }
        });
    });

    it('gives a unit a jitter that depends on neither the loss ratio nor its own loss draw', () => {
        const impairment = { ...UNIMPAIRED, latencyMs: 30, jitterMs: 25 };
        const units = toSteadyUnits(500, 100);

        const lossless = scheduleUnits({ kind: 'datagram', impairment }, units);
        const lossy = scheduleUnits({ kind: 'datagram', impairment: { ...impairment, lossRatio: 0.4 } }, units);
        const survivors = lossy.flatMap((decision, index) => (decision.kind === 'release' ? [index] : []));

        expect(survivors.length).toBeGreaterThan(200);
        expect(survivors.length).toBeLessThan(400);
        expect(survivors.map((index) => lossy[index])).toEqual(survivors.map((index) => lossless[index]));
        // A unit survives on its loss draw alone: were its jitter the same draw, no survivor would get under 10 ms.
        const leastSurvivorDelay = Math.min(
            ...survivors.map((index) => {
                const decision = lossy[index];
                return decision?.kind === 'release' ? decision.releaseAtMs - index : Number.NaN;
            })
        );
        expect(leastSurvivorDelay).toBeLessThan(31);
    });

    it('decides the first units of a seed as mulberry32 gives them: a loss draw, then a jitter draw, for every unit', () => {
        // Computed outside this repository, by mulberry32 written in 64-bit integers reduced modulo 2^32 by hand:
        // state += 0x6D2B79F5; t = state; t = (t ^ t >> 15) * (t | 1); t ^= t + (t ^ t >> 7) * (t | 61);
        // draw = (t ^ t >> 14) / 2^32. From seed 7 its draws are 0.0117…, 0.0619…, 0.9769…, 0.6990…, and so on:
        // unit n takes draw 2n as its loss draw and draw 2n + 1 as its jitter draw, lost or not. A unit is lost when
        // its loss draw is below 0.25 (units 0 and 7: 0.0117… and 0.1971…), else released at
        // 10n + 20 + 10 × its jitter draw.
        const link = createValidLink({
            kind: 'datagram',
            impairment: { ...UNIMPAIRED, latencyMs: 20, jitterMs: 10, lossRatio: 0.25, seed: 7 }
        });

        const decisions = Array.from({ length: 10 }, (_unused, unit) => link.scheduleUnit({ sizeBytes: 100, arrivalMs: unit * 10 }));

        expect(decisions).toEqual([
            { kind: 'drop', reason: 'loss' },
            { kind: 'release', releaseAtMs: 36.99028705712408 },
            { kind: 'release', releaseAtMs: 44.05521688051522 },
            { kind: 'release', releaseAtMs: 52.39925185916945 },
            { kind: 'release', releaseAtMs: 67.29822089895606 },
            { kind: 'release', releaseAtMs: 71.55948363943025 },
            { kind: 'release', releaseAtMs: 85.18402545712888 },
            { kind: 'drop', reason: 'loss' },
            { kind: 'release', releaseAtMs: 105.34739525523037 },
            { kind: 'release', releaseAtMs: 119.77946104481816 }
        ]);
    });

    it('gives no unit a jitter that is the loss draw of a later unit', () => {
        // The generator is a counter, so a second generator from another seed reads the same sequence from another
        // place. With this seed, one seeded from `seed ^ 0x9E3779B9` is 7,179 draws behind the first.
        const seed = 2_516_662_297;
        const unitsApart = 7179;
        const comparedUnits = 400;
        const impairment = { ...UNIMPAIRED, jitterMs: 1, seed };
        const units = toSteadyUnits(unitsApart + comparedUnits, 1).map((unit) => ({ ...unit, arrivalMs: 0 }));

        const jitters = scheduleUnits({ kind: 'datagram', impairment }, units)
            .map((decision) => decision.kind === 'release' ? decision.releaseAtMs : Number.NaN);
        const lostIndexes = new Set(toDroppedIndexes(scheduleUnits({ kind: 'datagram', impairment: { ...impairment, lossRatio: 0.5 } }, units)));
        const predictedUnits = Array.from({ length: comparedUnits }, (_unused, unit) => unit)
            .filter((unit) => ((jitters[unit] ?? 0) < 0.5) === lostIndexes.has(unit + unitsApart));

        // Independent draws agree for half of the units, with a standard deviation of 10.
        expect(predictedUnits.length).toBeGreaterThan(100);
        expect(predictedUnits.length).toBeLessThan(300);
    });

    it('never lets a stream unit overtake an earlier one, where the same jitter reorders datagrams', () => {
        const impairment = { ...UNIMPAIRED, jitterMs: 50 };
        const units = toSteadyUnits(500, 100);
        const toReleaseTimes = (kind: 'datagram' | 'stream'): readonly number[] =>
            scheduleUnits({ kind, impairment }, units).map((decision) => decision.kind === 'release' ? decision.releaseAtMs : Number.NaN);
        const countOvertakes = (times: readonly number[]): number => times.filter((time, index) => index > 0 && time < (times[index - 1] ?? time)).length;

        const stream = toReleaseTimes('stream');

        expect(countOvertakes(toReleaseTimes('datagram'))).toBeGreaterThan(100);
        expect(countOvertakes(stream)).toBe(0);
        expect(stream.every((time, index) => time >= index && time <= index + 51)).toBe(true);
        expect(new Set(stream).size).toBeGreaterThan(10);
    });

    it('refuses loss and a queue limit on a stream, and an impairment that cannot be applied, as issues', () => {
        const lossyStream = createNetworkImpairmentLink({
            kind: 'stream',
            impairment: { ...UNIMPAIRED, lossRatio: 0.01, bytesPerSecond: 100_000, queueLimitMs: 25 }
        });
        const invalid = createNetworkImpairmentLink({ kind: 'datagram', impairment: { ...UNIMPAIRED, latencyMs: -1 } });

        expect(lossyStream.right).toBeUndefined();
        expect(lossyStream.left?.map((issue) => issue.split(' ')[0])).toEqual(['lossRatio', 'queueLimitMs']);
        expect(invalid.right).toBeUndefined();
        expect(invalid.left?.map((issue) => issue.split(' ')[0])).toEqual(['latencyMs']);
    });

    it('throws for a unit without a usable size or arrival time instead of scheduling from it', () => {
        const link = createValidLink({ kind: 'datagram', impairment: { ...UNIMPAIRED, bytesPerSecond: 1000 } });

        expect(() => link.scheduleUnit({ sizeBytes: Number.NaN, arrivalMs: 0 })).toThrow(RangeError);
        expect(() => link.scheduleUnit({ sizeBytes: -1, arrivalMs: 0 })).toThrow(RangeError);
        expect(() => link.scheduleUnit({ sizeBytes: 10, arrivalMs: Infinity })).toThrow(RangeError);
        expect(link.scheduleUnit({ sizeBytes: 10, arrivalMs: 0 })).toEqual({ kind: 'release', releaseAtMs: 10 });
    });
});
