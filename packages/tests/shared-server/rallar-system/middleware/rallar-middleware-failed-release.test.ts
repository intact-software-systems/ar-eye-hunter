import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { registerApplicationQueueReaderTasks } from '@shared-server/rallar-system/middleware/rallar-middleware-queue-registration.ts';
import { newALRoute, newALUntargetedMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { ResourceInboxLostReservationError } from '@shared/queuebox/queue-box-types.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY } from '@shared/queuebox/ResourceInboxRetryPolicy.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { InboxQueueReader } from '@shared/services/inbox-queue-reader.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createQueueResilience } from '../../../shared/app-inbox/fair-service-fixture.ts';

const TYPE = 'test.failed-release';
/** Far below the 60 s and 5 min that a claim of the two queues lasts, after which any server takes its row again. */
const SOON_MS = 4_000;

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** A queue whose storage can go out of reach, as a database does when its connections break. */
class ReachableQueueBox extends InMemoryQueueBox {
    isReachable = true;
    /** Whether the next release is written and only its answer lost. */
    losesReleaseAnswer = false;
    /** Whether another server claims the next released row at once. */
    claimsReleasedElsewhere = false;
    /** Rows whose release always fails, whatever the storage does. */
    readonly unreleasable = new Set<string>();
    /** How long an unreleasable row's release hangs before it fails. */
    refusalDelayMs = 0;
    releaseCalls = 0;
    concurrentReleases = 0;
    mostConcurrentReleases = 0;

    constructor() {
        super(new Map(), () => Temporal.Instant.fromEpochMilliseconds(Date.now()));
    }

    override async readWorkAdvertisement(
        ...input: Parameters<InMemoryQueueBox['readWorkAdvertisement']>
    ): ReturnType<InMemoryQueueBox['readWorkAdvertisement']> {
        this.requireReachable();
        return await super.readWorkAdvertisement(...input);
    }

    override async releaseEntries(
        ...input: Parameters<InMemoryQueueBox['releaseEntries']>
    ): ReturnType<InMemoryQueueBox['releaseEntries']> {
        this.releaseCalls += 1;
        this.concurrentReleases += 1;
        this.mostConcurrentReleases = Math.max(this.mostConcurrentReleases, this.concurrentReleases);
        try {
            await new Promise((resolve) => setTimeout(resolve, 1));
            this.requireReachable();
            if (input[0].some(({ entry }) => this.unreleasable.has(entry.key.resourceId))) {
                await new Promise((resolve) => setTimeout(resolve, this.refusalDelayMs));
                throw new Error('Release refused');
            }
            const released = await super.releaseEntries(...input);
            if (this.claimsReleasedElsewhere) {
                this.claimsReleasedElsewhere = false;
                await this.enqueue(input[0][0].entry);
            }
            if (this.losesReleaseAnswer) {
                this.losesReleaseAnswer = false;
                throw new Error('Connection closed');
            }
            return released;
        }
        finally {
            this.concurrentReleases -= 1;
        }
    }

    private requireReachable(): void {
        if (!this.isReachable) {
            throw new Error('Connection refused');
        }
    }
}

describe('a queue row whose release failed', () => {
    it.each([2, 6, 15, 25])('runs again before the next command of its context soon after %i s without the storage', async (outageSeconds) => {
        const harness = createHarness();
        await harness.enqueue('alice', 'first');
        await harness.enqueue('bob', 'other');
        await harness.loseStorageWhileRunning(['first', 'other'], outageSeconds);
        await harness.enqueue('alice', 'second');

        await vi.advanceTimersByTimeAsync(SOON_MS + 16_000);

        expect(harness.started.filter((row) => row !== 'other')).toEqual(['first', 'first', 'second']);
        expect(await harness.readStatus('alice', 'first')).toBe(EntityStatus.COMPLETED);
        expect(await harness.readStatus('alice', 'second')).toBe(EntityStatus.COMPLETED);
        await harness.stop();
    });

    it('is not run again when its release was written and only the answer was lost', async () => {
        const harness = createHarness();
        harness.queue.losesReleaseAnswer = true;
        await harness.enqueue('alice', 'first');
        await harness.start();
        harness.finish('first');
        await harness.enqueue('alice', 'second');

        await vi.advanceTimersByTimeAsync(SOON_MS);
        harness.finish('second');
        await vi.advanceTimersByTimeAsync(SOON_MS);

        expect(harness.started).toEqual(['first', 'second']);
        expect(await harness.readStatus('alice', 'first')).toBe(EntityStatus.COMPLETED);
        await harness.stop();
    });

    it('is left alone once another claim took it', async () => {
        const harness = createHarness();
        await harness.enqueue('alice', 'first');
        await harness.start();
        harness.queue.isReachable = false;
        harness.fail('first');
        await vi.advanceTimersByTimeAsync(1_000);
        const taken = await harness.claimElsewhere('alice', 'first');
        harness.queue.isReachable = true;

        await vi.advanceTimersByTimeAsync(20_000);

        expect(await harness.queue.getItem(taken.key)).toEqual(taken);
        expect(harness.started).toEqual(['first']);
        await harness.stop();
    });

    it('holds its context for five seconds when another server claims it after its late release', async () => {
        const harness = createHarness();
        await harness.enqueue('alice', 'first');
        harness.queue.claimsReleasedElsewhere = true;
        await harness.loseStorageWhileRunning(['first'], 2);
        await harness.enqueue('alice', 'second');
        while (harness.queue.claimsReleasedElsewhere) {
            await vi.advanceTimersByTimeAsync(10);
        }

        await vi.advanceTimersByTimeAsync(4_500);
        expect(harness.started).toEqual(['first']);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(harness.started).toEqual(['first', 'second']);
        await harness.stop();
    });

    it('lets the next command of its context start at once when its late release finished it', async () => {
        const harness = createHarness();
        await harness.enqueue('alice', 'first');
        await harness.start();
        harness.queue.isReachable = false;
        harness.finish('first');
        await vi.advanceTimersByTimeAsync(2_000);
        harness.queue.isReachable = true;
        await harness.enqueue('alice', 'second');
        await harness.waitForLateRelease('alice', 'first');
        await vi.advanceTimersByTimeAsync(500);

        expect(harness.started).toEqual(['first', 'second']);
        harness.finish('second');
        await harness.stop();
    });

    it('waits its turn among many: one release at a time, and few tries while the storage is out of reach', async () => {
        const harness = createHarness();
        const rows = Array.from({ length: 64 }, (_, index) => `row-${index}`);
        for (const row of rows) {
            await harness.enqueue(row, row);
        }
        await harness.start();
        await vi.waitFor(async () => {
            await vi.advanceTimersByTimeAsync(10);
            expect(harness.started.length).toBeGreaterThanOrEqual(8);
        });
        const running = [...harness.started];
        harness.queue.isReachable = false;
        harness.finishEveryRow();
        running.forEach((row) => harness.fail(row));
        await vi.advanceTimersByTimeAsync(100);
        const callsAtCut = harness.queue.releaseCalls;
        await vi.advanceTimersByTimeAsync(10_000);
        expect(harness.queue.releaseCalls - callsAtCut).toBeLessThanOrEqual(5);

        harness.queue.mostConcurrentReleases = 0;
        harness.queue.isReachable = true;
        while (harness.queue.releaseCalls < callsAtCut + rows.length) {
            await vi.advanceTimersByTimeAsync(1);
        }
        expect(harness.queue.mostConcurrentReleases).toBe(1);
        await vi.advanceTimersByTimeAsync(SOON_MS);

        expect(harness.started).toEqual(expect.arrayContaining(rows));
        for (const row of rows) {
            expect(await harness.readStatus(row, row)).toBe(EntityStatus.COMPLETED);
        }
        await harness.stop();
    });

    it('does not hold up other rows when its release keeps failing, and is tried once a second at most', async () => {
        const harness = createHarness();
        harness.finishEveryRow();
        harness.queue.unreleasable.add('first');
        await harness.enqueue('alice', 'first');
        await harness.start();
        await vi.advanceTimersByTimeAsync(1_500);
        await harness.enqueue('bob', 'other');
        const callsBefore = harness.queue.releaseCalls;
        await vi.advanceTimersByTimeAsync(10_000);

        expect(await harness.readStatus('bob', 'other')).toBe(EntityStatus.COMPLETED);
        expect(harness.queue.releaseCalls - callsBefore).toBeLessThanOrEqual(12);
        await harness.stop();
    });

    it('starts the rows of other contexts at once while its release hangs', async () => {
        const harness = createHarness();
        harness.finishEveryRow();
        harness.queue.unreleasable.add('first');
        await harness.enqueue('alice', 'first');
        await harness.start();
        harness.queue.refusalDelayMs = 20_000;
        await vi.advanceTimersByTimeAsync(2_000);
        for (let index = 0; index < 12; index += 1) {
            await harness.enqueue(`other-${index}`, `other-${index}`);
            harness.engine.wake();
            await vi.advanceTimersByTimeAsync(2_500);
            expect(harness.started).toContain(`other-${index}`);
        }
        const stopping = harness.engine.stop().catch(() => undefined);
        await vi.advanceTimersByTimeAsync(20_000);
        await stopping;
    });

    it('runs again before a newer command of its context, in every one of many contexts', async () => {
        const harness = createHarness();
        const contexts = Array.from({ length: 8 }, (_, index) => `context-${index}`);
        for (const context of contexts) {
            await harness.enqueue(context, `${context}:first`);
        }
        await harness.loseStorageWhileRunning(contexts.map((context) => `${context}:first`), 6);
        for (const context of contexts) {
            await harness.enqueue(context, `${context}:second`);
        }

        await vi.advanceTimersByTimeAsync(SOON_MS + 16_000);

        for (const context of contexts) {
            expect(harness.started.filter((row) => row.startsWith(context))).toEqual([
                `${context}:first`,
                `${context}:first`,
                `${context}:second`
            ]);
        }
        await harness.stop();
    });

    it('runs again within a second of its release, and so does the next command, while one of another context still runs', async () => {
        const harness = createHarness();
        harness.queue.unreleasable.add('first');
        await harness.enqueue('bob', 'long');
        await harness.enqueue('alice', 'first');
        await harness.loseStorageWhileRunning(['first'], 2);
        await harness.enqueue('alice', 'second');
        await vi.advanceTimersByTimeAsync(4_500);
        harness.queue.unreleasable.clear();
        await harness.waitForLateRelease('alice', 'first');
        await vi.advanceTimersByTimeAsync(1_000);

        expect(harness.started).toEqual(['long', 'first', 'first', 'second']);
        harness.finish('long');
        await harness.stop();
    });

    it('lets the next row be released when its own release fails again', async () => {
        const harness = createHarness();
        harness.queue.unreleasable.add('first');
        await harness.enqueue('alice', 'first');
        await harness.enqueue('bob', 'other');
        await harness.loseStorageWhileRunning(['first', 'other'], 2);

        await vi.advanceTimersByTimeAsync(SOON_MS + 1_000);

        expect(await harness.readStatus('bob', 'other')).toBe(EntityStatus.COMPLETED);
        await harness.stop();
    });

    it('frees its context once its claim could have lapsed', async () => {
        const harness = createHarness();
        harness.queue.unreleasable.add('first');
        await harness.enqueue('alice', 'first');
        await harness.loseStorageWhileRunning(['first'], 2);
        await harness.enqueue('alice', 'second');
        await vi.advanceTimersByTimeAsync(60_000);
        expect(harness.started).not.toContain('second');

        await vi.advanceTimersByTimeAsync(ResourceInboxResilience.DEFAULT_RESERVATION_LEASE_MS);

        expect(harness.started).toContain('second');
        await harness.stop();
    });

    it('is given up for good once: a lost answer to that neither repeats it nor holds its context', async () => {
        const harness = createHarness({ maxAttempts: 1 });
        await harness.enqueue('alice', 'first');
        await harness.start();
        harness.fail('first');
        await harness.enqueue('alice', 'second');
        harness.finishEveryRow();
        await vi.advanceTimersByTimeAsync(SOON_MS + 6_000);

        expect(harness.finalized).toEqual(['first', 'first']);
        expect(harness.started).toEqual(['first', 'second']);
        await harness.stop();
    });

    it('does not count against the queue when it is released late', async () => {
        const harness = createHarness({ failuresBeforePause: 5 });
        const rows = Array.from({ length: 8 }, (_, index) => `row-${index}`);
        for (const row of rows) {
            await harness.enqueue(row, row);
        }
        await harness.loseStorageWhileRunning(rows, 2);
        await vi.advanceTimersByTimeAsync(SOON_MS);

        expect(harness.started.toSorted()).toEqual([...rows, ...rows].toSorted());
        await harness.stop();
    });

    it('does not keep a server from stopping', async () => {
        const harness = createHarness();
        await harness.enqueue('alice', 'first');
        await harness.loseStorageWhileRunning(['first'], 3);
        harness.queue.isReachable = false;

        let stopped = false;
        const stopping = harness.engine.stop().then(() => {
            stopped = true;
        });
        await vi.advanceTimersByTimeAsync(10);
        await stopping;

        expect(stopped).toBe(true);
    });

    it('runs again soon in the outbox too', async () => {
        const harness = createHarness();
        await harness.enqueueOutbox('room', 'work');
        await harness.start();
        harness.outbox.isReachable = false;
        harness.fail('work');
        await vi.advanceTimersByTimeAsync(6_000);
        harness.finishEveryRow();
        harness.outbox.isReachable = true;

        await vi.advanceTimersByTimeAsync(SOON_MS + 16_000);

        expect(harness.started).toEqual(['work', 'work']);
        await harness.stop();
    });
});

function createHarness(
    { maxAttempts = DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts, failuresBeforePause = 10 }: {
        readonly maxAttempts?: number;
        readonly failuresBeforePause?: number;
    } = {}
) {
    vi.useFakeTimers({ now: 10_000 });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const queue = new ReachableQueueBox();
    const outbox = new ReachableQueueBox();
    const pause = Temporal.Duration.from({ seconds: 10 });
    const inboxResilience = ResourceInboxResilience.create({
        circuitBreakerPolicy: new CircuitBreakerPolicy(failuresBeforePause, pause, pause, pause),
        retryPolicy: { ...DEFAULT_RESOURCE_INBOX_RETRY_POLICY, maxAttempts },
        reservationLeaseMs: ResourceInboxResilience.DEFAULT_RESERVATION_LEASE_MS,
        isServerFailure: () => true
    });
    const finalized: string[] = [];
    const engine = new InboxOutboxEngine({ nowEpochMs: () => Date.now(), random: () => 0.5, reportTaskFailure: () => undefined });
    const inboxReader = new InboxQueueReader(queue, {
        newLaneConcurrency: 8,
        newLaneHeldRows: 64,
        flightEntryListener: (settlement) => engine.retainSettlingWork(InboxQueueReader.INBOX_ENQUEUE_TYPE, settlement),
        nowEpochMs: () => Date.now(),
        onRetryExhausted: async ({ entry, reservationAttempt }) => {
            finalized.push(entry.key.resourceId);
            const [failed] = (await queue.releaseEntries([
                { entry, disposition: { status: EntityStatus.FAILED, delayMs: null } }
            ])).values();
            if (failed === undefined) {
                throw new ResourceInboxLostReservationError(entry.key, reservationAttempt);
            }
            if (finalized.length === 1) {
                throw new Error('Connection closed');
            }
            return failed;
        }
    });
    const outboxReader = new OutboxQueueReader(outbox);
    const started: string[] = [];
    const gates = new Map<string, PromiseWithResolvers<void>>();
    let finishesEveryRow = false;
    const onMessage = async (_message: ALMessage, entry: ResourceEntry) => {
        started.push(entry.key.resourceId);
        if (!finishesEveryRow) {
            const gate = Promise.withResolvers<void>();
            gates.set(entry.key.resourceId, gate);
            await gate.promise;
        }
    };
    inboxReader.onInboxMessageDo(TYPE, { onMessage });
    outboxReader.onOutboxMessageDo(TYPE, { onMessage }, ['test.failed-release']);
    registerApplicationQueueReaderTasks({
        engine,
        nowEpochMs: () => Date.now(),
        inboxQueueReader: inboxReader,
        outboxQueueReader: outboxReader,
        appInboxResilience: inboxResilience,
        appOutboxResilience: createQueueResilience()
    });
    const start = async () => {
        engine.start();
        await vi.advanceTimersByTimeAsync(10);
    };
    const readRow = async (contextId: string, rowId: string) => {
        const row = await queue.getItem({ topicId: 'test.failed-release', contextId, resourceId: rowId });
        if (row === undefined) {
            throw new Error(`No row ${rowId}`);
        }
        return row;
    };
    return {
        engine,
        queue,
        outbox,
        started,
        finalized,
        start,
        finish: (rowId: string) => gates.get(rowId)!.resolve(),
        fail: (rowId: string) => gates.get(rowId)!.reject(new Error('Connection closed')),
        finishEveryRow: () => {
            finishesEveryRow = true;
        },
        enqueue: (contextId: string, rowId: string) => inboxReader.enqueueIfAbsent(createMessage(contextId, rowId)),
        enqueueOutbox: (contextId: string, rowId: string) => outboxReader.enqueueIfAbsent(createMessage(contextId, rowId)),
        readStatus: async (contextId: string, rowId: string) => (await readRow(contextId, rowId)).status,
        /** The rows run when the storage goes, fail on it, and would finish once run again. */
        async loseStorageWhileRunning(rowIds: readonly string[], outageSeconds: number) {
            await start();
            queue.isReachable = false;
            rowIds.forEach((rowId) => gates.get(rowId)!.reject(new Error('Connection closed')));
            finishesEveryRow = true;
            await vi.advanceTimersByTimeAsync(outageSeconds * 1_000);
            queue.isReachable = true;
        },
        async waitForLateRelease(contextId: string, rowId: string) {
            while ((await readRow(contextId, rowId)).status === EntityStatus.RESERVED) {
                await vi.advanceTimersByTimeAsync(10);
            }
        },
        /** The row as the claim of another server leaves it. */
        async claimElsewhere(contextId: string, rowId: string) {
            const row = await readRow(contextId, rowId);
            const taken = { ...row, dequeueAudit: { ...row.dequeueAudit, attempts: row.dequeueAudit.attempts + 1 } };
            await queue.enqueue(taken);
            return await readRow(contextId, rowId);
        },
        async stop() {
            const stopped = engine.stop();
            await vi.advanceTimersByTimeAsync(1_000);
            await stopped;
        }
    };
}

function createMessage(contextId: string, rowId: string): ALMessage {
    return newALUntargetedMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'api-v1',
        route: newALRoute('test.failed-release', contextId, rowId),
        typeId: TYPE,
        resource: { rowId },
        options: { ttlMs: 300_000 }
    });
}
