import type { PSqlParameter, PSqlRows, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { RuntimeStateReadBatchSelector } from '@shared-server/runtime-state/read-batch/runtime-state-read-batch.ts';
import { selectRuntimeStateReadBatch } from '@shared-server/runtime-state/read-batch/select-runtime-state-read-batch.ts';
import {
    createDensePrefixSuffixReadBatchFixture,
    createPrefixSuffixReadBatchFixture
} from '@shared-test/shared-server/prefix-suffix-read-batch-fixture.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { createApiV1TestPGliteDatabaseLifecycle } from './api-v1-test-pglite-database.ts';

const FUTURE_MS = Date.parse('9999-12-31T23:59:59.999Z');
const FLOOR_MS = Date.parse('2030-01-01T00:00:00.000Z');

test('PGlite returns dense runtime-state key and prefix selections as one driver row per selected entry', async () => {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const sql = lifecycle.database;
    const namespace = `read-batch-${crypto.randomUUID()}`;
    const seed = new PSqlRuntimeStateRepository(sql);

    try {
        await seed.upsert({ namespace, key: 'prefix:b', value: 'prefix-b', expireAtTimestamp: FUTURE_MS });
        await seed.upsert({ namespace, key: 'exact', value: 'exact-value', expireAtTimestamp: FUTURE_MS });
        await seed.upsert({ namespace, key: 'prefix:a', value: 'prefix-a', expireAtTimestamp: FUTURE_MS });
        await seed.upsert({ namespace: `${namespace}:sibling`, key: 'prefix:a', value: 'sibling', expireAtTimestamp: FUTURE_MS });
        const driverRowCounts: number[] = [];
        const repository = new PSqlRuntimeStateRepository(
            observeDriverRowCounts(sql, driverRowCounts)
        );
        const selectors = createSelectors(namespace);

        const selections = await repository.readRuntimeStateBatch(selectors);

        assert.deepEqual(toSelectionKeys(selections), [{
            selectorId: 'missing',
            keys: []
        }, {
            selectorId: 'prefix',
            keys: ['prefix:a', 'prefix:b']
        }, {
            selectorId: 'exact',
            keys: ['exact']
        }]);
        assert.deepEqual(
            { ...selections[2].entries[0], updatedTimestamp: undefined },
            { key: 'exact', value: 'exact-value', expireAtTimestamp: FUTURE_MS, updatedTimestamp: undefined, revision: 0 }
        );
        assert.ok(Number.isFinite(Date.parse(selections[2].entries[0].updatedTimestamp)));
        assert.deepEqual(driverRowCounts, [3]);
    }
    finally {
        await lifecycle.close();
    }
});

test('PGlite selects literal prefix-suffix matches in caller order and C key order', async () => {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const namespace = `read-batch-${crypto.randomUUID()}`;
    const fixture = createPrefixSuffixReadBatchFixture(namespace);
    const repository = new PSqlRuntimeStateRepository(lifecycle.database);

    try {
        for (const [index, entry] of fixture.entries.entries()) {
            await repository.upsert({ namespace: entry.namespace, key: entry.key, value: `value-${index}`, expireAtTimestamp: FUTURE_MS });
        }

        const selections = await repository.readRuntimeStateBatch(fixture.selectors);

        assert.deepEqual(toSelectionKeys(selections), fixture.expectedSelections);
    }
    finally {
        await lifecycle.close();
    }
});

test('PGlite selects a dense workspace\'s prefix-suffix matches exactly as the in-memory selection does', async () => {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const namespace = `read-batch-${crypto.randomUUID()}`;
    const fixture = createDensePrefixSuffixReadBatchFixture(namespace);
    const repository = new PSqlRuntimeStateRepository(lifecycle.database);

    try {
        for (const [index, entry] of fixture.entries.entries()) {
            await repository.upsert({ namespace: entry.namespace, key: entry.key, value: `value-${index}`, expireAtTimestamp: FUTURE_MS });
        }

        const selections = await repository.readRuntimeStateBatch(fixture.selectors);

        assert.deepEqual(toSelectionKeys(selections), fixture.expectedSelections);
    }
    finally {
        await lifecycle.close();
    }
});

test('PGlite probes a version of exactly the rows a batch reads that every write of one of them moves', async () => {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const namespace = `read-batch-${crypto.randomUUID()}`;
    const repository = new PSqlRuntimeStateRepository(lifecycle.database);
    const selectors = createSelectors(namespace);

    try {
        assert.equal(await repository.readRuntimeStateBatchVersion(selectors), undefined);
        await repository.upsert({ namespace, key: 'prefix:a', value: 'prefix-a', expireAtTimestamp: FUTURE_MS });
        await repository.upsert({ namespace, key: 'exact', value: 'exact-value', expireAtTimestamp: FUTURE_MS });
        const initial = await repository.readRuntimeStateBatchVersion(selectors);

        assert.deepEqual(initial?.expireAtEpochMs, [FUTURE_MS]);
        // The full read names the same version from its own statement, so a value read with it can be kept under it.
        const versioned = await repository.readRuntimeStateBatchWithVersion(selectors);
        assert.deepEqual(versioned.version, initial);
        assert.deepEqual(versioned.selections, await repository.readRuntimeStateBatch(selectors));
        assert.deepEqual(await repository.readRuntimeStateBatchVersion(selectors), initial);
        await repository.upsert({ namespace: `${namespace}:sibling`, key: 'prefix:a', value: 'sibling', expireAtTimestamp: FUTURE_MS });
        assert.deepEqual(await repository.readRuntimeStateBatchVersion(selectors), initial);

        await repository.upsert({ namespace, key: 'prefix:a', value: 'prefix-a-updated', expireAtTimestamp: FUTURE_MS });
        const updated = await repository.readRuntimeStateBatchVersion(selectors);
        assert.notEqual(updated?.version, initial?.version);

        await lifecycle.database.begin(async (transaction) => {
            await transaction`delete from runtime_state_store where store_namespace = ${namespace} and store_key = 'exact'`;
            await transaction`
              insert into runtime_state_store (store_namespace, store_key, store_value, expire_at_ts)
              values (${namespace}, 'exact', 'replaced-value', to_timestamp(${FUTURE_MS} / 1000.0))
            `;
        });
        assert.notEqual((await repository.readRuntimeStateBatchVersion(selectors))?.version, updated?.version);
    }
    finally {
        await lifecycle.close();
    }
});

test('PGlite probes every selector group in one statement, each group reporting the version its own probe reports', async () => {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const namespace = `read-batch-${crypto.randomUUID()}`;
    const repository = new PSqlRuntimeStateRepository(lifecycle.database);
    const groups = ['first', 'empty', 'third'].map((group) => createSelectors(`${namespace}:${group}`));

    try {
        assert.deepEqual(await repository.readRuntimeStateBatchVersions(groups), [undefined, undefined, undefined]);
        await repository.upsert({ namespace: `${namespace}:first`, key: 'prefix:a', value: 'first-a', expireAtTimestamp: FUTURE_MS });
        await repository.upsert({ namespace: `${namespace}:third`, key: 'exact', value: 'third-exact', expireAtTimestamp: FUTURE_MS });
        await repository.upsert({ namespace: `${namespace}:third`, key: 'prefix:b', value: 'third-b', expireAtTimestamp: FUTURE_MS });
        const statementsBefore = lifecycle.database.getExecutorCounters?.()?.statements ?? 0;

        const versions = await repository.readRuntimeStateBatchVersions(groups);

        assert.equal((lifecycle.database.getExecutorCounters?.()?.statements ?? 0) - statementsBefore, 1);
        const ownVersions = await Promise.all(
            groups.map(async (selectors) => (await repository.readRuntimeStateBatchVersion(selectors))?.version)
        );
        assert.deepEqual(versions, ownVersions);
        assert.equal(versions[1], undefined);
        assert.deepEqual(await repository.readRuntimeStateBatchVersions([]), []);
    }
    finally {
        await lifecycle.close();
    }
});

test('PGlite filters a prefix range by stored-value containment and an expiry floor as the in-memory selection does', async () => {
    const lifecycle = await createApiV1TestPGliteDatabaseLifecycle();
    const namespace = `read-batch-${crypto.randomUUID()}`;
    const driverRowCounts: number[] = [];
    const seed = new PSqlRuntimeStateRepository(lifecycle.database);
    const repository = new PSqlRuntimeStateRepository(observeDriverRowCounts(lifecycle.database, driverRowCounts));
    const selectors: readonly RuntimeStateReadBatchSelector[] = [{
        selectorId: 'live-sessions',
        kind: 'prefix-containing',
        namespace,
        keyPrefix: 'principal=alice:',
        storedValueContains: { status: 'active', disconnectedAtEpochMs: null }
    }, {
        selectorId: 'unpurged-presence',
        kind: 'prefix-expiring-after',
        namespace,
        keyPrefix: 'presence:',
        expiringAfterTimestamp: FLOOR_MS
    }, {
        selectorId: 'ended-presence',
        kind: 'prefix-expiring-within',
        namespace,
        keyPrefix: 'presence:',
        expiringAfterTimestamp: FLOOR_MS,
        expiringByTimestamp: FLOOR_MS + 1
    }];

    try {
        for (let index = 0; index < 40; index += 1) {
            await seed.upsert({
                namespace,
                key: `principal=alice:session=closed-${index}`,
                value: '{"status":"disconnected","disconnectedAtEpochMs":2}',
                expireAtTimestamp: FUTURE_MS
            });
        }
        await seed.upsert({
            namespace,
            key: 'principal=alice:session=open',
            value: '{"status":"active","disconnectedAtEpochMs":null}',
            expireAtTimestamp: FUTURE_MS
        });
        await seed.upsert({ namespace, key: 'principal=alice:session=unset', value: '{"status":"active"}', expireAtTimestamp: FUTURE_MS });
        await seed.upsert({
            namespace,
            key: 'principal=bob:session=open',
            value: '{"status":"active","disconnectedAtEpochMs":null}',
            expireAtTimestamp: FUTURE_MS
        });
        await seed.upsert({ namespace, key: 'presence:at-floor', value: '{}', expireAtTimestamp: FLOOR_MS });
        await seed.upsert({ namespace, key: 'presence:after-floor', value: '{}', expireAtTimestamp: FLOOR_MS + 1 });
        await seed.upsert({ namespace, key: 'presence:past-ceiling', value: '{}', expireAtTimestamp: FLOOR_MS + 2 });

        const selections = await repository.readRuntimeStateBatch(selectors);

        assert.deepEqual(toSelectionKeys(selections), [
            { selectorId: 'live-sessions', keys: ['principal=alice:session=open'] },
            { selectorId: 'unpurged-presence', keys: ['presence:after-floor', 'presence:past-ceiling'] },
            { selectorId: 'ended-presence', keys: ['presence:after-floor'] }
        ]);
        assert.deepEqual(driverRowCounts, [4]);
        const stored = (await seed.findAllEntries(namespace)).map((entry) => ({ namespace, entry }));
        assert.deepEqual(selectRuntimeStateReadBatch(stored, selectors), selections);
    }
    finally {
        await lifecycle.close();
    }
});

function createSelectors(
    namespace: string
): readonly RuntimeStateReadBatchSelector[] {
    return [{
        selectorId: 'missing',
        kind: 'key',
        namespace,
        key: 'missing'
    }, {
        selectorId: 'prefix',
        kind: 'prefix',
        namespace,
        keyPrefix: 'prefix:'
    }, {
        selectorId: 'exact',
        kind: 'key',
        namespace,
        key: 'exact'
    }];
}

function toSelectionKeys(
    selections: Awaited<ReturnType<PSqlRuntimeStateRepository['readRuntimeStateBatch']>>
): readonly Readonly<{ selectorId: string; keys: readonly string[]; }>[] {
    return selections.map((selection) => ({
        selectorId: selection.selectorId,
        keys: selection.entries.map((entry) => entry.key)
    }));
}

function observeDriverRowCounts(
    sql: PSqlSql,
    rowCounts: number[]
): PSqlSql {
    const observed = function<Rows extends PSqlRows> (
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[],
        ...values: PSqlParameter[]
    ): Promise<Rows> | object {
        if (!isTemplateStringsArray(stringsOrValues)) {
            return sql(stringsOrValues);
        }
        return Promise.resolve(sql<Rows>(stringsOrValues, ...values)).then((result) => {
            rowCounts.push(Array.isArray(result) ? result.length : -1);
            return result;
        });
    } as PSqlSql;
    observed.begin = sql.begin.bind(sql);
    return observed;
}

function isTemplateStringsArray(
    value: TemplateStringsArray | readonly PSqlParameter[]
): value is TemplateStringsArray {
    return Array.isArray(value) && Object.hasOwn(value, 'raw');
}
