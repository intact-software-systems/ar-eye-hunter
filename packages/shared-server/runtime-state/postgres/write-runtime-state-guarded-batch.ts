import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import type {
    RuntimeStateGuardedBatchResult,
    RuntimeStateGuardedBatchWrite
} from '../guarded-batch/runtime-state-guarded-batch.ts';
import {
    decodeComputedRuntimeStateGuardedBatchRows,
    type RuntimeStateGuardedBatchDatabaseRow
} from './decode-runtime-state-guarded-batch-rows.ts';

// Keep the snapshot lookup out of ordinary write plans. Each variant has a stable driver cache identity.
const GUARDED_BATCH_SQL = createGuardedBatchSql(false);
const CURRENT_VALUE_BATCH_SQL = createGuardedBatchSql(true);

function createGuardedBatchSql(hasCurrentValueUpdate: boolean): TemplateStringsArray {
    const updateOperations = hasCurrentValueUpdate
        ? `'update', 'update-exact', 'update-current-value'`
        : `'update', 'update-exact'`;
    const expectedRevision = hasCurrentValueUpdate
        ? `case when descriptor.operation = 'update-current-value' then (
                  select observed.revision from runtime_state_store observed
                  where observed.store_namespace = descriptor.store_namespace
                    and observed.store_key = descriptor.store_key
                    and observed.revision >= descriptor.expected_revision
              ) else descriptor.expected_revision end`
        : 'descriptor.expected_revision';
    const expiryCheck = hasCurrentValueUpdate
        ? `
              and (descriptor.operation <> 'update-current-value' or target.expire_at_ts = descriptor.expire_at_ts)`
        : '';
    const text = [
        `
        with guard_input as (
            select descriptor ->> 'operation' as operation,
                   descriptor ->> 'namespace' as store_namespace,
                   descriptor ->> 'key' as store_key,
                   descriptor ->> 'value' as store_value,
                   (descriptor ->> 'expireAtTimestamp')::timestamptz as expire_at_ts,
                   (descriptor ->> 'expectedRevision')::bigint as expected_revision,
                   descriptor ->> 'expectedValue' as expected_value
            from (select `,
        `::jsonb as descriptor) guard_json
        ),
        effect_input as (
            select descriptor ->> 'effectId' as effect_id,
                   descriptor ->> 'operation' as operation,
                   descriptor ->> 'namespace' as store_namespace,
                   descriptor ->> 'key' as store_key,
                   descriptor ->> 'value' as store_value,
                   (descriptor ->> 'expireAtTimestamp')::timestamptz as expire_at_ts,
                   (descriptor ->> 'expectedRevision')::bigint as expected_revision,
                   descriptor ->> 'expectedValue' as expected_value
            from jsonb_array_elements(`,
        `::jsonb) descriptor
        ),
        guard_insert as (
            insert into runtime_state_store (store_namespace,
                                             store_key,
                                             store_value,
                                             expire_at_ts,
                                             updated_ts,
                                             revision)
            select store_namespace,
                   store_key,
                   store_value,
                   expire_at_ts,
                   now(),
                   0
            from guard_input
            where operation = 'insert'
            on conflict (store_namespace, store_key) do update
                set store_value = excluded.store_value,
                    expire_at_ts = excluded.expire_at_ts,
                    updated_ts = now(),
                    revision = runtime_state_store.revision + 1
                where runtime_state_store.expire_at_ts <= now()
            returning 'insert'::text as operation,
                      store_namespace,
                      store_key,
                      revision
        ),
        guard_update as (
            update runtime_state_store target
            set store_value = descriptor.store_value,
                expire_at_ts = descriptor.expire_at_ts,
                updated_ts = now(),
                revision = target.revision + 1
            from guard_input descriptor
            where descriptor.operation in ('update', 'update-exact')
              and target.store_namespace = descriptor.store_namespace
              and target.store_key = descriptor.store_key
              and target.revision = descriptor.expected_revision
              and (descriptor.operation = 'update' or target.store_value = descriptor.expected_value)
            returning descriptor.operation,
                      target.store_namespace,
                      target.store_key,
                      target.revision
        ),
        guard_delete as (
            delete from runtime_state_store target
            using guard_input descriptor
            where descriptor.operation = 'delete'
              and target.store_namespace = descriptor.store_namespace
              and target.store_key = descriptor.store_key
              and target.revision = descriptor.expected_revision
            returning 'delete'::text as operation,
                      target.store_namespace,
                      target.store_key,
                      target.revision
        ),
        authority as (
            select operation, store_namespace, store_key, revision
            from guard_insert
            union all
            select operation, store_namespace, store_key, revision
            from guard_update
            union all
            select operation, store_namespace, store_key, revision
            from guard_delete
        ),
        effect_insert as (
            insert into runtime_state_store (store_namespace,
                                             store_key,
                                             store_value,
                                             expire_at_ts,
                                             updated_ts,
                                             revision)
            select descriptor.store_namespace,
                   descriptor.store_key,
                   descriptor.store_value,
                   descriptor.expire_at_ts,
                   now(),
                   0
            from effect_input descriptor
            cross join authority
            where descriptor.operation = 'insert'
            on conflict (store_namespace, store_key) do update
                set store_value = excluded.store_value,
                    expire_at_ts = excluded.expire_at_ts,
                    updated_ts = now(),
                    revision = runtime_state_store.revision + 1
                where runtime_state_store.expire_at_ts <= now()
            returning store_namespace, store_key, revision
        ),
        effect_update as (
            update runtime_state_store target
            set store_value = descriptor.store_value,
                expire_at_ts = descriptor.expire_at_ts,
                updated_ts = now(),
                revision = target.revision + 1
            from effect_input descriptor
            cross join authority
            where descriptor.operation in (${updateOperations})
              and target.store_namespace = descriptor.store_namespace
              and target.store_key = descriptor.store_key
              and target.revision = ${expectedRevision}
              and (descriptor.operation = 'update' or target.store_value = descriptor.expected_value)${expiryCheck}
            returning target.store_namespace,
                      target.store_key,
                      target.revision
        ),
        effect_delete as (
            delete from runtime_state_store target
            using effect_input descriptor, authority
            where descriptor.operation = 'delete'
              and target.store_namespace = descriptor.store_namespace
              and target.store_key = descriptor.store_key
              and target.revision = descriptor.expected_revision
            returning target.store_namespace,
                      target.store_key,
                      target.revision
        ),
        effect_put as (
            insert into runtime_state_store (store_namespace,
                                             store_key,
                                             store_value,
                                             expire_at_ts,
                                             updated_ts,
                                             revision)
            select descriptor.store_namespace,
                   descriptor.store_key,
                   descriptor.store_value,
                   descriptor.expire_at_ts,
                   now(),
                   0
            from effect_input descriptor
            cross join authority
            where descriptor.operation = 'put'
            on conflict (store_namespace, store_key)
                do update set store_value = excluded.store_value,
                              expire_at_ts = excluded.expire_at_ts,
                              updated_ts = now(),
                              revision = runtime_state_store.revision + 1
            returning store_namespace, store_key, revision
        ),
        effect_insert_result as (
            select descriptor.effect_id,
                   descriptor.operation,
                   mutation.store_namespace,
                   mutation.store_key,
                   mutation.revision
            from effect_insert mutation
            join effect_input descriptor
              on descriptor.store_namespace = mutation.store_namespace
             and descriptor.store_key = mutation.store_key
             and descriptor.operation = 'insert'
        ),
        effect_update_result as (
            select descriptor.effect_id,
                   descriptor.operation,
                   mutation.store_namespace,
                   mutation.store_key,
                   mutation.revision
            from effect_update mutation
            join effect_input descriptor
              on descriptor.store_namespace = mutation.store_namespace
             and descriptor.store_key = mutation.store_key
             and descriptor.operation in (${updateOperations})
        ),
        effect_delete_result as (
            select descriptor.effect_id,
                   descriptor.operation,
                   mutation.store_namespace,
                   mutation.store_key,
                   mutation.revision
            from effect_delete mutation
            join effect_input descriptor
              on descriptor.store_namespace = mutation.store_namespace
             and descriptor.store_key = mutation.store_key
             and descriptor.operation = 'delete'
        ),
        effect_put_result as (
            select descriptor.effect_id,
                   descriptor.operation,
                   mutation.store_namespace,
                   mutation.store_key,
                   mutation.revision
            from effect_put mutation
            join effect_input descriptor
              on descriptor.store_namespace = mutation.store_namespace
             and descriptor.store_key = mutation.store_key
             and descriptor.operation = 'put'
        )
        select 'guard'::text as result_kind,
               null::text as effect_id,
               operation,
               store_namespace,
               store_key,
               revision
        from authority
        union all
        select 'effect'::text as result_kind,
               effect_id,
               operation,
               store_namespace,
               store_key,
               revision
        from effect_insert_result
        union all
        select 'effect'::text as result_kind,
               effect_id,
               operation,
               store_namespace,
               store_key,
               revision
        from effect_update_result
        union all
        select 'effect'::text as result_kind,
               effect_id,
               operation,
               store_namespace,
               store_key,
               revision
        from effect_delete_result
        union all
        select 'effect'::text as result_kind,
               effect_id,
               operation,
               store_namespace,
               store_key,
               revision
        from effect_put_result
    `
    ];
    return Object.freeze(Object.assign(text, { raw: Object.freeze([...text]) }));
}

export async function writeRuntimeStateGuardedBatch(
    sql: PSqlSql,
    computed: RuntimeStateGuardedBatchWrite
): Promise<RuntimeStateGuardedBatchResult> {
    const rows = await sql<RuntimeStateGuardedBatchDatabaseRow[]>(
        computed.hasCurrentValueUpdate ? CURRENT_VALUE_BATCH_SQL : GUARDED_BATCH_SQL,
        computed.guardSqlDescriptor,
        computed.effectSqlDescriptors
    );

    return decodeComputedRuntimeStateGuardedBatchRows(computed, rows);
}
