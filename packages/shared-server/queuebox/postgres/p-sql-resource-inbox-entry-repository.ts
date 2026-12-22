import { hasResourceEntryRowId } from '@shared/queuebox/has-resource-entry-row-id.ts';
import type { QueueBoxWrittenIfAbsent } from '@shared/queuebox/queue-box-types.ts';
import { hasSameResourceEntryValue } from '@shared/queuebox/resource-entry-observations.ts';
import { toResourceInboxCompletionKey } from '@shared/queuebox/resource-inbox/resource-inbox-completion-notifications.ts';
import {
    EntityStatus,
    type Key,
    type ResourceEntry
} from '@shared/queuebox/ResourceEntry.ts';
import { TurnBatchedReads } from '@shared/resilience/turn-batched-reads.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import { PSqlResourceInboxEntryReader, type ResourceInboxStatusRead } from './p-sql-resource-inbox-entry-reader.ts';
import {
    lockObservedResourceInboxEntries,
    replaceObservedResourceInboxEntry,
    type ResourceInboxObservation,
    type ResourceInboxObservedReplacement
} from './replace-observed-resource-inbox-entry.ts';
import {
    computeResourceInboxEntryInsertValues,
    type ResourceInboxEntryInsertValues
} from './resource-inbox-entry-insert-values.ts';
import {
    toDomain,
    type ResourceInboxRow,
    type ResourceInboxStatusAndAttempts
} from './resource-inbox-row-codec.ts';
import {
    writeResourceInboxEntriesIfAbsentOrExpired,
    writeResourceInboxEntryIfAbsentOrExpired
} from './write-resource-inbox-entry-if-absent-or-expired.ts';
import { writeResourceInboxEntryIfAbsentOrMatch } from './write-resource-inbox-entry-if-absent-or-match.ts';

export class ResourceInboxInvariantCorruptionError extends Error {
    readonly code = 'resource-inbox-invariant-corruption';
    readonly status = 409;

    readonly key: Key;

    constructor(key: Key, message: string) {
        super(`${message}: ${key.contextId}/${key.topicId}/${key.resourceId}`);
        this.key = key;
        this.name = 'ResourceInboxInvariantCorruptionError';
    }
}

export class PSqlResourceInboxEntryRepository {
    private readonly sql: PSqlSql;
    private readonly reader: PSqlResourceInboxEntryReader;
    private readonly statusReads: TurnBatchedReads<Key, ResourceInboxStatusRead | undefined>;
    private readonly now: () => Date;

    constructor(sql: PSqlSql, now: () => Date) {
        this.sql = sql;
        this.now = now;
        const reader = new PSqlResourceInboxEntryReader(sql, now);
        this.reader = reader;
        this.statusReads = new TurnBatchedReads<Key, ResourceInboxStatusRead | undefined>({
            toKeyId: toResourceInboxCompletionKey,
            readBatch: async (keys) => await reader.readStatusesAndAttempts(keys)
        });
    }

    async write(entry: ResourceEntry): Promise<ResourceEntry> {
        const values = computeResourceInboxEntryInsertValues(entry);

        const rows = await this.sql<ResourceInboxRow[]>`
            insert into resource_inbox (ri_resource_id,
                                        ri_topic_id,
                                        ri_resource,
                                        ri_type_id,
                                        ri_status,
                                        fk_ext_bank_id,
                                        system_date,
                                        created_by,
                                        created_ts,
                                        expire_ts,
                                        start_ts,
                                        end_ts,
                                        next_ts,
                                        ri_attempts)
            values (${entry.key.resourceId},
                    ${entry.key.topicId},
                    ${entry.resource},
                    ${entry.typeId},
                    ${entry.status},
                    ${entry.key.contextId},
                    ${values.systemDate},
                    ${entry.audit.createdBy},
                    ${values.createdTimestamp},
                    ${values.expiryTimestamp},
                    ${values.startTimestamp},
                    ${values.endTimestamp},
                    ${values.nextTimestamp},
                    ${values.attempts})
            returning *
        `;

        if (rows.length !== 1) {
            throw new Error('Insert failed: expected exactly one row');
        }
        return toDomain(rows[0]);
    }

    async writeIfAbsentOrMatch(
        entry: ResourceEntry
    ): Promise<'inserted' | 'matched'> {
        const result = await writeResourceInboxEntryIfAbsentOrMatch(
            this.sql,
            computeResourceInboxEntryInsertValues(entry)
        );
        if (result.outcome === 'corruption') {
            throw new ResourceInboxInvariantCorruptionError(
                entry.key,
                result.message
            );
        }
        return result.outcome;
    }

    async replaceIfObserved(
        expected: ResourceEntry,
        replacement: ResourceEntry
    ): Promise<ResourceEntry | null> {
        return await this.writeObservedReplacement(computeResourceInboxObservedReplacement(expected, replacement));
    }

    /** Whether every row still holds its observation; the held rows stay locked until the transaction ends. */
    async lockAllObserved(observations: readonly ResourceInboxObservation[]): Promise<boolean> {
        return observations.length === 0 ||
            (await lockObservedResourceInboxEntries(this.sql, observations)).length === observations.length;
    }

    async writeObservedReplacement(computed: ResourceInboxObservedReplacement): Promise<ResourceEntry | null> {
        const replacement = computed.replacement.entry;
        const rows = await replaceObservedResourceInboxEntry(this.sql, computed);

        if (rows.length === 0) {
            return null;
        }
        if (rows.length !== 1) {
            throw new ResourceInboxInvariantCorruptionError(
                replacement.key,
                'Resource inbox compare-and-replace returned an unexpected row count'
            );
        }

        const updated = toDomain(rows[0]);
        if (!hasSameResourceEntryValue(updated, { ...replacement, db: updated.db })) {
            throw new ResourceInboxInvariantCorruptionError(
                replacement.key,
                'Resource inbox compare-and-replace returned different content'
            );
        }
        return updated;
    }

    async replace(entry: ResourceEntry): Promise<ResourceEntry> {
        return await this.replaceComputed(computeResourceInboxEntryInsertValues(entry));
    }

    async replaceComputed(values: ResourceInboxEntryInsertValues): Promise<ResourceEntry> {
        const { entry } = values;
        const rows = await this.sql<ResourceInboxRow[]>`
            insert into resource_inbox (ri_resource_id,
                                        ri_topic_id,
                                        ri_resource,
                                        ri_type_id,
                                        ri_status,
                                        fk_ext_bank_id,
                                        system_date,
                                        created_by,
                                        created_ts,
                                        expire_ts,
                                        start_ts,
                                        end_ts,
                                        next_ts,
                                        ri_attempts)
            values (${entry.key.resourceId},
                    ${entry.key.topicId},
                    ${entry.resource},
                    ${entry.typeId},
                    ${entry.status},
                    ${entry.key.contextId},
                    ${values.systemDate},
                    ${entry.audit.createdBy},
                    ${values.createdTimestamp},
                    ${values.expiryTimestamp},
                    ${values.startTimestamp},
                    ${values.endTimestamp},
                    ${values.nextTimestamp},
                    ${values.attempts})
            on conflict (fk_ext_bank_id, ri_resource_id, ri_topic_id)
                do update set ri_resource = excluded.ri_resource,
                              ri_type_id  = excluded.ri_type_id,
                              ri_status   = excluded.ri_status,
                              system_date = excluded.system_date,
                              created_by  = excluded.created_by,
                              created_ts  = excluded.created_ts,
                              expire_ts   = excluded.expire_ts,
                              start_ts    = excluded.start_ts,
                              end_ts      = excluded.end_ts,
                              next_ts     = excluded.next_ts,
                              ri_attempts = excluded.ri_attempts
            returning *
        `;

        if (rows.length !== 1) {
            throw new Error('Replace failed: expected exactly one row');
        }
        return toDomain(rows[0]);
    }

    async writeIfAbsentOrReplaceExpired(entry: ResourceEntry): Promise<ResourceEntry> {
        return (await this.writeComputedIfAbsentOrReplaceExpired(computeResourceInboxEntryInsertValues(entry))).entry;
    }

    async writeComputedIfAbsentOrReplaceExpired(
        values: ResourceInboxEntryInsertValues
    ): Promise<QueueBoxWrittenIfAbsent> {
        const written = await this.tryWriteComputedIfAbsentOrReplaceExpired(values);
        if (written) {
            return { entry: written, created: true };
        }

        const existing = await this.findAnyByKey(values.entry.key);
        if (existing) {
            return { entry: existing, created: false };
        }

        throw new Error(
            'Write-if-absent failed: conflicting row was not returned and no active row exists'
        );
    }

    async writeMaterializedIfAbsentOrReplaceExpired(
        placeholder: ResourceEntry,
        materialize: () => Promise<ResourceEntry>
    ): Promise<ResourceEntry> {
        const placeholderValues = computeResourceInboxEntryInsertValues(placeholder);
        return await this.sql.begin(async (transactionSql) => {
            const transaction = new PSqlResourceInboxEntryRepository(transactionSql, this.now);
            const reserved = await transaction.tryWriteComputedIfAbsentOrReplaceExpired(placeholderValues);
            if (!reserved) {
                const existing = await transaction.findAnyByKey(placeholder.key);
                if (existing) {
                    return existing;
                }
                throw new Error('Materialized write lost its conflicting resource inbox row');
            }

            const materialized = await materialize();
            if (!hasReservedIdentity(reserved, materialized)) {
                throw new ResourceInboxInvariantCorruptionError(
                    reserved.key,
                    'Materialized resource inbox identity differs from its reservation'
                );
            }
            const reservedValues = computeResourceInboxEntryInsertValues(reserved);
            return await transaction.replaceComputed({
                ...reservedValues,
                entry: { ...reserved, resource: materialized.resource }
            });
        });
    }

    /** Whether every row was written; a key whose live row was kept leaves the batch unwritten. */
    async tryWriteAllComputedIfAbsentOrReplaceExpired(
        values: readonly ResourceInboxEntryInsertValues[]
    ): Promise<boolean> {
        return values.length === 0 ||
            (await writeResourceInboxEntriesIfAbsentOrExpired(this.sql, values)).length === values.length;
    }

    async tryWriteComputedIfAbsentOrReplaceExpired(
        values: ResourceInboxEntryInsertValues
    ): Promise<ResourceEntry | null> {
        const rows = await writeResourceInboxEntryIfAbsentOrExpired(this.sql, values);
        return rows.length === 1 ? toDomain(rows[0]) : null;
    }

    async findByKey(key: Key): Promise<ResourceEntry | null> {
        return await this.reader.findByKey(key);
    }

    async findByKeys(keys: readonly Key[]): Promise<readonly (ResourceEntry | undefined)[]> {
        return await this.reader.findByKeys(keys);
    }

    async findAnyByKey(key: Key): Promise<ResourceEntry | null> {
        return await this.reader.findAnyByKey(key);
    }

    async findAllByTopicAndResourceId(
        topicId: string,
        resourceId: string
    ): Promise<readonly ResourceEntry[]> {
        return await this.reader.findAllByTopicAndResourceId(topicId, resourceId);
    }

    async readPendingByTopicAndContextId(topicId: string, contextId: string): Promise<readonly ResourceEntry[]> {
        return await this.reader.readPendingByTopicAndContextId(topicId, contextId);
    }

    async countPendingByTopicAndContextId(topicId: string, contextId: string): Promise<number> {
        return await this.reader.countPendingByTopicAndContextId(topicId, contextId);
    }

    async findAllKeys(): Promise<Key[]> {
        return await this.reader.findAllKeys();
    }

    async findByTopicId(topicId: string): Promise<Map<string, ResourceEntry>> {
        return await this.reader.findByTopicId(topicId);
    }

    async findByTypeId(typeId: string): Promise<Map<string, ResourceEntry>> {
        return await this.reader.findByTypeId(typeId);
    }

    async isAnyWithStatuses(statuses: ReadonlySet<EntityStatus>): Promise<boolean> {
        return await this.reader.isAnyWithStatuses(statuses);
    }

    /**
     * Status reads issued in one turn, by any caller sharing this repository, are answered by one statement; a corrupt
     * row fails only its own read, while a failed statement fails every read of its turn.
     */
    async readStatusAndAttempts(key: Key): Promise<ResourceInboxStatusAndAttempts | undefined> {
        const read = await this.statusReads.read(key);
        if (read?.left !== undefined) {
            throw read.left;
        }
        return read?.right;
    }

    async upsert(entry: ResourceEntry): Promise<ResourceEntry> {
        const values = computeResourceInboxEntryInsertValues(entry);

        const rows = await this.sql<ResourceInboxRow[]>`
            insert into resource_inbox (ri_resource_id,
                                        ri_topic_id,
                                        ri_resource,
                                        ri_type_id,
                                        ri_status,
                                        fk_ext_bank_id,
                                        system_date,
                                        created_by,
                                        created_ts,
                                        expire_ts,
                                        start_ts,
                                        end_ts,
                                        next_ts,
                                        ri_attempts)
            values (${entry.key.resourceId},
                    ${entry.key.topicId},
                    ${entry.resource},
                    ${entry.typeId},
                    ${entry.status},
                    ${entry.key.contextId},
                    ${values.systemDate},
                    ${entry.audit.createdBy},
                    ${values.createdTimestamp},
                    ${values.expiryTimestamp},
                    ${values.startTimestamp},
                    ${values.endTimestamp},
                    ${values.nextTimestamp},
                    ${values.attempts})
            on conflict (fk_ext_bank_id, ri_resource_id, ri_topic_id)
                do update set ri_resource = excluded.ri_resource,
                              ri_type_id  = excluded.ri_type_id,
                              ri_status   = excluded.ri_status,
                              start_ts    = excluded.start_ts,
                              end_ts      = excluded.end_ts,
                              next_ts     = excluded.next_ts,
                              ri_attempts = excluded.ri_attempts
            returning *
        `;

        if (rows.length !== 1) {
            throw new Error('Upsert failed: expected exactly one row');
        }
        return toDomain(rows[0]);
    }

    async deleteByKey(key: Key): Promise<boolean> {
        const rows = await this.sql<{ ri_row_id: bigint; }[]>`
            delete
            from resource_inbox
            where ri_topic_id = ${key.topicId}
              and ri_resource_id = ${key.resourceId}
              and fk_ext_bank_id = ${key.contextId}
            returning ri_row_id
        `;

        return rows.length === 1;
    }
}

function hasReservedIdentity(
    reserved: ResourceEntry,
    materialized: ResourceEntry
): boolean {
    return materialized.key.topicId === reserved.key.topicId &&
        materialized.key.resourceId === reserved.key.resourceId &&
        materialized.key.contextId === reserved.key.contextId &&
        materialized.typeId === reserved.typeId;
}

export function computeResourceInboxObservation(expected: ResourceEntry): ResourceInboxObservation {
    return { expected: computeResourceInboxEntryInsertValues(expected), expectedRowId: toExpectedRowId(expected) };
}

export function computeResourceInboxObservedReplacement(
    expected: ResourceEntry,
    replacement: ResourceEntry
): ResourceInboxObservedReplacement {
    const expectedRowId = toExpectedRowId(expected);
    if (
        expected.key.topicId !== replacement.key.topicId ||
        expected.key.resourceId !== replacement.key.resourceId ||
        expected.key.contextId !== replacement.key.contextId
    ) {
        throw new ResourceInboxInvariantCorruptionError(
            replacement.key,
            'Resource inbox replacement key differs from its observation'
        );
    }
    return {
        expected: computeResourceInboxEntryInsertValues(expected),
        replacement: computeResourceInboxEntryInsertValues(replacement),
        expectedRowId
    };
}

function toExpectedRowId(expected: ResourceEntry): bigint {
    if (!hasResourceEntryRowId(expected)) {
        throw new ResourceInboxInvariantCorruptionError(
            expected.key,
            'Resource inbox observation has no valid database row identity'
        );
    }
    return BigInt(expected.db.id);
}
