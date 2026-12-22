import { describe, expect, it } from 'vitest';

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

/**
 * `a` answers not-ready for 50 ms later, `b` runs until it is finished, and `c` keeps the batch a claim to run, so `a`
 * may run again in the gap behind `b`.
 */
async function startNotReadyBesideHeld(): Promise<LapseReleaseHarness> {
    return await startLapseReleaseHarness({
        storage: 'memory',
        rows: { a: NOT_READY_ONCE_HELD_ROW, b: HELD_ROW, c: FINISHED_ROW },
        grouped: false,
        finalized: undefined
    });
}

describe('a not-ready row at the renewal that would carry its claim past its hold ceiling', () => {
    it('is written no release while its second run in the batch is in flight: its claim lapses as any running claim does', async () => {
        const harness = await startNotReadyBesideHeld();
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
        const harness = await startNotReadyBesideHeld();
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
