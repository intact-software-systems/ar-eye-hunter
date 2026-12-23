import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    FINISHED_ROW,
    HELD_ROW,
    LAPSE_RELEASE_NOT_READY_MS,
    startLapseReleaseHarness,
    type LapseReleaseHarness,
    type LapseReleaseRow
} from './al-work-lapse-release-harness.ts';
import { newWorkEntry } from './al-work-test-entries.ts';

const NOT_READY_ONCE_HELD_ROW: LapseReleaseRow = { held: true, answer: 'not-ready-once', expiresAfterMs: undefined };

/** The renewal at 5 s is its last: the one at 10 s would carry its lease to 20 s, within half a lease of its end. */
const NOT_READY_ONCE_ENDING_ROW: LapseReleaseRow = { held: false, answer: 'not-ready-once', expiresAfterMs: 22_000 };

/**
 * `a` answers not-ready for 50 ms later, `b` runs until it is finished, and `c` keeps the batch a claim to run, so `a`
 * may run again in the gap behind `b`.
 */
async function startNotReadyBesideHeld(a: LapseReleaseRow): Promise<LapseReleaseHarness> {
    return await startLapseReleaseHarness({
        storage: 'memory',
        rows: { a, b: HELD_ROW, c: FINISHED_ROW },
        grouped: false,
        finalized: undefined,
        selectionMs: 0
    });
}

describe('a not-ready row at the renewal that would carry its claim past its hold ceiling', () => {
    it('is written no release while its second run in the batch is in flight: its claim lapses as any running claim does', async () => {
        const harness = await startNotReadyBesideHeld(NOT_READY_ONCE_HELD_ROW);
        const batch = harness.runBatch();
        await harness.running('b');
        const signal = harness.workLoop.getClaimSignal(newWorkEntry('AL_TEST', 'a').key);
        await harness.advanceTo(2 * LAPSE_RELEASE_NOT_READY_MS);
        await harness.finish('b');
        const runsAtRerun = [...harness.runs];

        // The renewal at 55 s is the one that would carry the claims of 0 s past their hold ceiling.
        await harness.advanceTo(55_000);
        const atCeiling = {
            status: await harness.readStatus('a'),
            writes: [...harness.releaseWrites],
            claimLost: signal.aborted,
            claimedElsewhere: await harness.claimElsewhere()
        };
        await harness.finish('a');
        const ended = await batch;

        expect(runsAtRerun).toEqual(['a', 'b', 'a']);
        expect(atCeiling).toEqual({ status: 'RESERVED', writes: ['55.0:b'], claimLost: true, claimedElsewhere: [] });
        // `c` never runs: its claim lapsed unrun behind `a`.
        expect({ runs: harness.runs, writes: harness.releaseWrites, lost: ended.lostClaimCount, completed: ended.completedCount })
            .toEqual({ runs: ['a', 'b', 'a'], writes: ['55.0:b'], lost: 2, completed: 1 });
    });

    it('is not run again while that renewal writes its not-ready release, and stays counted as rescheduled', async () => {
        const harness = await startNotReadyBesideHeld(NOT_READY_ONCE_HELD_ROW);
        const batch = harness.runBatch();
        await harness.running('b');
        const answerReleases = harness.holdReleases();
        const renewing = harness.advanceTo(55_000);
        await expect.poll(() => harness.releaseWrites).toEqual(['55.0:a']);

        // `a` fell due long ago, and the batch reaches the gap behind `b` while the release of `a` is unanswered.
        harness.open('b');
        await new Promise((resolve) => setTimeout(resolve, 5));
        answerReleases();
        await renewing;
        const ended = await batch;

        expect({ runs: harness.runs, writes: harness.releaseWrites }).toEqual({ runs: ['a', 'b'], writes: ['55.0:a'] });
        expect(await harness.readStatus('a')).toBe('RETRY');
        // `b` and `c` were running or unrun at the ceiling, and lapsed.
        expect(ended).toMatchObject({ claimedCount: 3, completedCount: 0, rescheduledCount: 1, lostClaimCount: 2 });
    });
});

describe('a due not-ready row beside a claim held before its own', () => {
    it('is released for its retry when the renewal due for the older claim is the one the store refuses for its row\'s end', async () => {
        // The sweep's claim of `z` is held at 0 s and the selection's claims at 1 s, so `z` is due its renewal at 5 s.
        const harness = await startLapseReleaseHarness({
            storage: 'memory',
            rows: { a: { held: false, answer: 'not-ready-once', expiresAfterMs: 20_000 }, b: HELD_ROW, c: FINISHED_ROW },
            grouped: false,
            finalized: 'z',
            selectionMs: 1_000
        });
        const batch = harness.runBatch();
        await harness.running('b');

        // The gap behind `b` comes at 5.5 s, before the renewal timer has run and before `a` itself is due.
        harness.skip(4_500);
        await harness.finish('b');
        const ended = await batch;

        expect({
            runs: harness.runs.filter((row) => row === 'a'),
            writes: harness.releaseWrites,
            a: await harness.readStatus('a'),
            lost: ended.lostClaimCount,
            rescheduled: ended.rescheduledCount
        }).toEqual({ runs: ['a'], writes: ['5.5:a', '5.5:z,b,c'], a: 'RETRY', lost: 0, rescheduled: 1 });
    });
});

describe('a due not-ready row in a gap that comes once a renewal would let its claim lapse', () => {
    it.each([
        {
            gap: 'past the hold ceiling, before the renewal timer has run',
            a: NOT_READY_ONCE_HELD_ROW,
            reachGap: async (harness: LapseReleaseHarness) => harness.skip(55_000),
            // `b` finished before the renewal, which releases it with `a`; `c` had not run and lapsed.
            expected: { runs: ['a', 'b'], writes: ['55.0:a,b'], completed: 1, lost: 1 }
        },
        {
            gap: 'after the store rejected the release its renewal at the hold ceiling wrote',
            a: NOT_READY_ONCE_HELD_ROW,
            reachGap: async (harness: LapseReleaseHarness) => {
                await harness.advanceTo(54_000);
                harness.rejectNextRelease();
                await harness.advanceTo(55_000);
                harness.skip(1_000);
            },
            // `b` was running and `c` had not run at the ceiling, and both lapsed.
            expected: { runs: ['a', 'b'], writes: ['55.0:rejected:a', '56.0:a'], completed: 0, lost: 2 }
        },
        {
            gap: 'between its last renewal and its hold ceiling',
            a: NOT_READY_ONCE_HELD_ROW,
            reachGap: async (harness: LapseReleaseHarness) => await harness.advanceTo(52_000),
            expected: { runs: ['a', 'b', 'c'], writes: ['52.0:a,b,c'], completed: 2, lost: 0 }
        },
        {
            gap: 'when the store will refuse the renewal for the row\'s end, before the renewal timer has run',
            a: NOT_READY_ONCE_ENDING_ROW,
            reachGap: async (harness: LapseReleaseHarness) => {
                await harness.advanceTo(5_000);
                harness.skip(5_000);
            },
            expected: { runs: ['a', 'b', 'c'], writes: ['10.0:a', '10.0:b,c'], completed: 2, lost: 0 }
        },
        {
            gap: 'after the store refused its renewal for the row\'s end and rejected its release',
            a: NOT_READY_ONCE_ENDING_ROW,
            reachGap: async (harness: LapseReleaseHarness) => {
                await harness.advanceTo(9_000);
                harness.rejectNextRelease();
                await harness.advanceTo(10_000);
                harness.skip(1_000);
            },
            expected: { runs: ['a', 'b', 'c'], writes: ['10.0:rejected:a', '11.0:a', '11.0:b,c'], completed: 2, lost: 0 }
        }
    ])('is released for its retry, not run again and not lost, $gap', async ({ a, reachGap, expected }) => {
        const failures = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => failures.mockRestore());
        const harness = await startNotReadyBesideHeld(a);
        const batch = harness.runBatch();
        await harness.running('b');
        await reachGap(harness);
        harness.open('a');
        await harness.finish('b');
        const ended = await batch;

        expect({
            runs: harness.runs,
            writes: harness.releaseWrites,
            completed: ended.completedCount,
            lost: ended.lostClaimCount,
            rescheduled: ended.rescheduledCount,
            a: await harness.readStatus('a')
        }).toEqual({ ...expected, rescheduled: 1, a: 'RETRY' });
    });
});
