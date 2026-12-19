import { describe, expect, it } from 'vitest';

import { ALOutboundPhaseTimings } from '@shared/alm/outbound/al-outbound-commit-phases.ts';
import { IndexedDbTransactionTimings } from '@shared/persistence/indexed-db-transaction-timings.ts';

/** A clock each phase moves by its own cost, and a store whose round trips each read phase makes. */
interface TimedStep {
    readonly clock: { nowMs: number; };
    readonly store: { readOperationCount: number; };
}

function createTimedStep(): TimedStep {
    return { clock: { nowMs: 1_000 }, store: { readOperationCount: 0 } };
}

function createPhaseTimings(
    step: TimedStep,
    transactionTimings: IndexedDbTransactionTimings | undefined
): ALOutboundPhaseTimings<'read' | 'write'> {
    return new ALOutboundPhaseTimings({
        nowMs: () => step.clock.nowMs,
        getReadOperationCount: () => step.store.readOperationCount,
        transactionTimings,
        windowStartedAtMs: step.clock.nowMs
    });
}

describe('the phase timings of one outbound step', () => {
    it('sums each phase over its runs, a failed run included, and returns each run\'s result unchanged', async () => {
        const step = createTimedStep();
        const timings = createPhaseTimings(step, undefined);

        const read = await timings.timeRead('read', async () => {
            step.clock.nowMs += 3;
            step.store.readOperationCount += 2;
            return 'read-result';
        });
        await expect(timings.time('write', async () => {
            step.clock.nowMs += 5;
            throw new Error('write failed');
        })).rejects.toThrow('write failed');
        await timings.time('write', async () => {
            step.clock.nowMs += 7;
            // A round trip outside a read phase is not the step's read.
            step.store.readOperationCount += 1;
        });

        expect(read).toBe('read-result');
        expect(timings.getDurationMs('read')).toBe(3);
        expect(timings.getDurationMs('write')).toBe(12);
        expect(timings.getReadOperationCount()).toBe(2);
    });

    it('states the transactions of the window from its start to now, and no window without a recorder', async () => {
        const step = createTimedStep();
        const recorder = new IndexedDbTransactionTimings({ nowMs: () => step.clock.nowMs, capacity: 8, mainThreadDelay: undefined });
        const db = { transaction: () => new FakeTransaction() };
        recorder.observe(db, 'outbound');
        db.transaction();
        step.clock.nowMs += 4;
        const timings = createPhaseTimings(step, recorder);
        step.clock.nowMs += 2;
        db.transaction();

        expect(timings.summarizeTransactions()).toEqual({
            transactionWindow: {
                truncated: false,
                scopes: [{
                    owner: 'outbound',
                    storeNames: ['entries'],
                    mode: 'readonly',
                    transactionCount: 1,
                    answeredRequestCount: 0,
                    waitDurationMs: 0,
                    maxWaitDurationMs: 0,
                    runDurationMs: 0,
                    openAtStartCount: 1,
                    openAtStartAgeDurationMs: 4,
                    maxOpenAtStartAgeDurationMs: 4,
                    openAtStartRunDurationMs: 2
                }]
            }
        });
        expect(createPhaseTimings(step, undefined).summarizeTransactions()).toEqual({});
    });
});

/** A read the page's database hands out that stays open. */
class FakeTransaction extends EventTarget {
    readonly objectStoreNames = ['entries'];
    readonly mode: IDBTransactionMode = 'readonly';
}
