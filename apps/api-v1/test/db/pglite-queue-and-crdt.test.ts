import { Temporal } from '@js-temporal/polyfill';
import { test } from 'bun:test';

import assert from 'node:assert/strict';

import { PSqlAppDataRepository } from '@shared-server/app-data/postgres/p-sql-app-data-repository.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';
import {
    computeResourceInboxObservation,
    ResourceInboxInvariantCorruptionError
} from '@shared-server/queuebox/postgres/p-sql-resource-inbox-entry-repository.ts';
import {
    computeResourceInboxCoalescedReplacement,
    writeResourceInboxCoalescedReplacement
} from '@shared-server/queuebox/postgres/resource-inbox-coalesced-replacement.ts';
import { ResourceInboxResultsRepository } from '@shared-server/queuebox/postgres/resource-inbox-results-repository.ts';
import { computeAppOutboxInsert } from '@shared-server/rallar-system/app-outbox/app-outbox-insert.ts';
import {
    computeCoalescedAppOutboxWork,
    writeCoalescedAppOutboxWork,
    type ComputedCoalescedAppOutboxWork
} from '@shared-server/rallar-system/app-outbox/coalesced-app-outbox-work.ts';
import { PSqlCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/psql-crdt-log-repository.ts';
import { decodeJsonWireText } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { RtcTopologyExecutionRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-execution-repository.ts';
import { RtcTopologySnapshotRepository } from '@shared-server/rallar-system/topology/persistence/rtc-topology-snapshot-repository.ts';
import { createRtcTopologyWorkHandler } from '@shared-server/rallar-system/topology/replay/work/create-rtc-topology-work-handler.ts';
import { computeCoalescedRtcTopologyGroupRevisionWork } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-coalesced-group-revision-work.ts';
import { computeRtcTopologyInputFingerprintWrite } from '@shared-server/rallar-system/topology/replay/work/rtc-topology-input-fingerprint.ts';
import { createGroupTopologyRuntimeOwners } from '@shared-server/rallar-system/topology/runtime/create-group-topology-runtime-owners.ts';
import { RallarRtcTopologyService } from '@shared-server/rallar-system/topology/runtime/rallar-rtc-topology-service.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { computeResourceInboxReleaseSchedule } from '@shared/queuebox/compute-resource-inbox-release.ts';
import {
    EntityStatus,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { readPGliteDatabaseEpochMs } from './pglite-app-inbox-test-runtime.ts';
import { withPGliteSql } from './pglite-auth-test-harness.ts';
import {
    CRDT_DOCUMENT_REF,
    createResourceEntry
} from './pglite-queue-crdt-test-runtime.ts';
import {
    advanceCoalescedGeneration,
    topologyGroupSnapshotWithSessionIds
} from './pglite-topology-test-runtime.ts';

const FUTURE_MS = Date.parse('9999-12-31T23:59:59.999Z');
const PAST_MS = Date.parse('2000-01-01T00:00:00.000Z');
const PAST_INSTANT = Temporal.Instant.from('2000-01-01T00:00:00.000Z');

interface CreatedTimestampRow {
    readonly created_ts: string;
}

function createInitialCoalescedTopologyWork(groupId: string): ComputedCoalescedAppOutboxWork {
    const groupRef = {
        applicationId: 'coalesced-write-test',
        workspaceId: 'queuebox',
        groupId
    };
    const groupSnapshot = topologyGroupSnapshotWithSessionIds(
        groupRef,
        ['session-a'],
        500
    );
    return computeCoalescedRtcTopologyGroupRevisionWork({
        traceId: 'trace-pglite-queue-and-crdt',
        aggregateRef: groupRef,
        groupSnapshot,
        requestedAtEpochMs: 500,
        expireAtEpochMs: FUTURE_MS,
        timing: {
            window: { debounceMs: 0, maxWaitMs: 0 },
            replanNotBeforeEpochMs: null,
            expectedMembersArrived: false,
            sessionDrainStarted: false
        },
        senderId: 'rallar-server',
        origin: 'automatic',
        previousEntry: null
    });
}

interface ExpireTimestampRow {
    readonly expire_ts: string;
}

interface StartTimestampRow {
    readonly start_ts: string;
}

interface EndTimestampRow {
    readonly end_ts: string;
}

test(
    'PSqlResourceInboxRepository and ResourceInboxResultsRepository run against PGlite SQL adapter',
    async () => {
        await withPGliteSql(async (sql) => {
            const inbox = createPSqlResourceInboxRepository(sql, () => new Date());
            const results = new ResourceInboxResultsRepository(sql);
            const active = createResourceEntry('active-1', {
                payload: { text: 'active' },
                typeId: 'TYPE_A'
            });
            const expired = createResourceEntry('expired-1', {
                payload: { text: 'expired' },
                typeId: 'TYPE_A',
                expiryTs: PAST_INSTANT,
                createdTs: Temporal.PlainDateTime.from('1999-01-01T00:00:00')
            });
            const exhausted = {
                ...createResourceEntry('exhausted-ordinary', {
                    payload: { text: 'exhausted ordinary' },
                    typeId: 'TYPE_EXHAUSTED',
                    status: EntityStatus.RETRY
                }),
                dequeueAudit: {
                    attempts: 2,
                    startTs: Temporal.Instant.from('2026-06-01T12:00:01Z'),
                    endTs: Temporal.Instant.from('2026-06-01T12:00:02Z'),
                    nextTs: Temporal.Instant.from('2026-06-01T12:00:03Z')
                }
            };
            const exhaustedTimeout = {
                ...createResourceEntry('exhausted-timeout', {
                    payload: { text: 'exhausted timeout' },
                    typeId: 'TYPE_EXHAUSTED_TIMEOUT',
                    createdTs: Temporal.PlainDateTime.from('2019-01-01T00:00:00')
                }),
                status: EntityStatus.RESERVED,
                dequeueAudit: {
                    attempts: 2,
                    startTs: Temporal.Instant.from('2020-01-01T00:00:00Z')
                }
            };

            const stored = await inbox.entries.write(active);
            assert.ok(stored.db?.id);
            await inbox.entries.write(expired);
            await inbox.entries.write(exhausted);
            await inbox.entries.write(exhaustedTimeout);
            const readPresence = async (typeId: string, maxAttempts: number) =>
                (await inbox.reservations.readWorkPresences([{
                    typeIds: new Set([typeId]),
                    maxAttempts,
                    reservationLeaseMs: 1_000,
                    finalizationStaleAfterMs: 5 * 60_000,
                    staleDueThresholdMs: 30_000
                }]))[0]!;
            assert.equal((await readPresence(exhausted.typeId, 2)).dueRetry, false);
            assert.equal((await readPresence(exhausted.typeId, 20)).dueRetry, true);
            assert.equal((await readPresence(exhaustedTimeout.typeId, 2)).timedOutReservation, false);
            assert.equal((await readPresence(exhaustedTimeout.typeId, 20)).timedOutReservation, true);
            const databaseClockTimeout = {
                ...createResourceEntry('database-clock-timeout', {
                    payload: { text: 'database clock timeout' },
                    typeId: 'TYPE_DATABASE_CLOCK_TIMEOUT',
                    createdTs: Temporal.PlainDateTime.from('2019-01-01T00:00:00')
                }),
                status: EntityStatus.RESERVED,
                dequeueAudit: {
                    attempts: 1,
                    startTs: Temporal.Instant.from('2020-01-01T00:00:00Z')
                }
            };
            await inbox.entries.write(databaseClockTimeout);
            await sql`
      update resource_inbox
      set start_ts = (now() - interval '29 seconds') at time zone 'UTC'
      where ri_topic_id = ${databaseClockTimeout.key.topicId}
        and ri_resource_id = ${databaseClockTimeout.key.resourceId}
        and fk_ext_bank_id = ${databaseClockTimeout.key.contextId}
    `;
            const databaseClockInbox = createPSqlResourceInboxRepository(sql, () => new Date('1900-01-01T00:00:00Z'));

            assert.equal(
                (await databaseClockInbox.transaction((transactionInbox) =>
                    transactionInbox.reservations.findTimedOutReservedEntriesSkipLocked({
                        typeIds: new Set([databaseClockTimeout.typeId]),
                        timeSinceStartMs: 30_000,
                        reservationInput: { maxToReserve: 1, maxAttempts: 2 },
                        excludedContextIds: new Set()
                    })
                )).size,
                0
            );
            await sql`
        update resource_inbox
        set start_ts = (now() - interval '31 seconds') at time zone 'UTC'
        where ri_topic_id = ${databaseClockTimeout.key.topicId}
          and ri_resource_id = ${databaseClockTimeout.key.resourceId}
          and fk_ext_bank_id = ${databaseClockTimeout.key.contextId}
      `;
            assert.equal(
                (await databaseClockInbox.transaction((transactionInbox) =>
                    transactionInbox.reservations.findTimedOutReservedEntriesSkipLocked({
                        typeIds: new Set([databaseClockTimeout.typeId]),
                        timeSinceStartMs: 30_000,
                        reservationInput: { maxToReserve: 1, maxAttempts: 2 },
                        excludedContextIds: new Set()
                    })
                )).size,
                1
            );

            const immutable = {
                ...createResourceEntry('immutable-replay', {
                    payload: { text: 'immutable' },
                    typeId: 'APP_OUTBOX',
                    expiryTs: Temporal.Instant.from('9999-12-31T23:59:59.000001Z')
                }),
                audit: {
                    ...createResourceEntry('immutable-replay').audit,
                    createdTs: Temporal.PlainDateTime.from('2026-06-01T12:00:00.000001'),
                    expiryTs: Temporal.Instant.from('9999-12-31T23:59:59.000001Z')
                }
            };
            assert.equal(await inbox.entries.writeIfAbsentOrMatch(immutable), 'inserted');
            assert.equal(await inbox.entries.writeIfAbsentOrMatch(immutable), 'matched');
            await assert.rejects(
                () =>
                    inbox.entries.writeIfAbsentOrMatch({
                        ...immutable,
                        audit: {
                            ...immutable.audit,
                            expiryTs: Temporal.Instant.from('9999-12-31T23:59:59.000002Z')
                        }
                    }),
                ResourceInboxInvariantCorruptionError
            );

            const timestampRoundingCases = [
                ['below-half', '0000004', '12:00:00'],
                ['half-even-down', '0000005', '12:00:00'],
                ['half-even-up', '0000015', '12:00:00.000002'],
                ['above-half', '0000006', '12:00:00.000001'],
                ['second-rollover', '9999995', '12:00:01']
            ] as const;
            for (const [scenario, fraction, expectedTime] of timestampRoundingCases) {
                const creationBase = createResourceEntry(`round-created-${scenario}`, {
                    payload: { scenario },
                    typeId: 'APP_OUTBOX',
                    expiryTs: Temporal.Instant.from('9999-12-31T23:59:59Z')
                });
                const creationEntry = {
                    ...creationBase,
                    audit: {
                        ...creationBase.audit,
                        createdTs: Temporal.PlainDateTime.from(
                            `2026-06-01T12:00:00.${fraction}`
                        )
                    }
                };
                assert.equal(await inbox.entries.writeIfAbsentOrMatch(creationEntry), 'inserted');
                const creationRows = await sql<CreatedTimestampRow[]>`
        select created_ts::text as created_ts
        from resource_inbox
        where ri_topic_id = ${creationEntry.key.topicId}
          and ri_resource_id = ${creationEntry.key.resourceId}
          and fk_ext_bank_id = ${creationEntry.key.contextId}
      `;
                assert.equal(
                    creationRows[0]?.created_ts,
                    `2026-06-01 ${expectedTime}`
                );
                assert.equal(await inbox.entries.writeIfAbsentOrMatch(creationEntry), 'matched');

                const expiryEntry = createResourceEntry(`round-expiry-${scenario}`, {
                    payload: { scenario },
                    typeId: 'APP_OUTBOX',
                    expiryTs: Temporal.Instant.from(`9998-06-01T12:00:00.${fraction}Z`)
                });
                assert.equal(await inbox.entries.writeIfAbsentOrMatch(expiryEntry), 'inserted');
                const expiryRows = await sql<ExpireTimestampRow[]>`
        select expire_ts::text as expire_ts
        from resource_inbox
        where ri_topic_id = ${expiryEntry.key.topicId}
          and ri_resource_id = ${expiryEntry.key.resourceId}
          and fk_ext_bank_id = ${expiryEntry.key.contextId}
      `;
                assert.equal(
                    expiryRows[0]?.expire_ts,
                    `9998-06-01 ${expectedTime}`
                );
                assert.equal(await inbox.entries.writeIfAbsentOrMatch(expiryEntry), 'matched');
            }

            assert.equal((await inbox.entries.findByKey(active.key))?.key.resourceId, 'active-1');
            assert.equal(await inbox.entries.findByKey(expired.key), null);
            assert.equal(
                (await inbox.reservations.readWorkPresences([{
                    typeIds: new Set(['TYPE_A']),
                    maxAttempts: 20,
                    reservationLeaseMs: 1_000,
                    finalizationStaleAfterMs: 5 * 60_000,
                    staleDueThresholdMs: 30_000
                }]))[0]!.newRow,
                true
            );

            const locked = await inbox.transaction((txInbox) =>
                txInbox.reservations.findEntriesSkipLocked({
                    typeIds: new Set(['TYPE_A']),
                    statusIds: new Set([EntityStatus.NEW]),
                    reservationInput: 10,
                    observedRowIds: [stored.db!.id, String(Number(stored.db!.id) + 1)]
                })
            );
            assert.equal(locked.size, 1);
            assert.equal([...locked.values()][0].key.resourceId, 'active-1');

            const reserved = await inbox.reservations.reserveEntry(active);
            assert.equal(reserved.right?.status, EntityStatus.RESERVED);
            assert.equal(reserved.right?.dequeueAudit.attempts, 1);
            assert.equal(await inbox.entries.writeIfAbsentOrMatch(active), 'matched');

            const reservedStartRows = await sql<StartTimestampRow[]>`
      select start_ts::text as start_ts
      from resource_inbox
      where ri_topic_id = ${active.key.topicId}
        and ri_resource_id = ${active.key.resourceId}
        and fk_ext_bank_id = ${active.key.contextId}
    `;
            const reservedStartText = reservedStartRows[0]?.start_ts;
            assert.ok(reservedStartText);
            const reservedStartTs = Temporal.Instant.from(
                `${reservedStartText.replace(' ', 'T')}Z`
            );
            assert.equal(
                reserved.right?.dequeueAudit.startTs?.toString(),
                reservedStartTs.toString()
            );
            assert.ok(reserved.right);
            const completion = { status: EntityStatus.COMPLETED, delayMs: null } as const;
            const staleReservation = { ...reserved.right, dequeueAudit: { ...reserved.right.dequeueAudit, attempts: 2 } };
            assert.deepEqual(
                await inbox.reservations.releaseReserved([{
                    ...computeResourceInboxObservation(staleReservation),
                    schedule: computeResourceInboxReleaseSchedule(staleReservation, completion)
                }]),
                [null]
            );
            const [released] = await inbox.reservations.releaseReserved([{
                ...computeResourceInboxObservation(reserved.right),
                schedule: computeResourceInboxReleaseSchedule(reserved.right, completion)
            }]);
            const releasedAt = released?.dequeueAudit.endTs;
            assert.ok(releasedAt);
            assert.ok(Temporal.Instant.compare(releasedAt, reservedStartTs) >= 0);
            assert.ok(releasedAt.epochMilliseconds <= await readPGliteDatabaseEpochMs(sql) + 1);
            const releaseRows = await sql<EndTimestampRow[]>`
      select end_ts::text as end_ts
      from resource_inbox
      where ri_topic_id = ${active.key.topicId}
        and ri_resource_id = ${active.key.resourceId}
        and fk_ext_bank_id = ${active.key.contextId}
    `;
            assert.equal(
                releaseRows[0]?.end_ts,
                releasedAt.toString().replace('T', ' ').replace(/Z$/u, '')
            );
            assert.equal(released?.dequeueAudit.nextTs, undefined);
            assert.equal((await inbox.entries.findByKey(active.key))?.status, EntityStatus.COMPLETED);
            assert.equal(await inbox.entries.writeIfAbsentOrMatch(active), 'matched');

            const batchFirst = createResourceEntry('release-batch-first', {
                payload: { text: 'first' },
                typeId: 'TYPE_A'
            });
            const batchSecond = createResourceEntry('release-batch-second', {
                payload: { text: 'second' },
                typeId: 'TYPE_A'
            });
            await inbox.entries.write(batchFirst);
            await inbox.entries.write(batchSecond);
            const firstReservation = await inbox.reservations.reserveEntry(batchFirst);
            const secondReservation = await inbox.reservations.reserveEntry(batchSecond);
            const firstReserved = firstReservation.right;
            const secondReserved = secondReservation.right;
            assert.ok(firstReserved);
            assert.ok(secondReserved);
            const queueBox = new PSqlQueueBox(inbox, Temporal.Now.instant);
            await assert.rejects(
                () =>
                    queueBox.releaseEntries([{ entry: firstReserved, disposition: { status: EntityStatus.COMPLETED, delayMs: null } }, {
                        entry: {
                            ...secondReserved,
                            dequeueAudit: {
                                ...secondReserved.dequeueAudit,
                                attempts: 0
                            }
                        },
                        disposition: { status: EntityStatus.COMPLETED, delayMs: null }
                    }]),
                (error) =>
                    error instanceof Error &&
                    'code' in error &&
                    error.code === 'resource-inbox-lost-reservation'
            );
            assert.equal((await inbox.entries.findByKey(batchFirst.key))?.status, EntityStatus.RESERVED);
            assert.equal((await inbox.entries.findByKey(batchSecond.key))?.status, EntityStatus.RESERVED);
            assert.equal(await inbox.maintenance.deleteExpired(), 1);

            const resultEntry = createResourceEntry('result-1', {
                topicId: 'result-topic',
                typeId: 'RESULT',
                status: EntityStatus.COMPLETED,
                payload: { text: 'result' }
            });
            const activeResult = await results.replace(resultEntry);
            assert.equal(activeResult.key.resourceId, 'result-1');

            const replacedResult = await results.replace(
                createResourceEntry('result-1', {
                    topicId: 'result-topic',
                    typeId: 'RESULT',
                    status: EntityStatus.FAILED,
                    payload: { text: 'result-updated' }
                })
            );
            assert.equal(replacedResult.status, EntityStatus.FAILED);
            assert.deepEqual(decodeJsonWireText(replacedResult.resource, 'Resource inbox result test'), { text: 'result-updated' });

            await results.replace(
                createResourceEntry('result-expired', {
                    topicId: 'result-topic',
                    typeId: 'RESULT',
                    status: EntityStatus.COMPLETED,
                    expiryTs: PAST_INSTANT,
                    createdTs: Temporal.PlainDateTime.from('1999-01-01T00:00:00')
                })
            );
            assert.equal(await results.deleteExpired(), 1);
            assert.equal(await inbox.entries.deleteByKey(active.key), true);
        });
    }
);

test(
    'transaction-bound APP_OUTBOX coalescing fences generation and reserved work',
    async () => {
        await withPGliteSql(async (sql) => {
            const repository = createPSqlResourceInboxRepository(sql, () => new Date());
            const queue = new PSqlQueueBox(repository, Temporal.Now.instant);
            const firstWrite = createInitialCoalescedTopologyWork('transactional-overlay');
            await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, firstWrite));
            const first = firstWrite.entryWrite.entry;
            const second = advanceCoalescedGeneration(first, 2);
            const successor = createResourceEntry('transactional-successor', {
                topicId: first.key.topicId,
                contextId: first.key.contextId,
                typeId: first.typeId,
                payload: { generation: 2, kind: 'successor' }
            });

            const statusFirstWrite = createInitialCoalescedTopologyWork('transactional-status-fence');
            await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, statusFirstWrite));
            const statusFirst = statusFirstWrite.entryWrite.entry;
            await sql`
      update resource_inbox
      set ri_status = ${EntityStatus.RETRY}, next_ts = '1970-01-01T00:00:01Z'
      where ri_topic_id = ${statusFirst.key.topicId}
        and ri_resource_id = ${statusFirst.key.resourceId}
        and fk_ext_bank_id = ${statusFirst.key.contextId}
    `;
            const statusReplacement = computeResourceInboxCoalescedReplacement(
                statusFirst,
                computeAppOutboxInsert(advanceCoalescedGeneration(statusFirst, 2)),
                1
            );
            const statusMismatch = await sql.begin(async (transaction) => await writeResourceInboxCoalescedReplacement(transaction, statusReplacement));
            assert.equal(statusMismatch, null);
            assert.equal(
                (await repository.entries.findAnyByKey(statusFirst.key))?.status,
                EntityStatus.RETRY
            );

            const updatedWrite = computeCoalescedAppOutboxWork(first, second, successor);
            await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, updatedWrite));
            assert.equal((await repository.entries.findByKey(first.key))?.resource, second.resource);

            const reserved = await queue.reserveEntries({
                typeIds: new Set([first.typeId]),
                statusIds: new Set([EntityStatus.NEW]),
                reservationInput: { maxToReserve: 1, maxAttempts: 20 }
            });
            assert.equal(reserved.size, 1);
            const observedReserved = [...reserved.values()][0];
            assert.ok(observedReserved);
            const third = advanceCoalescedGeneration(second, 3);
            const blockedWrite = computeCoalescedAppOutboxWork(observedReserved, third, successor);
            await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, blockedWrite));

            assert.equal((await repository.entries.findAnyByKey(first.key))?.resource, second.resource);
            assert.equal((await repository.entries.findAnyByKey(first.key))?.status, EntityStatus.RESERVED);
            assert.equal((await repository.entries.findByKey(successor.key))?.resource, successor.resource);

            const repeated = await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, blockedWrite));
            assert.equal(repeated, 'successor-present');
            assert.equal((await repository.entries.findByKey(successor.key))?.resource, successor.resource);
            assert.equal((await repository.entries.findAnyByKey(first.key))?.resource, second.resource);
            assert.equal((await repository.entries.findAnyByKey(first.key))?.status, EntityStatus.RESERVED);
            assert.equal((await repository.entries.findByKey(successor.key))?.resource, successor.resource);

            const conflictingSuccessorWrite = computeCoalescedAppOutboxWork(
                observedReserved,
                third,
                { ...successor, resource: JSON.stringify({ different: true }) }
            );
            const conflicting = await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, conflictingSuccessorWrite));
            assert.equal(conflicting, 'successor-present');
            assert.equal((await repository.entries.findByKey(successor.key))?.resource, successor.resource);
        });
    }
);

test('transaction-bound APP_OUTBOX coalescing revives finished work in place', async () => {
    await withPGliteSql(async (sql) => {
        const repository = createPSqlResourceInboxRepository(sql, () => new Date());
        const queue = new PSqlQueueBox(repository, Temporal.Now.instant);
        const firstWrite = createInitialCoalescedTopologyWork('revive-overlay');
        await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, firstWrite));
        const first = firstWrite.entryWrite.entry;
        const reserved = await queue.reserveEntries({
            typeIds: new Set([first.typeId]),
            statusIds: new Set([EntityStatus.NEW]),
            reservationInput: { maxToReserve: 1, maxAttempts: 20 }
        });
        const observedReserved = [...reserved.values()][0];
        assert.ok(observedReserved);
        assert.ok(
            await repository.finalization.finishReserved(
                observedReserved.key,
                observedReserved.dequeueAudit.attempts,
                EntityStatus.COMPLETED,
                new Date()
            )
        );
        const finished = await repository.entries.findAnyByKey(first.key);
        assert.ok(finished);
        assert.equal(finished.status, EntityStatus.COMPLETED);

        const revivedEntry = advanceCoalescedGeneration({ ...first, resource: finished.resource }, 2);
        const successor = createResourceEntry('revive-successor', {
            topicId: first.key.topicId,
            contextId: first.key.contextId,
            typeId: first.typeId,
            payload: { generation: 2, kind: 'successor' }
        });
        const revivedWrite = computeCoalescedAppOutboxWork(finished, revivedEntry, successor);
        await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, revivedWrite));
        const stored = await repository.entries.findByKey(first.key);
        assert.equal(stored?.status, EntityStatus.NEW);
        assert.equal(stored?.resource, revivedEntry.resource);
        assert.equal(stored?.dequeueAudit.attempts, 0);

        await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, revivedWrite));
        assert.equal((await repository.entries.findByKey(first.key))?.resource, revivedEntry.resource);
        assert.equal((await repository.entries.findByKey(successor.key))?.resource, successor.resource);
    });
});

test(
    'PGlite topology gates skip unchanged coalesced group-revision rebuilds and fail open',
    async () => {
        await withPGliteSql(async (sql) => {
            const nowEpochMs = await readPGliteDatabaseEpochMs(sql);
            const groupRef = {
                applicationId: 'fingerprint-gate',
                workspaceId: 'atomic-work',
                groupId: 'room'
            };
            let currentSnapshot = topologyGroupSnapshotWithSessionIds(
                groupRef,
                ['session-a', 'session-b'],
                nowEpochMs
            );
            const runtimeRepository = new PSqlRuntimeStateRepository(sql);
            const topologyService = new RallarRtcTopologyService({ rttReplanMinimumLayoutAgeMs: 15_000, now: () => nowEpochMs });
            const topologyManagement = createGroupTopologyRuntimeOwners({
                findGroupSnapshotByRef: () => currentSnapshot,
                readCurrentGroupSnapshot: async () => currentSnapshot,
                readDeadLinkReports: async () => [],
                readRttMeasurements: () => [],
                topologyService,
                topologySnapshotRepository: new RtcTopologySnapshotRepository(runtimeRepository)
            });
            const executionRepository = new RtcTopologyExecutionRepository(
                runtimeRepository,
                60_000,
                () => nowEpochMs
            );
            const resourceInbox = createPSqlResourceInboxRepository(sql, () => new Date());
            const queue = new PSqlQueueBox(resourceInbox, Temporal.Now.instant);
            const outboxQueueReader = new OutboxQueueReader(queue);
            const handler = createRtcTopologyWorkHandler({
                nowEpochMs: () => nowEpochMs,
                finishedRetentionMs: 3_600_000,
                outboxQueueReader,
                database: sql,
                topologyPlanning: topologyManagement.planning,
                executionRepository
            });
            const toCoalescedComputed = (snapshot: GroupSnapshot, previousEntry: ResourceEntry | null) =>
                computeCoalescedRtcTopologyGroupRevisionWork({
                    traceId: 'trace-pglite-queue-and-crdt',
                    aggregateRef: groupRef,
                    groupSnapshot: snapshot,
                    requestedAtEpochMs: nowEpochMs,
                    expireAtEpochMs: FUTURE_MS,
                    timing: {
                        window: { debounceMs: 0, maxWaitMs: 0 },
                        replanNotBeforeEpochMs: null,
                        expectedMembersArrived: false,
                        sessionDrainStarted: false
                    },
                    senderId: 'fingerprint-gate-worker',
                    origin: 'automatic',
                    previousEntry
                });
            const coalescedKey = toCoalescedComputed(currentSnapshot, null).entryWrite.entry.key;
            const runCoalescedIntent = async (snapshot: GroupSnapshot) => {
                currentSnapshot = snapshot;
                const previousEntry = (await queue.getItem(coalescedKey)) ?? null;
                const computed = toCoalescedComputed(snapshot, previousEntry);
                await sql.begin(async (transaction) => await writeCoalescedAppOutboxWork(transaction, computed));
                await sql`
        update resource_inbox
        set ri_status = 'RESERVED', ri_attempts = ri_attempts + 1,
            start_ts = now() at time zone 'UTC', end_ts = null, next_ts = null
        where ri_topic_id = ${coalescedKey.topicId}
          and ri_resource_id = ${coalescedKey.resourceId}
          and fk_ext_bank_id = ${coalescedKey.contextId}
      `;
                const reserved = await resourceInbox.entries.findAnyByKey(coalescedKey);
                assert.ok(reserved);
                await handler.onMessage(decodePersistedALMessage(reserved.resource), reserved);
                return reserved.key;
            };

            const firstKey = await runCoalescedIntent(currentSnapshot);
            assert.equal((await resourceInbox.entries.findAnyByKey(firstKey))?.status, EntityStatus.COMPLETED);
            let metrics = topologyService.readMetrics();
            assert.equal(metrics.topologyPublishedCount, 1);
            assert.equal(metrics.topologyRebuildSkippedFingerprintCount, 0);
            const storedPlanInputs = await executionRepository.readTopologyPlanInputs(groupRef);
            assert.ok(storedPlanInputs);

            await runCoalescedIntent(currentSnapshot);
            metrics = topologyService.readMetrics();
            assert.equal(metrics.topologyRebuildSkippedFingerprintCount, 1);
            assert.equal(metrics.topologyPublishedCount, 1);
            assert.equal(metrics.topologyUpdateCount, 1);

            const mismatchedFingerprint = `sha256:${'0'.repeat(64)}`;
            const mismatchedFingerprintWrite = computeRtcTopologyInputFingerprintWrite(
                groupRef,
                { fingerprint: mismatchedFingerprint, deadLinkReports: [] },
                storedPlanInputs.revision
            );
            await sql.begin(async (transaction) =>
                await executionRepository.writeTopologyInputFingerprint(
                    transaction,
                    mismatchedFingerprintWrite
                )
            );
            await runCoalescedIntent(currentSnapshot);
            metrics = topologyService.readMetrics();
            assert.equal(metrics.topologyRebuildSkippedFingerprintCount, 1);
            assert.equal(metrics.topologyPublishSkippedUnchangedCount, 1);
            assert.equal(metrics.topologyPublishedCount, 1);
            assert.equal(metrics.topologyUpdateCount, 2);
            assert.notEqual(
                (await executionRepository.readTopologyPlanInputs(groupRef))?.fingerprint,
                mismatchedFingerprint
            );

            await runCoalescedIntent(currentSnapshot);
            metrics = topologyService.readMetrics();
            assert.equal(metrics.topologyRebuildSkippedFingerprintCount, 2);
            assert.equal(metrics.topologyUpdateCount, 2);

            const grownSnapshot = topologyGroupSnapshotWithSessionIds(
                groupRef,
                ['session-a', 'session-b', 'session-c'],
                nowEpochMs
            );
            await runCoalescedIntent({
                ...grownSnapshot,
                causalRevision: { groupRevision: 2, presenceRevision: 3 },
                group: { ...grownSnapshot.group, presenceVersion: 3 }
            });
            metrics = topologyService.readMetrics();
            assert.equal(metrics.topologyPublishedCount, 2);
            assert.equal(metrics.topologyUpdateCount, 3);
        });
    }
);

test('PSqlAppDataRepository runs against PGlite SQL adapter', async () => {
    await withPGliteSql(async (sql) => {
        const repository = new PSqlAppDataRepository(sql);

        await repository.upsert({
            namespace: 'app-smoke',
            storeName: 'store',
            key: 'alpha',
            value: { count: 1 },
            schemaVersion: 1,
            expireAtTimestamp: FUTURE_MS
        });
        await repository.upsert({
            namespace: 'app-smoke',
            storeName: 'store',
            key: 'alpha',
            value: { count: 2 },
            schemaVersion: 2,
            expireAtTimestamp: FUTURE_MS
        });
        await repository.upsert({
            namespace: 'app-smoke',
            storeName: 'store',
            key: 'beta',
            value: { count: 3 },
            schemaVersion: 1,
            expireAtTimestamp: FUTURE_MS
        });
        await repository.upsert({
            namespace: 'app-smoke',
            storeName: 'store',
            key: 'expired',
            value: { count: 4 },
            schemaVersion: 1,
            expireAtTimestamp: PAST_MS
        });

        const alpha = await repository.findEntry({
            namespace: 'app-smoke',
            storeName: 'store',
            key: 'alpha'
        });
        assert.deepEqual(alpha?.value, { count: 2 });
        assert.equal(alpha?.schemaVersion, 2);
        assert.equal(alpha?.revision, 1);

        const firstPage = await repository.findEntriesPage({
            namespace: 'app-smoke',
            storeName: 'store',
            limit: 1
        });
        const secondPage = await repository.findEntriesPage({
            namespace: 'app-smoke',
            storeName: 'store',
            afterKey: firstPage.at(-1)?.key,
            limit: 10
        });
        const prefixedPage = await repository.findEntriesPage({
            namespace: 'app-smoke',
            storeName: 'store',
            keyPrefix: 'a',
            limit: 10
        });

        assert.deepEqual(firstPage.map((entry) => entry.key), ['alpha']);
        assert.deepEqual(secondPage.map((entry) => entry.key), ['beta', 'expired']);
        assert.deepEqual(prefixedPage.map((entry) => entry.key), ['alpha']);

        assert.equal(
            await repository.deleteExpired({
                namespace: 'app-smoke',
                storeName: 'store',
                expireAtOrBeforeTimestamp: Date.now()
            }),
            1
        );
        assert.equal(
            await repository.deleteByKey({
                namespace: 'app-smoke',
                storeName: 'store',
                key: 'beta'
            }),
            true
        );
        assert.equal(
            await repository.findEntry({
                namespace: 'app-smoke',
                storeName: 'store',
                key: 'beta'
            }),
            undefined
        );
    });
});

test('PSqlCrdtLogRepository exposes supported CRDT reads', async () => {
    await withPGliteSql(async (sql) => {
        const repository = new PSqlCrdtLogRepository(sql);

        assert.equal(await repository.readDocumentMetadata(CRDT_DOCUMENT_REF), undefined);
        assert.equal(await repository.readSnapshot(CRDT_DOCUMENT_REF), undefined);
        assert.deepEqual(
            (await repository.listAfter({
                document: CRDT_DOCUMENT_REF
            })).records,
            []
        );
        assert.deepEqual((await repository.listDocuments()).documents, []);
    });
});
