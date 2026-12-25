import { describe, expect, it } from 'vitest';

import { validateNetworkImpairmentLinkDefinition } from '@shared-test/network-impairment/create-network-impairment-link.ts';
import {
    createAlmSevereConditions,
    type AlmSevereCondition
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/create-alm-severe-conditions.ts';
import { getAlmSevereEntryLimitOfBuild } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/get-alm-severe-entry-limit-of-build.ts';
import { resolveAlmSevereConditionUnderEntryLimit } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/resolve-alm-severe-condition-under-entry-limit.ts';
import { toAlmSevereRelayImpairments } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/to-alm-severe-relay-impairments.ts';
import { computeRemoteClockWindow } from '@shared/resilience/remote-clock.ts';

const CONDITIONS = createAlmSevereConditions({ maxRoundTripMs: 868 });
const FIGURE_NAMES = ['badPhaseMs', 'delayMs', 'stalls', 'lossRatio', 'bytesPerSecond', 'queueLimitMs', 'payloadBytes'] as const;

/** The design's table of conditions, for an entry limit of 868 ms. */
const DESIGN_FIGURES = {
    good: [60_000, { shortest: 0, longest: 0 }, 'none', 0, 'uncapped', 'unbounded', 256],
    'mobile-like': [
        150_000,
        { shortest: 40, longest: 150 },
        { shortestMs: 500, longestMs: 2000, shortestSpacingMs: 15_000, longestSpacingMs: 45_000 },
        0.02,
        'uncapped',
        'unbounded',
        256
    ],
    poor: [
        60_000,
        { shortest: 100, longest: 400 },
        { shortestMs: 1000, longestMs: 5000, shortestSpacingMs: 7500, longestSpacingMs: 22_500 },
        0.05,
        'uncapped',
        'unbounded',
        256
    ],
    narrow: [60_000, { shortest: 50, longest: 50 }, 'none', 0, 30_000, 1000, 3900],
    'past-the-limit': [120_000, { shortest: 651, longest: 651 }, 'none', 0, 'uncapped', 'unbounded', 256]
};

function toFigureValues(
    condition: AlmSevereCondition
): readonly AlmSevereCondition[(typeof FIGURE_NAMES)[number]]['value'][] {
    return FIGURE_NAMES.map((figureName) => condition[figureName].value);
}

describe('the conditions of the severe-environment profile', () => {
    it('holds the design\'s figures', () => {
        expect(Object.fromEntries(CONDITIONS.map((condition) => [condition.name, toFigureValues(condition)])))
            .toEqual(DESIGN_FIGURES);
    });

    it('says where every figure comes from, and which are not our own choice', () => {
        const figures = CONDITIONS.flatMap((condition) =>
            FIGURE_NAMES.map((figureName) => ({ place: `${condition.name} ${figureName}`, ...condition[figureName] }))
        );

        expect(figures.filter(({ source }) => source.trim().length === 0)).toEqual([]);
        expect(
            figures.filter(({ origin }) => origin !== 'chosen').map(({ place, origin }) => `${place}: ${origin}`)
        ).toEqual([
            'narrow delayMs: published',
            'narrow bytesPerSecond: third-party-copy',
            'past-the-limit delayMs: computed'
        ]);
    });

    it('names the limit the delay past it was computed from', () => {
        const pastTheLimit = createAlmSevereConditions({ maxRoundTripMs: 496 })
            .find(({ name }) => name === 'past-the-limit');

        expect(pastTheLimit?.delayMs.value).toEqual({ shortest: 372, longest: 372 });
        expect(pastTheLimit?.delayMs.source).toContain('496 ms');
    });

    it('puts loss and a queue limit on the datagram relay alone, so that both relays accept every condition', () => {
        const issues = CONDITIONS.flatMap((condition) => {
            const { stream, datagram } = toAlmSevereRelayImpairments(condition, 7);
            return [
                ...validateNetworkImpairmentLinkDefinition({ kind: 'stream', impairment: stream }),
                ...validateNetworkImpairmentLinkDefinition({ kind: 'datagram', impairment: datagram })
            ];
        });
        const [, mobileLike, , narrow] = CONDITIONS;

        expect(issues).toEqual([]);
        expect(mobileLike && toAlmSevereRelayImpairments(mobileLike, 7)).toEqual({
            stream: { latencyMs: 40, jitterMs: 110, lossRatio: 0, bytesPerSecond: 'uncapped', queueLimitMs: 'unbounded', seed: 7 },
            datagram: { latencyMs: 40, jitterMs: 110, lossRatio: 0.02, bytesPerSecond: 'uncapped', queueLimitMs: 'unbounded', seed: 7 }
        });
        expect(narrow && toAlmSevereRelayImpairments(narrow, 7)).toEqual({
            stream: { latencyMs: 50, jitterMs: 0, lossRatio: 0, bytesPerSecond: 30_000, queueLimitMs: 'unbounded', seed: 7 },
            datagram: { latencyMs: 50, jitterMs: 0, lossRatio: 0, bytesPerSecond: 30_000, queueLimitMs: 1000, seed: 7 }
        });
    });
});

describe('the entry limit check', () => {
    it.each([
        { maxRoundTripMs: 868, refused: [] },
        { maxRoundTripMs: 801, refused: [] },
        { maxRoundTripMs: 800, refused: ['poor'] },
        { maxRoundTripMs: 500, refused: ['poor'] },
        { maxRoundTripMs: 300, refused: ['mobile-like', 'poor'] }
    ])('refuses at $maxRoundTripMs ms: $refused', ({ maxRoundTripMs, refused }) => {
        const refusals = createAlmSevereConditions({ maxRoundTripMs })
            .map((condition) => resolveAlmSevereConditionUnderEntryLimit(condition, { maxRoundTripMs }).left)
            .filter((refusal) => refusal !== undefined);

        expect(refusals.map(({ conditionName }) => conditionName)).toEqual(refused);
    });

    it('names both figures of a refusal, and answers an accepted condition unchanged', () => {
        const poor = CONDITIONS.find(({ name }) => name === 'poor');
        if (poor === undefined) {
            throw new Error('The conditions have no poor one.');
        }

        expect(resolveAlmSevereConditionUnderEntryLimit(poor, { maxRoundTripMs: 500 }).left).toEqual({
            conditionName: 'poor',
            longestRoundTripMs: 800,
            maxRoundTripMs: 500,
            reason: 'the poor condition has a longest round trip of 800 ms, which is not under the 500 ms a page can connect within'
        });
        expect(resolveAlmSevereConditionUnderEntryLimit(poor, { maxRoundTripMs: 868 }).right).toBe(poor);
    });
});

describe('the entry limit of this build', () => {
    /** The build takes a clock reading within 500 ms and allows 2 ms of error at each end of it. */
    it('is the longest round trip of a clock reading the build still takes', () => {
        expect(getAlmSevereEntryLimitOfBuild()).toEqual({ maxRoundTripMs: 496 });
        expect([496, 497].map(isClockReadingTaken)).toEqual([true, false]);
    });
});

/** Whether the product's clock check takes a reading that took this long, under the bounds stated above. */
function isClockReadingTaken(roundTripMs: number): boolean {
    return computeRemoteClockWindow({
        observation: {
            remoteEpochMs: 1_800_000_000_000,
            requestStartedAtMonotonicMs: 1000,
            responseReceivedAtMonotonicMs: 1000 + roundTripMs
        },
        policy: { maxRoundTripMs: 500, maxAgeMs: 30_000, maxRelativeDriftPpm: 1000, maxMonotonicErrorMs: 2 },
        nowMonotonicMs: 1000 + roundTripMs
    }).right !== undefined;
}
