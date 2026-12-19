import { describe, expect, it } from 'vitest';

import { toALOutboundWorkDiagnostic } from '@shared/alm/outbound/lane/to-al-outbound-work-diagnostic.ts';
import type { ALWorkBatchDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { IndexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';

/** A read the page's database hands out over one store; it stays open unless a case ends it. */
class FakeTransaction extends EventTarget {
    readonly objectStoreNames: readonly string[];
    readonly mode: IDBTransactionMode = 'readwrite';

    constructor(storeName: string) {
        super();
        this.objectStoreNames = [storeName];
    }
}

/**
 * A batch on the work clock, which reads 1_000 ms ahead of the recorder's: it started at 1_100, its run loop started
 * at 1_120 after its selection and reservation, and it ended at 1_200 after a release flush of 30 ms.
 */
const BATCH: ALWorkBatchDiagnostics = {
    kind: 'work-batch',
    batchStartedAtMs: 1_100,
    workerId: 'al-outbound:worker',
    durationMs: 100,
    claimedCount: 2,
    completedCount: 2,
    rescheduledCount: 0,
    rejectedCount: 0,
    expeditedCount: 0,
    selectionDurationMs: 4,
    claimDurationMs: 12,
    runDurationMs: 50,
    releaseDurationMs: 30,
    queueWaitMs: 7,
    lostClaimCount: 0,
    startedAtMs: 1_120,
    end: 'drained'
};

/** The recorder's transactions of that batch: one in its claim, one in its run, one in its release flush. */
function createRecordedBatch(): IndexedDbTransactionTimings {
    const clock = { nowMs: 100 };
    const timings = new IndexedDbTransactionTimings({ nowMs: () => clock.nowMs, capacity: 16, mainThreadDelay: undefined });
    const db = { transaction: (storeName: string) => new FakeTransaction(storeName) };
    timings.observe(db, 'outbound');
    clock.nowMs = 105;
    db.transaction('claim');
    clock.nowMs = 140;
    db.transaction('run');
    clock.nowMs = 180;
    db.transaction('release');
    clock.nowMs = 200;
    return timings;
}

function toBatchDiagnostic(transactionTimings: IndexedDbTransactionTimings | undefined) {
    return toALOutboundWorkDiagnostic(BATCH, {
        lane: 'durable',
        claimRuns: [],
        commitConflicts: [],
        transactionTimings,
        readWorkNowMs: () => 1_200
    });
}

describe('an outbound drain\'s statement', () => {
    it('relays the batch\'s own start, its selection and its queue wait after the fields before them', () => {
        const drain = toBatchDiagnostic(undefined);

        expect(drain).toMatchObject({
            kind: 'effect-drain',
            batchStartedAtMs: 1_100,
            selectionDurationMs: 4,
            queueWaitMs: 7
        });
        expect(Object.keys(drain).slice(-7)).toEqual([
            'claims',
            'expeditedCount',
            'end',
            'commitConflicts',
            'batchStartedAtMs',
            'selectionDurationMs',
            'queueWaitMs'
        ]);
    });

    it('states the transactions of its claim and of its release flush, each on the work clock, last', () => {
        const drain = toBatchDiagnostic(createRecordedBatch());

        expect(drain).toMatchObject({
            // From the batch's start to its run loop's: the selection and the reservation, and the sweep before them.
            claimTransactionWindow: {
                truncated: false,
                scopes: [{ owner: 'outbound', storeNames: ['claim'], transactionCount: 1, openAtStartCount: 0 }]
            },
            // The last `releaseDurationMs` before the batch's end; the claim's and the run's transactions are still open.
            releaseTransactionWindow: {
                truncated: false,
                scopes: [
                    { storeNames: ['claim'], transactionCount: 0, openAtStartCount: 1, openAtStartAgeDurationMs: 65 },
                    { storeNames: ['run'], transactionCount: 0, openAtStartCount: 1, openAtStartAgeDurationMs: 30 },
                    { storeNames: ['release'], transactionCount: 1, openAtStartCount: 0 }
                ]
            }
        });
        expect(Object.keys(drain).slice(-2)).toEqual(['claimTransactionWindow', 'releaseTransactionWindow']);
    });

    it('states no window for a lane whose page records no transactions', () => {
        const drain = toBatchDiagnostic(undefined);

        expect(Object.keys(drain)).not.toContain('claimTransactionWindow');
        expect(Object.keys(drain)).not.toContain('releaseTransactionWindow');
    });
});
