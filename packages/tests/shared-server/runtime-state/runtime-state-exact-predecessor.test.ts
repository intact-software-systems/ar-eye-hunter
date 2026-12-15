import { expect, it } from 'vitest';

import { computeRuntimeStateGuardedBatchWrite } from '@shared-server/runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import { validateRuntimeStateGuardedBatch } from '@shared-server/runtime-state/guarded-batch/validate-runtime-state-guarded-batch.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import {
    createTransactionBoundPSqlRuntimeStateRepository,
    PSqlRuntimeStateRepository
} from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { writeRuntimeStateConditionalBatch } from '@shared-server/runtime-state/postgres/write-runtime-state-conditional-batch.ts';
import { writeRuntimeStateGuardedBatch } from '@shared-server/runtime-state/postgres/write-runtime-state-guarded-batch.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { createResourceInboxTestStorage } from '../queuebox/resource-inbox-test-storage.ts';
import { FakeRuntimeStateRepository } from './test-support/fake-runtime-state-repository.ts';

it.each(['sql', 'fake'] as const)('applies a current-value effect only across unchanged, non-regressing rows in %s', async (backend) => {
    const storage = backend === 'sql' ? await createResourceInboxTestStorage('current_value') : null;
    try {
        const repository = storage ? new PSqlRuntimeStateRepository(storage.sql) : new FakeRuntimeStateRepository();
        const stored = { namespace: 'authority', value: 'playing', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
        const cases = [
            { key: 'advanced', expectedValue: 'playing', expectedRevision: 0 },
            { key: 'different', expectedValue: 'other', expectedRevision: 1 },
            { key: 'regressed', expectedValue: 'playing', expectedRevision: 2 },
            { key: 'expiry', expectedValue: 'playing', expectedRevision: 1 }
        ];
        for (const { key } of cases) {
            const row = { ...stored, key };
            await repository.insertIfAbsent(row);
            await repository.upsert({ ...row, expireAtTimestamp: key === 'expiry' ? stored.expireAtTimestamp - 1000 : stored.expireAtTimestamp });
        }
        const guard = { ...stored, key: 'guard', operation: 'insert' as const };
        const effects = cases.map((entry) => ({
            ...stored,
            ...entry,
            effectId: entry.key,
            value: 'cancelled',
            operation: 'update-current-value' as const
        }));
        const batch = computeRuntimeStateGuardedBatchWrite(validateRuntimeStateGuardedBatch({ guard, effects }));
        const result = await repository.begin((transaction) => transaction.writeGuardedBatch(batch));
        expect(result.effects).toMatchObject([
            { status: 'applied', resultingRevision: 2 },
            { status: 'conflict' },
            { status: 'conflict' },
            { status: 'conflict' }
        ]);
    }
    finally {
        await storage?.close();
    }
});

it.runIf(process.env.RALLAR_POSTGRES_INTEGRATION === '1')('rolls back a current-value effect when its revision moves during the statement', async () => {
    const storage = await createResourceInboxTestStorage('current_value_overlap', 3);
    try {
        const repository = new PSqlRuntimeStateRepository(storage.sql);
        const row = { namespace: 'authority', key: 'attempt', value: 'playing', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
        await repository.insertIfAbsent(row);
        const batch = computeRuntimeStateGuardedBatchWrite({
            guard: { ...row, key: 'guard', operation: 'insert' },
            effects: [{
                ...row,
                effectId: 'attempt',
                operation: 'update-current-value',
                expectedValue: row.value,
                expectedRevision: 0,
                value: 'cancelled'
            }]
        });
        const checkpoint = Promise.withResolvers<number>();
        const release = Promise.withResolvers<void>();
        const writer = storage.sql.begin(async (transaction) => {
            await createTransactionBoundPSqlRuntimeStateRepository(transaction).upsert(row);
            // The transaction owns this write until release, giving the competing statement its old snapshot.
            const [backend] = await transaction<{ pid: number; }[]>`select pg_backend_pid() as pid`;
            checkpoint.resolve(backend.pid);
            await release.promise;
        });
        void writer.catch(checkpoint.reject);
        const writerPid = await checkpoint.promise;
        const revoke = () => storage.sql.begin((transaction) => writeRuntimeStateConditionalBatch(transaction, { creation: null, batch, inserts: [] }));
        const pending = Promise.allSettled([revoke()]);
        try {
            await expect.poll(async () => {
                const rows = await storage.sql<{ pid: number; }[]>`select pid from pg_stat_activity
                    where ${writerPid}::int = any(pg_blocking_pids(pid))`;
                return rows.length;
            }).toBeGreaterThan(0);
        }
        finally {
            release.resolve();
            await writer;
        }
        const [outcome] = await pending;
        expect(outcome).toMatchObject({ status: 'rejected', reason: expect.any(RuntimeStateWriteConflictError) });
        expect(await repository.findEntry(row.namespace, 'guard')).toBeUndefined();
        await revoke();
        expect(await repository.findEntry(row.namespace, row.key)).toMatchObject({ value: 'cancelled', revision: 2 });
    }
    finally {
        await storage.close();
    }
});

it.each(['guard', 'effect'] as const)('fences deleted and recreated revision-zero predecessors in an exact %s update', async (position) => {
    const storage = await createResourceInboxTestStorage(`exact_predecessor_${position}`);
    try {
        await storage.sql`insert into runtime_state_store(store_namespace,store_key,store_value,expire_at_ts,updated_ts,revision)
            values('exact','fence','incarnation-old',now() - interval '1 second',now(),0)`;
        const exact = {
            operation: 'update-exact' as const,
            namespace: 'exact',
            key: 'fence',
            expectedRevision: 0,
            expectedValue: 'incarnation-old',
            value: 'accepted',
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        };
        const other = { operation: 'insert' as const, namespace: 'exact', key: 'other', value: 'other', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
        const captured = computeRuntimeStateGuardedBatchWrite(validateRuntimeStateGuardedBatch({
            guard: position === 'guard' ? exact : other,
            effects: [{ effectId: 'effect', ...(position === 'guard' ? other : exact) }]
        }));
        await storage.sql`delete from runtime_state_store where store_namespace='exact' and store_key='fence'`;
        await storage.sql`insert into runtime_state_store(store_namespace,store_key,store_value,expire_at_ts,updated_ts,revision)
            values('exact','fence','incarnation-new','9999-01-01',now(),0)`;
        const result = await writeRuntimeStateGuardedBatch(storage.sql, captured);
        expect(position === 'guard' ? result.guard.status : result.effects[0].status).toBe('conflict');
        expect(await storage.sql`select store_value from runtime_state_store where store_namespace='exact' and store_key='fence'`)
            .toEqual([{ store_value: 'incarnation-new' }]);
        if (position === 'guard') {
            expect(await storage.sql`select store_key from runtime_state_store where store_key='other'`).toEqual([]);
        }
        const current = computeRuntimeStateGuardedBatchWrite(validateRuntimeStateGuardedBatch({
            guard: position === 'guard' ? { ...exact, expectedValue: 'incarnation-new' } : { ...other, key: 'accepted-guard' },
            effects: [{
                effectId: 'accepted',
                ...(position === 'guard' ? { ...other, key: 'accepted-effect' } : { ...exact, expectedValue: 'incarnation-new' })
            }]
        }));
        const applied = await writeRuntimeStateGuardedBatch(storage.sql, current);
        expect(position === 'guard' ? applied.guard : applied.effects[0]).toMatchObject({ status: 'applied', operation: 'update-exact', resultingRevision: 1 });
        const staleRevision = computeRuntimeStateGuardedBatchWrite(validateRuntimeStateGuardedBatch({
            guard: { ...exact, expectedValue: 'accepted' },
            effects: [{ ...other, key: 'stale-revision', effectId: 'stale-revision' }]
        }));
        expect((await writeRuntimeStateGuardedBatch(storage.sql, staleRevision)).guard.status).toBe('conflict');
    }
    finally {
        await storage.close();
    }
});

it('requires an exact expected value and rejects it on ordinary revision-only updates', () => {
    const guard = {
        operation: 'update-exact',
        namespace: 'exact',
        key: 'fence',
        expectedRevision: 0,
        value: 'new',
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    const effects = [{ effectId: 'effect', operation: 'insert', namespace: 'exact', key: 'effect', value: '{}', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }];
    expect(() => validateRuntimeStateGuardedBatch({ guard, effects })).toThrow();
    expect(() => validateRuntimeStateGuardedBatch({ guard: { ...guard, expectedValue: 1 }, effects })).toThrow();
    expect(() => validateRuntimeStateGuardedBatch({ guard: { ...guard, operation: 'update', expectedValue: 'old' }, effects })).toThrow();
    expect(() => validateRuntimeStateGuardedBatch({ guard: { ...guard, operation: 'update-current-value', expectedValue: 'old' }, effects })).toThrow();
});

it.each(['guard', 'effect'] as const)('keeps fake exact %s updates consistent with SQL across incarnation and revision conflicts', async (position) => {
    const repository = new FakeRuntimeStateRepository();
    const stored = { namespace: 'fake-exact', key: 'fence', value: 'old', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP };
    await repository.insertIfAbsent(stored);
    const exact = { ...stored, operation: 'update-exact' as const, expectedRevision: 0, expectedValue: 'old', value: 'accepted' };
    const other = { ...stored, operation: 'insert' as const, key: 'other' };
    const captured = computeRuntimeStateGuardedBatchWrite(validateRuntimeStateGuardedBatch({
        guard: position === 'guard' ? exact : other,
        effects: [{ effectId: 'effect', ...(position === 'guard' ? other : exact) }]
    }));
    await repository.deleteByKey(stored.namespace, stored.key);
    await repository.insertIfAbsent({ ...stored, value: 'new' });
    const stale = await repository.begin(() => repository.writeGuardedBatch(captured));
    expect(position === 'guard' ? stale.guard.status : stale.effects[0].status).toBe('conflict');
    expect((await repository.findEntry(stored.namespace, stored.key))?.value).toBe('new');
    const current = computeRuntimeStateGuardedBatchWrite(validateRuntimeStateGuardedBatch({
        guard: position === 'guard' ? { ...exact, expectedValue: 'new' } : { ...other, key: 'current' },
        effects: [{ effectId: 'current', ...(position === 'guard' ? { ...other, key: 'current-effect' } : { ...exact, expectedValue: 'new' }) }]
    }));
    const applied = await repository.begin(() => repository.writeGuardedBatch(current));
    expect(position === 'guard' ? applied.guard : applied.effects[0]).toMatchObject({ status: 'applied', operation: 'update-exact', resultingRevision: 1 });
    const staleRevision = computeRuntimeStateGuardedBatchWrite(validateRuntimeStateGuardedBatch({
        guard: { ...exact, expectedValue: 'accepted' },
        effects: [{ ...other, key: 'stale', effectId: 'stale' }]
    }));
    expect((await repository.begin(() => repository.writeGuardedBatch(staleRevision))).guard.status).toBe('conflict');
});
