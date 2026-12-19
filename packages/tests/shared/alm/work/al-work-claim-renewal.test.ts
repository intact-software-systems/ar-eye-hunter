import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_INBOUND_WORK_LEASE_MS } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { AL_OUTBOUND_WORK_LEASE_MS } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { AL_RECEIPT_RECORD_WORK_LEASE_MS } from '@shared/alm/receipt-record/al-receipt-record-worker.ts';
import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop, type ALWorkBatchDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '@shared/persistence/open-indexed-db.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toIndexedDbQueueStoreDefinition } from '@shared/queuebox/indexed-db-queue-box-store.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import { ResourceInboxLostReservationError, type QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';

import '../../../setup-browser-indexeddb.ts';
import { createManualTimers } from '../../resilience/manual-timers.ts';
import { createEngine, newWorkEntry, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';

const AL_TEST_TYPES: ReadonlySet<string> = new Set(['AL_TEST']);
// Every ALM durable lane leases its claims for the same 10 s; the cases below run on that lease.
const LEASE_MS = AL_INBOUND_WORK_LEASE_MS;

type ALTestQueueStorage = 'memory' | 'indexeddb';

/** One work loop over the shared queue, as one tab's or one server instance's lane is. */
interface ClaimingInstance {
    readonly workLoop: ALWorkLoop;
    /** Resolves at the end of the instance's next batch. */
    nextBatchEnd(): Promise<ALWorkBatchDiagnostics>;
}

interface LongHandlerRun {
    readonly queue: QueueBoxResourceEntryRepository;
    /** Each run of a claim, in order: `<instance>:<effectId>`. */
    readonly runs: string[];
    /** Each release the queue refused because the reservation it named was taken over, by instance. */
    readonly lostReleases: string[];
    readonly first: ClaimingInstance;
    readonly second: ClaimingInstance;
    /** Lets the first instance's held handler return its outcome. */
    openFirstHandler(): void;
    /** Moves the one clock both instances and the queue read, running every timer either scheduled on the way. */
    advance(ms: number): Promise<void>;
}

describe('the lane leases every claim for the same span', () => {
    it('leases inbound, outbound and receipt-record claims for 10 s', () => {
        expect([AL_INBOUND_WORK_LEASE_MS, AL_OUTBOUND_WORK_LEASE_MS, AL_RECEIPT_RECORD_WORK_LEASE_MS])
            .toEqual([10_000, 10_000, 10_000]);
    });
});

describe.each<ALTestQueueStorage>(['memory', 'indexeddb'])('a claim whose handler outlives its lease (%s queue)', (storage) => {
    it('is not run again by a second work loop while its first handler still runs', async () => {
        const run = await startLongHandlerRun(storage, { first: 'completed', second: 'completed' });

        await run.advance(LEASE_MS + 1);
        await triggerBatch(run.second);

        expect(run.runs).toEqual(['first:w-long']);
        run.openFirstHandler();
    });

    it('releases the first handler\'s outcome and spends one attempt', async () => {
        // The first run did the work; a second run that fails would schedule it a third time.
        const run = await startLongHandlerRun(storage, { first: 'completed', second: 'retry' });

        await run.advance(LEASE_MS + 1);
        await triggerBatch(run.second);
        const firstEnd = run.first.nextBatchEnd();
        run.openFirstHandler();
        await firstEnd;

        const row = await run.queue.getItem(newWorkEntry('AL_TEST', 'w-long').key);
        expect({
            runs: run.runs,
            lostReleases: run.lostReleases,
            status: row?.status,
            attempts: row?.dequeueAudit.attempts
        }).toEqual({
            runs: ['first:w-long'],
            lostReleases: [],
            status: EntityStatus.COMPLETED,
            attempts: 1
        });
    });
});

interface LongHandlerAnswers {
    readonly first: 'completed' | 'retry';
    readonly second: 'completed' | 'retry';
}

async function startLongHandlerRun(storage: ALTestQueueStorage, answers: LongHandlerAnswers): Promise<LongHandlerRun> {
    // A row stamps its own due time from the wall clock as it is built, so the lane clock starts past it.
    const timers = createManualTimers(Date.now() + 1_000);
    const nowMs = () => timers.nowMs();
    const queue = await createQueue(storage, () => Temporal.Instant.fromEpochMilliseconds(nowMs()));
    const runs: string[] = [];
    const lostReleases: string[] = [];
    const releaseEntries = queue.releaseEntries.bind(queue);
    const gate = Promise.withResolvers<void>();
    let releasingInstance = '';
    vi.spyOn(queue, 'releaseEntries').mockImplementation(async (releases) => {
        try {
            return await releaseEntries(releases);
        }
        catch (error) {
            if (error instanceof ResourceInboxLostReservationError) {
                lostReleases.push(releasingInstance);
            }
            throw error;
        }
    });
    const createInstance = (name: 'first' | 'second'): ClaimingInstance => {
        const batchEnds: ((event: ALWorkBatchDiagnostics) => void)[] = [];
        const port = createALWorkQueuePort({
            queue,
            workTypes: AL_TEST_TYPES,
            leaseMs: LEASE_MS,
            nowMs,
            random: () => 0.5,
            leaseRecovery: { kind: 'every-batch' }
        });
        const workLoop = new ALWorkLoop({
            timers,
            workerId: `${name}-worker`,
            port: {
                ...port,
                releaseAll: async (releases) => {
                    releasingInstance = name;
                    await port.releaseAll(releases);
                }
            },
            queueEngine: createEngine(),
            ownsQueueEngine: false,
            clock: { nowMs },
            pageSize: 16,
            readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
            readNextReadyAtMs: () => readTestALWorkReadyAtMs(queue, AL_TEST_TYPES, nowMs()),
            selectReady: async (claimable, size) =>
                toTestALWorkReadySelection(
                    await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })
                ),
            claimSuccessor: undefined,
            runClaim: async (claim) => {
                runs.push(`${name}:${claim.entry.key.contextId}`);
                if (name === 'first') {
                    await gate.promise;
                }
                return { status: answers[name] };
            },
            diagnostics: (event) => {
                if (event.kind === 'work-batch') {
                    batchEnds.splice(0).forEach((resolve) => resolve(event));
                }
            }
        });
        // A disposal joins the batch the gate holds, so the gate opens first.
        onTestFinished(async () => {
            gate.resolve();
            await workLoop.dispose();
        });
        return {
            workLoop,
            nextBatchEnd: () => new Promise((resolve) => batchEnds.push(resolve))
        };
    };
    const first = createInstance('first');
    const second = createInstance('second');
    await queue.enqueueIfAbsent(newWorkEntry('AL_TEST', 'w-long'));
    first.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
    await expect.poll(() => runs).toEqual(['first:w-long']);
    return {
        queue,
        runs,
        lostReleases,
        first,
        second,
        openFirstHandler: () => gate.resolve(),
        advance: (ms) => timers.advance(ms)
    };
}

/** Runs one batch of the instance, as its engine's next round or a commit it heard would. */
async function triggerBatch(instance: ClaimingInstance): Promise<ALWorkBatchDiagnostics> {
    const ended = instance.nextBatchEnd();
    instance.workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
    return await ended;
}

async function createQueue(
    storage: ALTestQueueStorage,
    now: () => Temporal.Instant
): Promise<QueueBoxResourceEntryRepository> {
    if (storage === 'memory') {
        return new InMemoryQueueBox(undefined, now);
    }
    const connection = new IndexedDbConnection(() =>
        openIndexedDbWithStores(`al-work-claim-renewal-${crypto.randomUUID()}`, [toIndexedDbQueueStoreDefinition('entries')])
    );
    const db = await connection.open();
    onTestFinished(() => db.close());
    return new IndexedDbQueueBox({ connection, storeName: 'entries', now, observer: createPassThroughIndexedDbOperationObserver() });
}
