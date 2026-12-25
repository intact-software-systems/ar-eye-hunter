import { describe, expect, it } from 'vitest';

import { computeAlmSevereStanding } from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/run/compute-alm-severe-standing.ts';

/** The longest round trip of the poor condition is 800 ms, and the longest of any under the limit. */
const WHOLE = { entryLimit: { maxRoundTripMs: 801 }, hasTrialPhases: false, hasUncommittedChanges: false, apiMode: 'postgres' };

describe('the standing of a severe-environment run', () => {
    it('may be a baseline\'s when its build runs every condition, its phases are whole and its checkout is committed', () => {
        expect(computeAlmSevereStanding(WHOLE)).toEqual({ kind: 'may-be-baseline' });
    });

    it('is a trial\'s on a build whose pages cannot connect within a condition that is meant to be under the limit', () => {
        expect(computeAlmSevereStanding({ ...WHOLE, entryLimit: { maxRoundTripMs: 800 } })).toEqual({
            kind: 'trial',
            reasons: [expect.stringMatching(/poor condition .* 800 ms, .* 800 ms/)]
        });
    });

    it('is a trial\'s on another database than the profile\'s', () => {
        expect(computeAlmSevereStanding({ ...WHOLE, apiMode: 'pglite-memory' }))
            .toEqual({ kind: 'trial', reasons: [expect.stringContaining('pglite-memory')] });
    });

    it('names every reason, a phase of another length and an uncommitted change among them', () => {
        const standing = computeAlmSevereStanding({
            entryLimit: { maxRoundTripMs: 200 },
            hasTrialPhases: true,
            hasUncommittedChanges: true,
            apiMode: 'postgres'
        });

        // The longest round trips of mobile-like and poor are 300 and 800 ms, and that of narrow 100 ms.
        expect(standing).toEqual({
            kind: 'trial',
            reasons: [
                expect.stringContaining('mobile-like condition'),
                expect.stringContaining('poor condition'),
                expect.stringContaining('length'),
                expect.stringContaining('checkout')
            ]
        });
    });
});
