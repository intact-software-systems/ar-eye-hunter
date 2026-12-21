import 'fake-indexeddb/auto';
import { describe, expect, it, onTestFinished } from 'vitest';

import { Temporal } from '@js-temporal/polyfill';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop, type ALWorkBatchDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort, type ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { createCountingIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { toResourceEntryWithKey, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../../shared-server/runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

import { createEngine, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';

/*
 * Scratch bench for #1227 (never merged). Measures, on the real queue stores with fake-indexeddb, what a work loop's
 * release costs: one `releaseAll` of a batch against one per claim, and a lane's drain under load on this branch.
 */

const LEASE_MS = 10_000;
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 40);
const DRAIN_ROWS = Number(process.env.BENCH_DRAIN_ROWS ?? 480);

type Storage = 'indexeddb' | 'memory' | 'postgres';

/** PostgreSQL runs only with `RALLAR_POSTGRES_INTEGRATION=1` and `DATABASE_URL`, as the Postgres integration tests do. */
const STORAGES: readonly Storage[] = process.env.RALLAR_POSTGRES_INTEGRATION === '1'
    ? ['postgres']
    : ['indexeddb', 'memory'];

interface Store {
    readonly queue: QueueBoxResourceEntryRepository;
    readonly types: ReadonlySet<string>;
    readonly newEntry: (effectId: string) => ResourceEntry;
    readonly countWrites: () => number;
    readonly resetCounts: () => void;
}

async function createStore(storage: Storage): Promise<Store> {
    const namespace = crypto.randomUUID();
    const typeId = `AL_BENCH_${namespace}`;
    const newEntry = (effectId: string) => toResourceEntryWithKey({ topicId: 'AL_BENCH', resourceId: namespace, contextId: effectId }, typeId, { effectId });
    const types = new Set([typeId]);
    switch (storage) {
        case 'memory':
            return { queue: new InMemoryQueueBox(), types, newEntry, countWrites: () => 0, resetCounts: () => undefined };
        case 'indexeddb': {
            const observer = createCountingIndexedDbOperationObserver();
            const queue = new IndexedDbQueueBox({ dbName: `release-bench-${namespace}`, observer });
            return { queue, types, newEntry, countWrites: () => observer.getCounts().total, resetCounts: () => observer.reset() };
        }
        case 'postgres': {
            const sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
            onTestFinished(async () => {
                try {
                    await sql`delete from resource_inbox where ri_resource_id = ${namespace}`;
                }
                finally {
                    await sql.end();
                }
            });
            const queue = new PSqlQueueBox(createPSqlResourceInboxRepository(sql, () => new Date()), Temporal.Now.instant);
            return { queue, types, newEntry, countWrites: () => 0, resetCounts: () => undefined };
        }
    }
}

function createPort(store: Store): ALWorkQueuePort {
    return createALWorkQueuePort({
        queue: store.queue,
        workTypes: store.types,
        leaseMs: LEASE_MS,
        nowMs: Date.now,
        random: () => 0.5,
        leaseRecovery: { kind: 'every-batch' }
    });
}

function toMedian(values: readonly number[]): number {
    const sorted = values.toSorted((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
}

function toP90(values: readonly number[]): number {
    const sorted = values.toSorted((a, b) => a - b);
    return sorted[Math.floor(sorted.length * 0.9)];
}

describe('scratch bench: release cost on the real stores', () => {
    it.each<[Storage, number]>(STORAGES.flatMap((storage) => [1, 4, 16].map((size): [Storage, number] => [storage, size])))(
        '%s, %i claims a batch: one release write a batch against one a claim',
        async (storage, batchSize) => {
            const store = await createStore(storage);
            const port = createPort(store);
            const results: Record<'batch' | 'per-claim', { ms: number[]; ops: number[]; }> = {
                batch: { ms: [], ops: [] },
                'per-claim': { ms: [], ops: [] }
            };
            for (let round = 0; round < ROUNDS; round += 1) {
                for (const mode of ['batch', 'per-claim'] as const) {
                    for (let index = 0; index < batchSize; index += 1) {
                        await store.queue.enqueueIfAbsent(store.newEntry(`${mode}-${round}-${index}`));
                    }
                    const claims = await port.claim({ maxCount: batchSize, observedEntries: undefined, heldTypes: new Set() });
                    expect(claims).toHaveLength(batchSize);
                    const releases = claims.map((claim) => ({ claim, outcome: { status: 'completed' as const } }));
                    store.resetCounts();
                    const startedAt = performance.now();
                    if (mode === 'batch') {
                        await port.releaseAll(releases);
                    }
                    else {
                        for (const release of releases) {
                            await port.releaseAll([release]);
                        }
                    }
                    results[mode].ms.push(performance.now() - startedAt);
                    results[mode].ops.push(store.countWrites());
                }
            }
            console.log(JSON.stringify({
                bench: 'release',
                storage,
                batchSize,
                rounds: ROUNDS,
                batch: { releaseCalls: 1, idbOps: toMedian(results.batch.ops), medianMs: toMedian(results.batch.ms), p90Ms: toP90(results.batch.ms) },
                perClaim: {
                    releaseCalls: batchSize,
                    idbOps: toMedian(results['per-claim'].ops),
                    medianMs: toMedian(results['per-claim'].ms),
                    p90Ms: toP90(results['per-claim'].ms)
                }
            }));
        },
        300_000
    );
});

describe('scratch bench: a lane drain under load on this branch', () => {
    it.each<[Storage, number]>(STORAGES.flatMap((storage) => [1, 4, 16].map((size): [Storage, number] => [storage, size])))(
        '%s, page size %i: drains every row',
        async (storage, pageSize) => {
            const store = await createStore(storage);
            const port = createPort(store);
            for (let index = 0; index < DRAIN_ROWS; index += 1) {
                await store.queue.enqueueIfAbsent(store.newEntry(`drain-${index}`));
            }
            const batchEnds: ((event: ALWorkBatchDiagnostics) => void)[] = [];
            const workLoop = new ALWorkLoop({
                timers: createDefaultTimers(),
                workerId: 'release-bench',
                port,
                queueEngine: createEngine(),
                ownsQueueEngine: false,
                clock: { nowMs: Date.now },
                pageSize,
                readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
                readNextReadyAtMs: () => readTestALWorkReadyAtMs(store.queue, store.types, Date.now()),
                selectReady: async (claimable, size) =>
                    toTestALWorkReadySelection(await claimable.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
                claimSuccessor: undefined,
                runClaimGroup: undefined,
                runClaim: async () => ({ status: 'completed' }),
                diagnostics: (event) => {
                    if (event.kind === 'work-batch') {
                        batchEnds.splice(0).forEach((resolve) => resolve(event));
                    }
                }
            });
            onTestFinished(() => workLoop.dispose());
            store.resetCounts();
            const startedAt = performance.now();
            let completed = 0;
            let batches = 0;
            const batchMs: number[] = [];
            while (completed < DRAIN_ROWS) {
                const ended = new Promise<ALWorkBatchDiagnostics>((resolve) => batchEnds.push(resolve));
                workLoop.committed(AL_WORK_UNDESCRIBED_COMMIT);
                const batch = await ended;
                completed += batch.completedCount;
                batches += 1;
                batchMs.push(batch.durationMs);
                expect(batches).toBeLessThan(DRAIN_ROWS * 2);
            }
            const elapsedMs = performance.now() - startedAt;
            console.log(JSON.stringify({
                bench: 'drain',
                storage,
                pageSize,
                rows: DRAIN_ROWS,
                batches,
                idbOps: store.countWrites(),
                idbOpsPerRow: Number((store.countWrites() / DRAIN_ROWS).toFixed(2)),
                elapsedMs: Math.round(elapsedMs),
                rowsPerSecond: Math.round(DRAIN_ROWS / (elapsedMs / 1000)),
                medianBatchMs: toMedian(batchMs)
            }));
        },
        300_000
    );
});
