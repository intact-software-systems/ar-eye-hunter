import type { PSqlSql } from '../../../postgres/p-sql-sql.ts';
import {
    STATE_EVENT_RETENTION_PAGE_SIZE,
    type StateEventDeletion,
    type StateEventRetentionRead
} from './compute-state-event-retention.ts';
import { getHistoryEventTypes, STATE_EVENT_HEARTBEAT_TYPE, type StateEventRetention } from './state-event-retention.ts';

interface ExpiredStateEventRow {
    readonly application_id: string;
    readonly workspace_key: string;
    readonly owner_id: string;
    readonly event_id: string;
    readonly event_type: string;
    readonly occurred_at_epoch_ms: number | string;
}

/**
 * History comes first in a page, so a backlog of heartbeats cannot hold it back. The heartbeats are read in the
 * order of the retention index: without that, a large backlog makes PostgreSQL read the table from its start.
 */
export class PSqlStateEventRetentionRepository {
    private readonly sql: PSqlSql;

    constructor(sql: PSqlSql) {
        this.sql = sql;
    }

    async readExpiredEvents(
        table: StateEventRetention.Table,
        cutoffs: StateEventRetention.Cutoffs
    ): Promise<StateEventRetentionRead['events']> {
        const rows = table === 'group'
            ? await this.readExpiredGroupEventRows(cutoffs)
            : await this.readExpiredClientEventRows(cutoffs);
        return rows.map((row) => ({
            applicationId: row.application_id,
            workspaceKey: row.workspace_key,
            ownerId: row.owner_id,
            eventId: row.event_id,
            eventType: row.event_type,
            occurredAtEpochMs: Number(row.occurred_at_epoch_ms)
        }));
    }

    /** An event never changes, so a row that is already gone is no conflict. */
    async deleteEvents(transaction: PSqlSql, deletion: StateEventDeletion): Promise<void> {
        if (deletion.table === 'group') {
            await deleteGroupEvents(transaction, deletion);
        }
        else {
            await deleteClientEvents(transaction, deletion);
        }
    }

    private async readExpiredGroupEventRows(
        cutoffs: StateEventRetention.Cutoffs
    ): Promise<readonly ExpiredStateEventRow[]> {
        return await this.sql<ExpiredStateEventRow[]>`
            (select application_id, workspace_key, group_id as owner_id, event_id, event_type, occurred_at_epoch_ms
             from group_state_events
             where event_type = any(${getHistoryEventTypes('group')}::text[])
               and occurred_at_epoch_ms < ${cutoffs.historyEpochMs})
            union all
            (select application_id, workspace_key, group_id as owner_id, event_id, event_type, occurred_at_epoch_ms
             from group_state_events
             where event_type = ${STATE_EVENT_HEARTBEAT_TYPE}
               and occurred_at_epoch_ms < ${cutoffs.heartbeatEpochMs}
             order by occurred_at_epoch_ms
             limit ${STATE_EVENT_RETENTION_PAGE_SIZE})
            limit ${STATE_EVENT_RETENTION_PAGE_SIZE}
        `;
    }

    private async readExpiredClientEventRows(
        cutoffs: StateEventRetention.Cutoffs
    ): Promise<readonly ExpiredStateEventRow[]> {
        return await this.sql<ExpiredStateEventRow[]>`
            (select application_id, workspace_key, principal_id as owner_id, event_id, event_type, occurred_at_epoch_ms
             from client_state_events
             where event_type = any(${getHistoryEventTypes('client')}::text[])
               and occurred_at_epoch_ms < ${cutoffs.historyEpochMs})
            union all
            (select application_id, workspace_key, principal_id as owner_id, event_id, event_type, occurred_at_epoch_ms
             from client_state_events
             where event_type = ${STATE_EVENT_HEARTBEAT_TYPE}
               and occurred_at_epoch_ms < ${cutoffs.heartbeatEpochMs}
             order by occurred_at_epoch_ms
             limit ${STATE_EVENT_RETENTION_PAGE_SIZE})
            limit ${STATE_EVENT_RETENTION_PAGE_SIZE}
        `;
    }
}

async function deleteGroupEvents(transaction: PSqlSql, deletion: StateEventDeletion): Promise<void> {
    await transaction`
        delete from group_state_events stored
        using unnest(${deletion.applicationIds}::text[],
                     ${deletion.workspaceKeys}::text[],
                     ${deletion.ownerIds}::text[],
                     ${deletion.eventIds}::text[],
                     ${deletion.occurredAtEpochMs}::text[])
            as expired(application_id, workspace_key, group_id, event_id, occurred_at_epoch_ms)
        where stored.application_id = expired.application_id
          and stored.workspace_key = expired.workspace_key
          and stored.group_id = expired.group_id
          and stored.event_id = expired.event_id
          and stored.occurred_at_epoch_ms = expired.occurred_at_epoch_ms::bigint
    `;
}

async function deleteClientEvents(transaction: PSqlSql, deletion: StateEventDeletion): Promise<void> {
    await transaction`
        delete from client_state_events stored
        using unnest(${deletion.applicationIds}::text[],
                     ${deletion.workspaceKeys}::text[],
                     ${deletion.ownerIds}::text[],
                     ${deletion.eventIds}::text[],
                     ${deletion.occurredAtEpochMs}::text[])
            as expired(application_id, workspace_key, principal_id, event_id, occurred_at_epoch_ms)
        where stored.application_id = expired.application_id
          and stored.workspace_key = expired.workspace_key
          and stored.principal_id = expired.principal_id
          and stored.event_id = expired.event_id
          and stored.occurred_at_epoch_ms = expired.occurred_at_epoch_ms::bigint
    `;
}
