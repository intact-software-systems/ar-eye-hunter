import 'fake-indexeddb/auto';
import { describe, expect, it, onTestFinished } from 'vitest';

import { AL_WORK_READINESS_MEMORY_MS, ALWorkLoop, type ALWorkBatchDiagnostics } from '@shared/alm/work/al-work-loop.ts';
import { createALWorkQueuePort, type ALWorkQueuePort } from '@shared/alm/work/al-work-queue-port.ts';
import { AL_WORK_UNDESCRIBED_COMMIT } from '@shared/alm/work/al-work-readiness-memory.ts';
import { createCountingIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { IndexedDbQueueBox } from '@shared/queuebox/indexed-db-queue-box.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { createEngine, newWorkEntry, readTestALWorkReadyAtMs, toTestALWorkReadySelection } from './al-work-test-entries.ts';

/*
 * Scratch bench for #1227 (never merged). Measures, on the real queue stores with fake-indexeddb, what a work loop's
 * release costs: one `releaseAll` of a batch against one per claim, and a lane's drain under load on this branch.
 */

const TYPES: ReadonlySet<string> = new Set(['AL_TEST']);
const LEASE_MS = 10_000;
const ROUNDS = Number(process.env.BENCH_ROUNDS ?? 40);
const DRAIN_ROWS = Number(process.env.BENCH_DRAIN_ROWS ?? 480);

type Storage = 'indexeddb' | 'memory';

interface Store {
    readonly queue: QueueBoxResourceEntryRepository;
    readonly countWrites: () => number;
    readonly resetCounts: () => void;
}

function createStore(storage: Storage): Store {
    if (storage === 'memory') {
        return { queue: new InMemoryQueueBox(), countWrites: () => 0, resetCounts: () => undefined };
    }
    const observer = createCountingIndexedDbOperationObserver();
    const queue = new IndexedDbQueueBox({ dbName: `release-bench-${crypto.randomUUID()}`, observer });
    return {
        queue,
        countWrites: () => observer.getCounts().total,
        resetCounts: () => observer.reset()
    };
}

function createPort(queue: QueueBoxResourceEntryRepository): ALWorkQueuePort {
    return createALWorkQueuePort({
        queue,
        workTypes: TYPES,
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
    it.each<[Storage, number]>([
        ['indexeddb', 1],
        ['indexeddb', 4],
        ['indexeddb', 16],
        ['memory', 1],
        ['memory', 4],
        ['memory', 16]
    ])('%s, %i claims a batch: one release write a batch against one a claim', async (storage, batchSize) => {
        const store = createStore(storage);
        const port = createPort(store.queue);
        const results: Record<'batch' | 'per-claim', { ms: number[]; ops: number[]; }> = {
            batch: { ms: [], ops: [] },
            'per-claim': { ms: [], ops: [] }
        };
        for (let round = 0; round < ROUNDS; round += 1) {
            for (const mode of ['batch', 'per-claim'] as const) {
                for (let index = 0; index < batchSize; index += 1) {
                    await store.queue.enqueueIfAbsent(newWorkEntry('AL_TEST', `${mode}-${round}-${index}`));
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
    }, 300_000);
});

describe('scratch bench: a lane drain under load on this branch', () => {
    it.each<[Storage, number]>([
        ['indexeddb', 1],
        ['indexeddb', 4],
        ['indexeddb', 16],
        ['memory', 16]
    ])('%s, page size %i: drains every row', async (storage, pageSize) => {
        const store = createStore(storage);
        const port = createPort(store.queue);
        for (let index = 0; index < DRAIN_ROWS; index += 1) {
            await store.queue.enqueueIfAbsent(newWorkEntry('AL_TEST', `drain-${index}`));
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
            readNextReadyAtMs: () => readTestALWorkReadyAtMs(store.queue, TYPES, Date.now()),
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
    }, 300_000);
});
