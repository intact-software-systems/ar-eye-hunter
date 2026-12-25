import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { computeNetworkImpairmentLinkSeed } from '../../../../network-impairment/network-impairment-relay-links.ts';
import { UNIMPAIRED_NETWORK } from '../../../../network-impairment/network-impairment.ts';
import type { AlmSevereCondition, AlmSevereStallRanges } from './create-alm-severe-conditions.ts';
import { toAlmSevereRelayImpairments, type AlmSevereRelayImpairments } from './to-alm-severe-relay-impairments.ts';

export interface ComputeAlmSevereImpairmentTimelineInput {
    readonly condition: AlmSevereCondition;
    /** An integer from 0 to 4,294,967,295. */
    readonly runSeed: number;
    /** The condition's own length, unless a trial shortens it. */
    readonly badPhaseMs: number;
}

/**
 * One change to both relays, at its offset from the start of the bad phase. `impair` starts the condition, `resume`
 * ends a stall by setting the condition again, and `restore` ends the bad phase with relays that add nothing.
 */
export type AlmSevereImpairmentChange =
    | Readonly<{ kind: 'impair' | 'resume' | 'restore'; offsetMs: number; impairment: AlmSevereRelayImpairments; }>
    | Readonly<{ kind: 'stall'; offsetMs: number; }>;

interface AlmSevereStall {
    readonly startMs: number;
    readonly endMs: number;
}

export const ALM_SEVERE_UNIMPAIRED_RELAYS: AlmSevereRelayImpairments = {
    stream: UNIMPAIRED_NETWORK,
    datagram: UNIMPAIRED_NETWORK
};

/**
 * The changes of one bad phase in order; none for the good condition. Setting an impairment starts every link's
 * seeded sequence again, so each stretch between stalls has a seed of its own, hashed from the run's seed and the
 * stretch's number. A sum of the two would give the second stretch of one run the seed of the first of the next.
 */
export function computeAlmSevereImpairmentTimeline(
    input: ComputeAlmSevereImpairmentTimelineInput
): readonly AlmSevereImpairmentChange[] {
    const { condition, runSeed, badPhaseMs } = input;
    if (condition.name === 'good') {
        return [];
    }
    const toStretchImpairments = (stretchNumber: number): AlmSevereRelayImpairments =>
        toAlmSevereRelayImpairments(
            condition,
            computeNetworkImpairmentLinkSeed(runSeed, `stretch-${stretchNumber}`)
        );
    const stalls = condition.stalls.value === 'none' ? [] : computeStalls(condition.stalls.value, runSeed, badPhaseMs);
    return [
        { kind: 'impair', offsetMs: 0, impairment: toStretchImpairments(1) },
        ...stalls.flatMap(({ startMs, endMs }, index): readonly AlmSevereImpairmentChange[] => [
            { kind: 'stall', offsetMs: startMs },
            { kind: 'resume', offsetMs: endMs, impairment: toStretchImpairments(index + 2) }
        ]),
        { kind: 'restore', offsetMs: badPhaseMs, impairment: ALM_SEVERE_UNIMPAIRED_RELAYS }
    ];
}

/**
 * Each stall takes two numbers from the run's one sequence, its spacing and then its length. The first stall that
 * would not end inside the bad phase is left out rather than cut short, so every stall has a length of its condition
 * and the network never returns straight from a stall.
 */
function computeStalls(ranges: AlmSevereStallRanges, runSeed: number, badPhaseMs: number): readonly AlmSevereStall[] {
    if (ranges.shortestSpacingMs <= ranges.longestMs) {
        throw new RangeError(
            `Stalls of up to ${ranges.longestMs} ms every ${ranges.shortestSpacingMs} ms or more would overlap.`
        );
    }
    const draw = createSeededRandom(runSeed);
    const drawWholeMs = (shortestMs: number, longestMs: number): number =>
        shortestMs + Math.floor(draw() * (longestMs - shortestMs + 1));
    const stalls: AlmSevereStall[] = [];
    let previousStartMs = 0;
    while (true) {
        const startMs = previousStartMs + drawWholeMs(ranges.shortestSpacingMs, ranges.longestSpacingMs);
        const endMs = startMs + drawWholeMs(ranges.shortestMs, ranges.longestMs);
        if (endMs >= badPhaseMs) {
            return stalls;
        }
        stalls.push({ startMs, endMs });
        previousStartMs = startMs;
    }
}
