import type { PSqlParameter, PSqlRows, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { waitForRuntimeStateWriteRetry } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { selectRuntimeStateReadBatch } from '@shared-server/runtime-state/read-batch/select-runtime-state-read-batch.ts';
import type { RuntimeStateJsonRevisionWriteInput, RuntimeStateJsonWriteInput } from '@shared-server/runtime-state/runtime-state-json-store.ts';
import { RuntimeStateJsonStore, type RuntimeStateEntryValue } from '@shared-server/runtime-state/runtime-state-json-store.ts';
import {
    isRuntimeStateConditionalRepositoryLike,
    type RuntimeStateConditionalDeleteResult,
    type RuntimeStateConditionalWriteResult,
    type RuntimeStateRepositoryLike
} from '@shared-server/runtime-state/runtime-state-repository.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { describe, expect, it } from 'vitest';
import { FakeRuntimeStateRepository } from './test-support/fake-runtime-state-repository.ts';

describe('runtime-state conditional writes', () => {
    it.each(['get', 'list', 'byKeys'] as const)(
        'treats expired entry-aware %s reads as observational absence',
        async (readKind) => {
            const repository = new FakeRuntimeStateRepository();
            const store = new ExposedRuntimeStateJsonStore(repository);
            await repository.insertIfAbsent(
                { namespace: 'state', key: 'key', value: JSON.stringify({ version: 'expired' }), expireAtTimestamp: Date.now() - 1 }
            );
            const before = await repository.findEntry('state', 'key');
            const writes: string[] = [];
            repository.beforeConditionalWrite = (operation) => {
                writes.push(operation);
            };

            const values = readKind === 'get'
                ? [await store.readEntry('state', 'key')]
                    .filter((value): value is RuntimeStateEntryValue<JsonWireValue> => value !== undefined)
                : readKind === 'list'
                ? await store.readEntries('state')
                : await store.readEntriesByKeys(
                    'state',
                    ['key']
                );

            expect(values).toEqual([]);
            await expect(repository.findEntry('state', 'key')).resolves.toEqual(before);
            expect(writes).toEqual([]);
            expect(store.retryAttempts).toEqual([]);
            expect(store.retryDelays).toEqual([]);
        }
    );

    it('leaves an expired row untouched when later mutation validation fails', async () => {
        const repository = new FakeRuntimeStateRepository();
        const store = new ExposedRuntimeStateJsonStore(repository);
        const expiredAt = Date.now() - 1;
        await repository.insertIfAbsent(
            { namespace: 'state', key: 'key', value: JSON.stringify({ version: 0 }), expireAtTimestamp: expiredAt }
        );
        const before = await repository.findEntry('state', 'key');

        await expect(store.read('state', 'key')).resolves.toBeUndefined();
        expect(() => {
            throw new TypeError('later validation failed');
        }).toThrow('later validation failed');
        await expect(repository.findEntry('state', 'key')).resolves.toEqual(before);
        expect(store.retryAttempts).toEqual([]);
        expect(store.retryDelays).toEqual([]);
    });

    it('parses a stored value without walking it again: the write side owns the JSON-safety check', async () => {
        const repository = new FakeRuntimeStateRepository();
        const store = new ExposedRuntimeStateJsonStore(repository);
        await repository.insertIfAbsent(
            { namespace: 'state', key: 'non-finite', value: '{"value":1e400}', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
        );

        await expect(store.read('state', 'non-finite')).resolves.toEqual({ value: Infinity });
        await expect(
            store.insert({ namespace: 'state', key: 'unrepresentable', value: { toJSON: () => undefined }, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP })
        )
            .rejects.toThrow('Runtime state value cannot be represented as JSON');
    });

    it('serializes once and delegates protected JSON writes conditionally', async () => {
        const repository = new FakeRuntimeStateRepository();
        const store = new ExposedRuntimeStateJsonStore(repository);
        let serializations = 0;
        const value = {
            toJSON() {
                serializations += 1;
                return { stored: true };
            }
        };

        await expect(
            store.insert({ namespace: 'state', key: 'key', value, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP })
        ).resolves.toEqual({ status: 'applied', revision: 0 });
        expect(serializations).toBe(1);
        await expect(
            store.update({ namespace: 'state', key: 'key', value, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, expectedRevision: 0 })
        ).resolves.toEqual({ status: 'applied', revision: 1 });
        expect(serializations).toBe(2);
        await expect(store.delete('state', 'key', 1)).resolves.toEqual({
            status: 'applied'
        });
    });

    it('fails conditional JSON helpers fast without repository capability', async () => {
        let unconditionalWrites = 0;
        let unconditionalDeletes = 0;
        const repository: RuntimeStateRepositoryLike = {
            findEntry: () => Promise.resolve(undefined),
            findAllEntries: () => Promise.resolve([]),
            findExpiredKeys: () => Promise.resolve([]),
            findEntriesByPrefixPage: () => Promise.resolve([]),
            readRuntimeStateBatch: (selectors) =>
                Promise.resolve(
                    selectRuntimeStateReadBatch([], selectors)
                ),
            upsert: () => {
                unconditionalWrites += 1;
                return Promise.resolve();
            },
            deleteByKey: () => {
                unconditionalDeletes += 1;
                return Promise.resolve();
            },
            deleteExpired: () => Promise.resolve(0)
        };
        const store = new ExposedRuntimeStateJsonStore(repository);

        await expect(
            store.insert({ namespace: 'state', key: 'key', value: { stored: true }, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP })
        ).rejects.toThrow(/conditional runtime state repository/u);
        await expect(
            store.update(
                { namespace: 'state', key: 'key', value: { stored: true }, expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, expectedRevision: 0 }
            )
        ).rejects.toThrow(/conditional runtime state repository/u);
        await expect(store.delete('state', 'key', 0)).rejects.toThrow(
            /conditional runtime state repository/u
        );
        expect(unconditionalWrites).toBe(0);
        expect(unconditionalDeletes).toBe(0);
    });

    it('omits expired last-write-wins rows without an unsafe delete fallback', async () => {
        let unconditionalDeletes = 0;
        const expiredEntry = {
            key: 'key',
            value: JSON.stringify({ version: 'expired' }),
            expireAtTimestamp: Date.now() - 1,
            updatedTimestamp: new Date().toISOString(),
            revision: 0
        } as const;
        const repository: RuntimeStateRepositoryLike = {
            findEntry: () => Promise.resolve(expiredEntry),
            findAllEntries: () => Promise.resolve([expiredEntry]),
            findExpiredKeys: () => Promise.resolve([expiredEntry.key]),
            findEntriesByPrefixPage: () => Promise.resolve([expiredEntry]),
            readRuntimeStateBatch: (selectors) =>
                Promise.resolve(
                    selectRuntimeStateReadBatch(
                        [{ namespace: 'state', entry: expiredEntry }],
                        selectors
                    )
                ),
            upsert: () => Promise.resolve(),
            deleteByKey: () => {
                unconditionalDeletes += 1;
                return Promise.resolve();
            },
            deleteExpired: () => Promise.resolve(0)
        };
        const store = new ExposedRuntimeStateJsonStore(repository);

        await expect(store.read('state', 'key')).resolves.toBeUndefined();
        expect(store.retryAttempts).toEqual([]);
        expect(store.retryDelays).toEqual([]);
        expect(unconditionalDeletes).toBe(0);
    });

    // The port's contract, which the Postgres repository keeps: an expired row is absent to the insert.
    it('inserts over an expired row one revision past it, and conflicts on a live one', async () => {
        const repository = new FakeRuntimeStateRepository();
        await repository.insertIfAbsent({ namespace: 'state', key: 'key', value: 'expired', expireAtTimestamp: Date.now() - 1 });
        await repository.upsertIfRevision({ namespace: 'state', key: 'key', value: 'expired', expireAtTimestamp: Date.now() - 1, expectedRevision: 0 });

        expect(await repository.insertIfAbsent({ namespace: 'state', key: 'key', value: 'replaced', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }))
            .toEqual({ status: 'applied', revision: 2 });
        expect(await repository.insertIfAbsent({ namespace: 'state', key: 'key', value: 'live duplicate', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }))
            .toEqual({ status: 'conflict' });
        expect((await repository.findEntry('state', 'key'))?.value).toBe('replaced');
    });

    it('applies writes only when the expected revision matches', async () => {
        const repository = new FakeRuntimeStateRepository();

        expect(
            await repository.insertIfAbsent(
                { namespace: 'state', key: 'key', value: 'v1', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
            )
        ).toEqual({ status: 'applied', revision: 0 });
        expect(
            await repository.insertIfAbsent(
                { namespace: 'state', key: 'key', value: 'v2', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
            )
        ).toEqual({ status: 'conflict' });
        expect(
            await repository.upsertIfRevision(
                { namespace: 'state', key: 'key', value: 'v2', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, expectedRevision: 0 }
            )
        ).toEqual({ status: 'applied', revision: 1 });
        expect(
            await repository.upsertIfRevision(
                { namespace: 'state', key: 'key', value: 'stale', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, expectedRevision: 0 }
            )
        ).toEqual({ status: 'conflict' });
        expect(await repository.deleteIfRevision('state', 'key', 0)).toEqual({
            status: 'conflict'
        });
        expect(await repository.deleteIfRevision('state', 'key', 1)).toEqual({
            status: 'applied'
        });
    });

    it('rejects malformed conditional repository capabilities without throwing', () => {
        const baseRepository: RuntimeStateRepositoryLike = {
            findEntry: () => Promise.resolve(undefined),
            findAllEntries: () => Promise.resolve([]),
            findExpiredKeys: () => Promise.resolve([]),
            findEntriesByPrefixPage: () => Promise.resolve([]),
            readRuntimeStateBatch: (selectors) =>
                Promise.resolve(
                    selectRuntimeStateReadBatch([], selectors)
                ),
            upsert: () => Promise.resolve(),
            deleteByKey: () => Promise.resolve(),
            deleteExpired: () => Promise.resolve(0)
        };
        const malformedRepository = {
            ...baseRepository,
            insertIfAbsent: undefined,
            upsertIfRevision: 1,
            deleteIfRevision: null
        };

        expect(() => isRuntimeStateConditionalRepositoryLike(malformedRepository)).not.toThrow();
        expect(isRuntimeStateConditionalRepositoryLike(malformedRepository)).toBe(false);
        expect(
            isRuntimeStateConditionalRepositoryLike(
                new FakeRuntimeStateRepository()
            )
        ).toBe(true);
        expect(
            isRuntimeStateConditionalRepositoryLike(
                new PSqlRuntimeStateRepository(createResultSql(0))
            )
        ).toBe(true);
    });

    it.each(['9007199254740992', '-1', 'not-a-revision'])(
        'rejects an invalid conditional-write revision %s',
        async (revision) => {
            const repository = new PSqlRuntimeStateRepository(
                createResultSql(revision)
            );

            await expect(
                repository.insertIfAbsent(
                    { namespace: 'state', key: 'key', value: 'value', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
                )
            ).rejects.toThrow(/Invalid runtime state revision/u);
        }
    );

    it('rejects negative-zero conditional-write revisions while preserving zero', async () => {
        const negativeZeroRepository = new PSqlRuntimeStateRepository(
            createResultSql(-0)
        );
        const zeroRepository = new PSqlRuntimeStateRepository(
            createResultSql(0)
        );

        await expect(
            negativeZeroRepository.insertIfAbsent(
                { namespace: 'state', key: 'key', value: 'value', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
            )
        ).rejects.toThrow(/Invalid runtime state revision/u);
        await expect(
            zeroRepository.insertIfAbsent(
                { namespace: 'state', key: 'key', value: 'value', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
            )
        ).resolves.toEqual({ status: 'applied', revision: 0 });
    });

    it('rejects an unsafe revision when loading a stored entry', async () => {
        const repository = new PSqlRuntimeStateRepository(
            createResultSql({
                store_namespace: 'state',
                store_key: 'key',
                store_value: 'value',
                updated_ts: '2026-07-18T00:00:00.000Z',
                expire_at_ts: '9999-12-31T23:59:59.999Z',
                revision: '9007199254740992'
            })
        );

        await expect(repository.findEntry('state', 'key')).rejects.toThrow(
            /Invalid runtime state revision/u
        );
    });

    it('rejects a negative-zero revision when loading a stored entry', async () => {
        const repository = new PSqlRuntimeStateRepository(
            createResultSql({
                store_namespace: 'state',
                store_key: 'key',
                store_value: 'value',
                updated_ts: '2026-07-18T00:00:00.000Z',
                expire_at_ts: '9999-12-31T23:59:59.999Z',
                revision: -0
            })
        );

        await expect(repository.findEntry('state', 'key')).rejects.toThrow(
            /Invalid runtime state revision/u
        );
    });

    it('normalizes supported PostgreSQL timestamp values and rejects invalid or ambiguous driver strings', async () => {
        const row = (updated_ts: string | Date) => ({
            store_namespace: 'state',
            store_key: 'key',
            store_value: 'value',
            updated_ts,
            expire_at_ts: '9999-12-31T23:59:59.999Z',
            revision: 0
        });

        await expect(new PSqlRuntimeStateRepository(
            createResultSql(row(new Date('2026-07-19T00:30:00.000Z')))
        ).findEntry('state', 'key')).resolves.toMatchObject({
            updatedTimestamp: '2026-07-19T00:30:00.000Z'
        });
        await expect(new PSqlRuntimeStateRepository(
            createResultSql(row('2026-07-19 09:30:00+09'))
        ).findEntry('state', 'key')).resolves.toMatchObject({
            updatedTimestamp: '2026-07-19T00:30:00.000Z'
        });

        for (
            const updatedTimestamp of [
                '',
                '   ',
                'not-a-date',
                '07/19/2026 09:30:00',
                '2026-07-19T09:30:00',
                new Date(Number.NaN)
            ]
        ) {
            await expect(new PSqlRuntimeStateRepository(
                createResultSql(row(updatedTimestamp))
            ).findEntry('state', 'key')).rejects.toThrow(
                /Invalid runtime state updated_ts/u
            );
        }
    });

    it('rejects invalid upsert revisions before SQL and fake mutation', async () => {
        const invalidRevisions = [
            Number.NaN,
            Number.POSITIVE_INFINITY,
            0.5,
            -1,
            -0,
            Number.MAX_SAFE_INTEGER,
            Number.MAX_SAFE_INTEGER + 1
        ];

        for (const expectedRevision of invalidRevisions) {
            let sqlCalls = 0;
            const sqlRepository = new PSqlRuntimeStateRepository(
                createResultSql(1, () => {
                    sqlCalls += 1;
                })
            );
            await expect(
                sqlRepository.upsertIfRevision(
                    { namespace: 'state', key: 'key', value: 'changed', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, expectedRevision }
                )
            ).rejects.toThrow(/Invalid runtime state upsert expected revision/u);
            expect(sqlCalls).toBe(0);

            const fakeRepository = new FakeRuntimeStateRepository();
            await fakeRepository.insertIfAbsent(
                { namespace: 'state', key: 'key', value: 'original', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
            );
            const before = await fakeRepository.findEntry('state', 'key');
            await expect(
                fakeRepository.upsertIfRevision(
                    { namespace: 'state', key: 'key', value: 'changed', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, expectedRevision }
                )
            ).rejects.toThrow(/Invalid runtime state upsert expected revision/u);
            await expect(fakeRepository.findEntry('state', 'key')).resolves
                .toEqual(before);
        }
    });

    it('rejects invalid delete revisions before SQL and fake mutation', async () => {
        const invalidRevisions = [
            Number.NaN,
            Number.POSITIVE_INFINITY,
            0.5,
            -1,
            -0,
            Number.MAX_SAFE_INTEGER + 1
        ];

        for (const expectedRevision of invalidRevisions) {
            let sqlCalls = 0;
            const sqlRepository = new PSqlRuntimeStateRepository(
                createResultSql(Number.MAX_SAFE_INTEGER, () => {
                    sqlCalls += 1;
                })
            );
            await expect(
                sqlRepository.deleteIfRevision(
                    'state',
                    'key',
                    expectedRevision
                )
            ).rejects.toThrow(/Invalid runtime state expected revision/u);
            expect(sqlCalls).toBe(0);

            const fakeRepository = new FakeRuntimeStateRepository();
            await fakeRepository.insertIfAbsent(
                { namespace: 'state', key: 'key', value: 'original', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
            );
            const before = await fakeRepository.findEntry('state', 'key');
            await expect(
                fakeRepository.deleteIfRevision(
                    'state',
                    'key',
                    expectedRevision
                )
            ).rejects.toThrow(/Invalid runtime state expected revision/u);
            await expect(fakeRepository.findEntry('state', 'key')).resolves
                .toEqual(before);
        }
    });

    it('allows delete but prevents increment at MAX_SAFE_INTEGER', async () => {
        let sqlCalls = 0;
        const sqlRepository = new PSqlRuntimeStateRepository(
            createResultSql(Number.MAX_SAFE_INTEGER, () => {
                sqlCalls += 1;
            })
        );
        await expect(
            sqlRepository.upsertIfRevision(
                { namespace: 'state', key: 'key', value: 'changed', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, expectedRevision: Number.MAX_SAFE_INTEGER }
            )
        ).rejects.toThrow(/Invalid runtime state upsert expected revision/u);
        expect(sqlCalls).toBe(0);
        await expect(
            sqlRepository.deleteIfRevision(
                'state',
                'key',
                Number.MAX_SAFE_INTEGER
            )
        ).resolves.toEqual({ status: 'applied' });
        expect(sqlCalls).toBe(1);

        const fakeRepository = new FakeRuntimeStateRepository();
        fakeRepository.data.set('state::key', {
            key: 'key',
            value: 'original',
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
            updatedTimestamp: '2026-07-18T00:00:00.000Z',
            revision: Number.MAX_SAFE_INTEGER
        });
        await expect(
            fakeRepository.upsertIfRevision(
                { namespace: 'state', key: 'key', value: 'changed', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP, expectedRevision: Number.MAX_SAFE_INTEGER }
            )
        ).rejects.toThrow(/Invalid runtime state upsert expected revision/u);
        await expect(fakeRepository.findEntry('state', 'key')).resolves
            .toMatchObject({
                value: 'original',
                revision: Number.MAX_SAFE_INTEGER
            });
        await expect(
            fakeRepository.deleteIfRevision(
                'state',
                'key',
                Number.MAX_SAFE_INTEGER
            )
        ).resolves.toEqual({ status: 'applied' });
    });

    it('preserves optimistic capability and rollback across nested fake begins', async () => {
        const repository = new FakeRuntimeStateRepository();

        await repository.begin(async (transactionRepository) => {
            await transactionRepository.insertIfAbsent(
                { namespace: 'state', key: 'outer', value: 'outer', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
            );
            await expect(
                transactionRepository.begin(async (nestedRepository) => {
                    await nestedRepository.insertIfAbsent(
                        { namespace: 'state', key: 'rolled-back', value: 'nested', expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP }
                    );
                    throw new Error('rollback nested fake begin');
                })
            ).rejects.toThrow('rollback nested fake begin');
        });

        await expect(repository.findEntry('state', 'outer')).resolves.toBeDefined();
        await expect(repository.findEntry('state', 'rolled-back')).resolves
            .toBeUndefined();
    });
});

class ExposedRuntimeStateJsonStore extends RuntimeStateJsonStore {
    readonly retryAttempts: Array<0 | 1 | 2> = [];
    readonly retryDelays: number[] = [];

    read(namespace: string, key: string): Promise<JsonWireValue | undefined> {
        return this.getJsonValue(namespace, key);
    }

    readEntry(
        namespace: string,
        key: string
    ): Promise<RuntimeStateEntryValue<JsonWireValue> | undefined> {
        return this.getJsonEntryValue(namespace, key);
    }

    readEntries(
        namespace: string
    ): Promise<readonly RuntimeStateEntryValue<JsonWireValue>[]> {
        return this.listJsonEntryValues(namespace);
    }

    readEntriesByKeys(
        namespace: string,
        keys: readonly string[]
    ): Promise<readonly RuntimeStateEntryValue<JsonWireValue>[]> {
        return this.listJsonEntryValuesByKeys(namespace, keys);
    }

    insert(
        { namespace, key, value, expireAtTimestamp }: RuntimeStateJsonWriteInput
    ): Promise<RuntimeStateConditionalWriteResult> {
        return this.putValueIfAbsent({ namespace, key, value, expireAtTimestamp });
    }

    update(
        { namespace, key, value, expireAtTimestamp, expectedRevision }: RuntimeStateJsonRevisionWriteInput
    ): Promise<RuntimeStateConditionalWriteResult> {
        return this.putValueIfRevision(
            { namespace, key, value, expireAtTimestamp, expectedRevision }
        );
    }

    delete(
        namespace: string,
        key: string,
        expectedRevision: number
    ): Promise<RuntimeStateConditionalDeleteResult> {
        return this.deleteValueIfRevision(namespace, key, expectedRevision);
    }

    protected async waitForRuntimeStateWriteRetry(
        attempt: 0 | 1 | 2
    ): Promise<number> {
        this.retryAttempts.push(attempt);
        return await waitForRuntimeStateWriteRetry(attempt, {
            sleep: (delayMs) => {
                this.retryDelays.push(delayMs);
                return Promise.resolve();
            }
        });
    }
}

function createResultSql(
    result: PSqlParameter,
    onQuery: () => void = () => {}
): PSqlSql {
    function sql<Result>(
        _strings: TemplateStringsArray,
        ..._values: readonly PSqlParameter[]
    ): Promise<Result>;
    function sql(_values: readonly PSqlParameter[]): object;
    function sql<Result>(
        stringsOrValues: TemplateStringsArray | readonly PSqlParameter[]
    ): Promise<Result> | object {
        if (Array.isArray(stringsOrValues) && !Object.hasOwn(stringsOrValues, 'raw')) {
            return {};
        }
        onQuery();
        const rows: PSqlRows = [
            typeof result === 'object' && result !== null
                ? result
                : { revision: result }
        ];
        return Promise.resolve(rows) as Promise<Result>;
    }
    return Object.assign(sql, {
        begin: async <T>(
            _fn: (transactionSql: PSqlSql) => Promise<T>
        ): Promise<T> => {
            throw new Error('Test SQL does not run transactions.');
        }
    });
}
