import { Temporal } from '@js-temporal/polyfill';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { describeALWorkClaimLapseReleaseContract } from './al-work-claim-lapse-release-contract.ts';
import {
    FINISHED_ROW,
    HELD_ROW,
    LAPSE_RELEASE_WRITE_MS,
    startLapseReleaseHarness,
    type LapseReleaseHarness,
    type LapseReleaseRow
} from './al-work-lapse-release-harness.ts';
import { createALWorkTestQueue, type ALTestQueueStorage } from './al-work-test-queue.ts';

/** The row names of a page of claims, in claim order. */
function toRowNames(count: number): string[] {
    return Array.from({ length: count }, (_, index) => `r${String(index).padStart(2, '0')}`);
}

/** Runs one batch whose first row finishes at once, and lets each held row answer at its time after the start. */
async function runFinishingAt(harness: LapseReleaseHarness, finishAtMs: Readonly<Record<string, number>>) {
    const batch = harness.runBatch();
    await harness.running(Object.keys(finishAtMs)[0]);
    for (const [row, atMs] of Object.entries(finishAtMs)) {
        await harness.advanceTo(atMs);
        await harness.finish(row);
    }
    return await batch;
}

describe.each<ALTestQueueStorage>(['memory', 'indexeddb'])('a batch held past its claims\' hold ceiling (%s queue)', (storage) => {
    const start = (rows: Readonly<Record<string, LapseReleaseRow>>) =>
        startLapseReleaseHarness({ storage, rows, grouped: false, finalized: undefined, selectionMs: 0 });

    it('releases a claim that finished early at the renewal that would lapse it, lets the one still running lapse, and counts each once', async () => {
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');

        await harness.advanceTo(55_000);
        const atCeiling = { a: await harness.readStatus('a'), b: await harness.readStatus('b'), writes: [...harness.releaseWrites] };
        await harness.advanceTo(56_000);
        await harness.finish('b');
        const ended = await batch;
        await harness.advanceTo(61_500);

        expect(atCeiling).toEqual({ a: 'COMPLETED', b: 'RESERVED', writes: ['55.0:a'] });
        expect({
            claimed: ended.claimedCount,
            completed: ended.completedCount,
            lost: ended.lostClaimCount,
            lapseReleased: ended.lapseReleasedCount,
            end: ended.end,
            releaseDurationMs: ended.releaseDurationMs,
            recoveryPoints: harness.recoveryPointCount(),
            writes: harness.releaseWrites,
            claimedElsewhere: await harness.claimElsewhere()
        }).toEqual({
            claimed: 2,
            completed: 1,
            lost: 1,
            lapseReleased: 1,
            end: 'drained',
            releaseDurationMs: LAPSE_RELEASE_WRITE_MS,
            recoveryPoints: 1,
            writes: ['55.0:a'],
            claimedElsewhere: ['b']
        });
    });

    it('releases a grouped claim that settled before its turn, behind a claim still running, from its settlement', async () => {
        const harness = await startLapseReleaseHarness({
            storage,
            rows: { a: HELD_ROW, b: FINISHED_ROW },
            grouped: true,
            finalized: undefined,
            selectionMs: 0
        });
        const batch = harness.runBatch();
        await harness.running('b');

        await harness.advanceTo(55_000);
        const atCeiling = { b: await harness.readStatus('b'), writes: [...harness.releaseWrites] };
        await harness.advanceTo(56_000);
        await harness.finish('a');
        const ended = await batch;
        await harness.advanceTo(61_500);

        expect(atCeiling).toEqual({ b: 'COMPLETED', writes: ['55.0:b'] });
        expect({ runs: harness.runs, completed: ended.completedCount, lost: ended.lostClaimCount, claimedElsewhere: await harness.claimElsewhere() })
            .toEqual({ runs: ['a', 'b'], completed: 1, lost: 1, claimedElsewhere: ['a'] });
    });

    it('releases a grouped claim that threw before its turn with the outcome its turn would release', async () => {
        const harness = await startLapseReleaseHarness({
            storage,
            rows: { a: HELD_ROW, b: { held: false, answer: 'throws', expiresAfterMs: undefined } },
            grouped: true,
            finalized: undefined,
            selectionMs: 0
        });
        const batch = harness.runBatch();
        await harness.running('b');

        await harness.advanceTo(55_000);
        const atCeiling = { b: await harness.readStatus('b'), writes: [...harness.releaseWrites] };
        await harness.finish('a');
        await batch;

        expect(atCeiling).toEqual({ b: 'RETRY', writes: ['55.0:b'] });
    });

    it('releases a finished claim whose row nears its end at the renewal the store refuses, and counts it completed', async () => {
        const harness = await start({ a: { held: false, answer: 'completed', expiresAfterMs: 32_000 }, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');

        // The renewal at 20 s would carry the lease to 30 s, within half a lease of the row's end at 32 s.
        await harness.advanceTo(26_000);
        const afterRefusal = { a: await harness.readStatus('a'), claimedElsewhere: await harness.claimElsewhere() };
        await harness.finish('b');
        const ended = await batch;

        expect(afterRefusal).toEqual({ a: 'COMPLETED', claimedElsewhere: [] });
        expect({ writes: harness.releaseWrites, completed: ended.completedCount, lost: ended.lostClaimCount })
            .toEqual({ writes: ['20.0:a', '26.0:b'], completed: 2, lost: 0 });
    });

    it('releases the claims past their ceiling before it asks for the renewal, so a renewal answered late leaves their rows to no other owner', async () => {
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        await harness.advanceTo(19_000);
        await harness.expedite('x', HELD_ROW);
        await harness.advanceTo(20_000);
        await harness.finish('b');
        await harness.advanceTo(54_000);
        const answerRenewals = harness.holdRenewalAnswers();

        // The leases of a and b end at 60 s; the renewal of x asked at 55 s is answered at 61 s.
        const advancing = harness.advanceTo(55_000);
        await vi.waitFor(() => expect(harness.renewals.at(-1)).toBe('55.0:x'), { interval: 1 });
        await vi.waitFor(async () => expect(await harness.readStatus('a')).toBe('COMPLETED'), { interval: 1 });
        harness.skip(5_500);
        const claimedElsewhere = await harness.claimElsewhere();
        harness.skip(500);
        answerRenewals();
        await advancing;
        await harness.finish('x');
        const ended = await batch;

        expect({
            claimedElsewhere,
            writes: harness.releaseWrites,
            a: await harness.readStatus('a'),
            b: await harness.readStatus('b'),
            completed: ended.completedCount,
            lost: ended.lostClaimCount
        }).toEqual({ claimedElsewhere: [], writes: ['55.0:a,b', '61.0:x'], a: 'COMPLETED', b: 'COMPLETED', completed: 3, lost: 0 });
    });

    it('writes the release of the claims past their ceiling, then that of the claim the same renewal was refused for its row\'s end', async () => {
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        await harness.advanceTo(49_000);
        await harness.expedite('e', { held: false, answer: 'completed', expiresAfterMs: 67_000 });
        await harness.expedite('y', HELD_ROW);
        await harness.advanceTo(50_000);
        await harness.finish('b');
        await harness.running('y');

        // e is reserved at 50 s: the renewal at 55 s would carry its lease to 65 s, within half a lease of its row's end at 67 s.
        await harness.advanceTo(55_000);
        const atCeiling = { a: await harness.readStatus('a'), b: await harness.readStatus('b'), e: await harness.readStatus('e') };
        await harness.finish('y');
        const ended = await batch;

        expect(atCeiling).toEqual({ a: 'COMPLETED', b: 'COMPLETED', e: 'COMPLETED' });
        expect({
            writes: harness.releaseWrites,
            completed: ended.completedCount,
            lost: ended.lostClaimCount,
            lapseReleased: ended.lapseReleasedCount
        }).toEqual({ writes: ['55.0:a,b', '55.0:e', '55.0:y'], completed: 4, lost: 0, lapseReleased: 3 });
    });

    it('releases a claim the renewal was refused for its row\'s end without waiting for the release of the claims past their ceiling, and counts the time both writes share once', async () => {
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        await harness.advanceTo(49_000);
        await harness.expedite('e', { held: false, answer: 'completed', expiresAfterMs: 67_000 });
        await harness.expedite('y', HELD_ROW);
        await harness.advanceTo(50_000);
        await harness.finish('b');
        await harness.running('y');
        const openReleases = harness.holdReleases();

        const advancing = harness.advanceTo(55_000);
        await vi.waitFor(() => expect(harness.releaseWrites).toEqual(['55.0:a,b', '55.0:e']), { interval: 1 });
        openReleases();
        await advancing;
        await harness.finish('y');
        const ended = await batch;

        // The write of a and b runs from 55.000 s to 55.014 s and that of e from 55.007 s to 55.014 s; the batch's own takes 7 ms.
        expect({ e: await harness.readStatus('e'), completed: ended.completedCount, lost: ended.lostClaimCount, releaseDurationMs: ended.releaseDurationMs })
            .toEqual({ e: 'COMPLETED', completed: 4, lost: 0, releaseDurationMs: 3 * LAPSE_RELEASE_WRITE_MS });
    });

    it('reads a refused claim\'s row again a tenth of the lease after a read the store did not answer, and loses nothing', async () => {
        const failures = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => failures.mockRestore());
        const harness = await start({ a: { held: false, answer: 'completed', expiresAfterMs: 32_000 }, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        await harness.advanceTo(19_000);
        harness.rejectNextRowRead();

        await harness.advanceTo(20_000);
        const afterFailedRead = await harness.readStatus('a');
        await harness.advanceTo(21_000);
        const afterRetry = await harness.readStatus('a');
        await harness.finish('b');
        const ended = await batch;

        expect({ afterFailedRead, afterRetry, writes: harness.releaseWrites, completed: ended.completedCount, lost: ended.lostClaimCount })
            .toEqual({ afterFailedRead: 'RESERVED', afterRetry: 'COMPLETED', writes: ['21.0:a', '21.0:b'], completed: 2, lost: 0 });
    });

    it('states the time of a release a renewal wrote with its own batch, also when that batch\'s release is rejected', async () => {
        const failures = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => failures.mockRestore());
        const harness = await start({ a: { held: false, answer: 'completed', expiresAfterMs: 32_000 }, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        await harness.advanceTo(26_000);
        harness.rejectNextRelease();
        await harness.finish('b');
        const failed = await batch;

        await harness.expedite('c', FINISHED_ROW);
        await vi.waitFor(() => expect(harness.batches).toHaveLength(2), { interval: 1 });

        expect({
            writes: harness.releaseWrites,
            failed: { end: failed.end, releaseDurationMs: failed.releaseDurationMs },
            next: { end: harness.batches[1].end, releaseDurationMs: harness.batches[1].releaseDurationMs }
        }).toEqual({
            writes: ['20.0:a', '26.0:rejected:b', '26.0:c'],
            failed: { end: 'failed', releaseDurationMs: LAPSE_RELEASE_WRITE_MS },
            next: { end: 'drained', releaseDurationMs: LAPSE_RELEASE_WRITE_MS }
        });
    });

    it('releases a finalization claim at the renewal that would lapse it while the selection runs on', async () => {
        const harness = await startLapseReleaseHarness({ storage, rows: { a: HELD_ROW }, grouped: false, finalized: 'f', selectionMs: 0 });
        const batch = harness.runBatch();
        await harness.running('a');

        await harness.advanceTo(55_000);
        const atCeiling = { f: await harness.readStatus('f'), writes: [...harness.releaseWrites] };
        await harness.finish('a');
        await batch;

        expect(atCeiling).toEqual({ f: 'NON_RETRYABLE', writes: ['55.0:f'] });
    });

    it('releases an expedited claim reserved later at its own ceiling, not the selection\'s', async () => {
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        await harness.advanceTo(46_000);
        await harness.expedite('x', HELD_ROW);
        await harness.expedite('y', HELD_ROW);
        await harness.advanceTo(48_000);
        await harness.finish('b');

        await harness.advanceTo(60_000);
        await harness.finish('x');
        const xInsideItsCeiling = await harness.readStatus('x');
        await harness.advanceTo(104_000);
        const xPastItsCeiling = await harness.readStatus('x');
        await harness.finish('y');
        const ended = await batch;

        // x and y are reserved at 48 s and renewed with the rest every 5 s, to 95 s: the renewal at 100 s would carry x past its ceiling.
        expect({ runs: harness.runs, xInsideItsCeiling, xPastItsCeiling, writes: harness.releaseWrites, lost: ended.lostClaimCount })
            .toEqual({ runs: ['a', 'b', 'x', 'y'], xInsideItsCeiling: 'RESERVED', xPastItsCeiling: 'COMPLETED', writes: ['55.0:a,b', '100.0:x'], lost: 1 });
    });

    it('still releases a finished claim at the renewal that would lapse it once the loop is disposed mid-batch, and leaves no timer', async () => {
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        await harness.advanceTo(10_000);
        const disposed = harness.workLoop.dispose();

        await harness.advanceTo(55_000);
        const a = await harness.readStatus('a');
        await harness.finish('b');
        await batch;
        await disposed;

        expect({ a, timers: harness.pendingTimerCount() }).toEqual({ a: 'COMPLETED', timers: 0 });
    });

    it('tries a release the store rejected again a tenth of the lease later, inside the claim\'s last lease', async () => {
        const failures = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => failures.mockRestore());
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        harness.rejectNextRelease();

        await harness.advanceTo(55_000);
        const afterRejection = await harness.readStatus('a');
        await harness.advanceTo(56_000);
        const afterRetry = await harness.readStatus('a');
        await harness.finish('b');
        const ended = await batch;

        expect({ afterRejection, afterRetry, writes: harness.releaseWrites })
            .toEqual({ afterRejection: 'RESERVED', afterRetry: 'COMPLETED', writes: ['55.0:rejected:a', '56.0:a'] });
        expect({ completed: ended.completedCount, lost: ended.lostClaimCount, end: ended.end }).toEqual({ completed: 1, lost: 1, end: 'drained' });
    });

    it('leaves a release the store rejected to the batch\'s own release when the batch ends before it is tried again', async () => {
        const failures = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        onTestFinished(() => failures.mockRestore());
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        harness.rejectNextRelease();

        await harness.advanceTo(55_000);
        await harness.finish('b');
        const ended = await batch;

        expect({ a: await harness.readStatus('a'), writes: harness.releaseWrites, completed: ended.completedCount, lost: ended.lostClaimCount })
            .toEqual({ a: 'COMPLETED', writes: ['55.0:rejected:a', '55.0:a'], completed: 1, lost: 1 });
    });

    it('ends the batch only once a release in flight at the lapse has landed, and writes and times that release once', async () => {
        const harness = await start({ a: FINISHED_ROW, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');
        const openReleases = harness.holdReleases();

        const advancing = harness.advanceTo(55_000);
        await vi.waitFor(() => expect(harness.releaseWrites).toEqual(['55.0:a']), { interval: 1 });
        harness.open('b');
        // Nothing between the claim's answer and the batch's wait for the release in flight reads the store or a
        // timer, so one turn of the event loop runs all of it.
        await new Promise((resolve) => setImmediate(resolve));
        const whileWriting = { ended: harness.batches.length, writes: [...harness.releaseWrites] };
        harness.skip(100);
        openReleases();
        await advancing;
        const ended = await batch;

        expect({
            whileWriting,
            a: await harness.readStatus('a'),
            writes: harness.releaseWrites,
            completed: ended.completedCount,
            lost: ended.lostClaimCount,
            releaseDurationMs: ended.releaseDurationMs
        }).toEqual({
            whileWriting: { ended: 0, writes: ['55.0:a'] },
            a: 'COMPLETED',
            writes: ['55.0:a'],
            completed: 1,
            lost: 1,
            // The batch waited 100 ms for the release in flight, which counts once.
            releaseDurationMs: LAPSE_RELEASE_WRITE_MS + 100
        });
    });

    it('releases a finished claim that answered retry for its retry, which another owner may then claim while the batch runs on', async () => {
        const harness = await start({ a: { held: false, answer: 'retry', expiresAfterMs: undefined }, b: HELD_ROW });
        const batch = harness.runBatch();
        await harness.running('b');

        await harness.advanceTo(55_000);
        const a = await harness.readStatus('a');
        await harness.advanceTo(59_000);
        const claimedElsewhere = await harness.claimElsewhere();
        const batchesEnded = harness.batches.length;
        await harness.finish('b');
        await batch;

        expect({ a, claimedElsewhere, batchesEnded }).toEqual({ a: 'RETRY', claimedElsewhere: ['a'], batchesEnded: 0 });
    });

    it('writes one release for a page of claims that all finish before the renewal that would lapse them', async () => {
        const names = toRowNames(16);
        const harness = await start(Object.fromEntries(names.map((name, index) => [name, index === 0 ? FINISHED_ROW : HELD_ROW])));

        const ended = await runFinishingAt(harness, Object.fromEntries(names.slice(1).map((name, index) => [name, 45_200 + index * 300])));

        expect({ writes: harness.releaseWrites, completed: ended.completedCount, lost: ended.lostClaimCount })
            .toEqual({ writes: [`49.4:${names.join(',')}`], completed: 16, lost: 0 });
    });

    it('writes one release at the renewal that would lapse every claim finished by then, however late each finished', async () => {
        const names = toRowNames(7);
        const harness = await start(Object.fromEntries(names.map((name, index) => [name, index === 0 ? FINISHED_ROW : HELD_ROW])));

        const ended = await runFinishingAt(harness, { r01: 46_000, r02: 48_000, r03: 50_500, r04: 52_000, r05: 54_000, r06: 70_000 });
        await harness.advanceTo(75_000);

        // r06 still runs at the ceiling: it lapses there (D1117, ruling 8), and its row is the only one left to claim.
        expect({ writes: harness.releaseWrites, completed: ended.completedCount, lost: ended.lostClaimCount, claimedElsewhere: await harness.claimElsewhere() })
            .toEqual({ writes: ['55.0:r00,r01,r02,r03,r04,r05'], completed: 6, lost: 1, claimedElsewhere: ['r06'] });
    });
});

describe.each<ALTestQueueStorage>(['memory', 'indexeddb'])('the %s queue', (storage) => {
    describeALWorkClaimLapseReleaseContract(storage, async () => {
        // Hours ahead of the wall clock and of the loop's clock, so a decision taken from any clock but the queue's shows.
        const readClock = () => Temporal.Now.instant().add({ hours: 3 });
        return { queue: await createALWorkTestQueue(storage, readClock), readClock: async () => readClock() };
    });
});
