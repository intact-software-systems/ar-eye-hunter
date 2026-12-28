import { describe, expect, it } from 'vitest';

import { computeAlmSevereObservationPlan } from '../../../../scripts/alm-severe-environment/compute-alm-severe-observation-plan.ts';

const DEFAULT_INPUTS = {
    conditions: 'good,mobile-like,poor,narrow,past-the-limit',
    carriers: 'ws,rtc,rtc-with-ws-fallback',
    seeds: '1,2,3,4,5',
    repeats: '1'
};
/** `poor` has round trips of up to 800 ms: over the first limit and under the second. */
const [LIMIT_UNDER_POOR, LIMIT_OVER_POOR] = [{ maxRoundTripMs: 496 }, { maxRoundTripMs: 868 }];

describe('computeAlmSevereObservationPlan', () => {
    it('gives each carrier and seed a job, in which every condition has each place once over the seeds', () => {
        const plan = computeAlmSevereObservationPlan(DEFAULT_INPUTS, LIMIT_OVER_POOR).right;

        expect(plan?.jobs).toHaveLength(15);
        expect(plan?.jobs.filter(({ carrier }) => carrier === 'rtc')).toEqual([
            { carrier: 'rtc', seed: 1, repeat: 1, conditions: ['good', 'mobile-like', 'poor', 'narrow', 'past-the-limit'] },
            { carrier: 'rtc', seed: 2, repeat: 1, conditions: ['mobile-like', 'poor', 'narrow', 'past-the-limit', 'good'] },
            { carrier: 'rtc', seed: 3, repeat: 1, conditions: ['poor', 'narrow', 'past-the-limit', 'good', 'mobile-like'] },
            { carrier: 'rtc', seed: 4, repeat: 1, conditions: ['narrow', 'past-the-limit', 'good', 'mobile-like', 'poor'] },
            { carrier: 'rtc', seed: 5, repeat: 1, conditions: ['past-the-limit', 'good', 'mobile-like', 'poor', 'narrow'] }
        ]);
        expect(plan?.asked).toHaveLength(15);
        expect(plan?.asked.every(({ runs }) => runs === 5)).toBe(true);
        expect(plan?.refusals).toEqual([]);
    });

    it('starts no run of a condition the build refuses, says why, and still counts its runs as asked for', () => {
        const inputs = { conditions: 'poor, good', carriers: 'ws', seeds: '7', repeats: '2' };

        expect(computeAlmSevereObservationPlan(inputs, LIMIT_UNDER_POOR).right).toEqual({
            jobs: [
                { carrier: 'ws', seed: 7, repeat: 1, conditions: ['good'] },
                { carrier: 'ws', seed: 7, repeat: 2, conditions: ['good'] }
            ],
            asked: [{ condition: 'poor', carrier: 'ws', runs: 2 }, { condition: 'good', carrier: 'ws', runs: 2 }],
            refusals: [expect.stringContaining('800 ms')]
        });
        expect(computeAlmSevereObservationPlan({ ...inputs, conditions: 'poor' }, LIMIT_UNDER_POOR).right?.jobs).toEqual([]);
    });

    it('names every input it does not accept', () => {
        const inputs = { conditions: 'good,windy', carriers: '', seeds: '1,01', repeats: '0' };

        expect(computeAlmSevereObservationPlan(inputs, LIMIT_OVER_POOR).left).toEqual([
            expect.stringContaining('conditions=good,windy is not accepted'),
            expect.stringContaining('carriers= is not accepted'),
            expect.stringContaining('seeds=1,01 is not accepted'),
            expect.stringContaining('repeats=0 is not accepted')
        ]);
        // 3 carriers x 5 seeds x 18 repeats, over the 256 jobs GitHub makes of one matrix.
        expect(computeAlmSevereObservationPlan({ ...DEFAULT_INPUTS, repeats: '18' }, LIMIT_OVER_POOR).left)
            .toEqual([expect.stringContaining('270 jobs')]);
    });
});
