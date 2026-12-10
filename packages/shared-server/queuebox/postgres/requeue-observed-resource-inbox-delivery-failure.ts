import { validateResourceInboxReleaseDisposition } from '@shared/queuebox/compute-resource-inbox-release.ts';
import type { ResourceInboxReleaseDisposition } from '@shared/queuebox/queue-box-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import { toDomain, type ResourceInboxRow } from './resource-inbox-row-codec.ts';

/**
 * Requeues a delivery that failed on another instance, on the database's clock: the attempt ends at its `now()` and a
 * retry falls due its delay after, the clock every claim compares due times with.
 */
export async function requeueObservedResourceInboxDeliveryFailure(
    sql: PSqlSql,
    observed: ResourceEntry,
    releaseInput: ResourceInboxReleaseDisposition
): Promise<ResourceEntry | null> {
    const disposition = validateResourceInboxReleaseDisposition(releaseInput).fold(
        (error) => {
            throw error;
        },
        (value) => value
    );
    const rows = await sql<ResourceInboxRow[]>`
        update resource_inbox
        set ri_status = ${disposition.status},
            end_ts = now() at time zone 'UTC',
            next_ts = (now() at time zone 'UTC') + ${disposition.delayMs}::bigint * interval '1 millisecond'
        where ri_topic_id = ${observed.key.topicId}
          and ri_resource_id = ${observed.key.resourceId}
          and fk_ext_bank_id = ${observed.key.contextId}
          and ri_type_id = ${observed.typeId}
          and ri_resource = ${observed.resource}
          and ri_attempts = ${observed.dequeueAudit.attempts}
          and (ri_status = ${EntityStatus.RESERVED} or ri_status = ${EntityStatus.COMPLETED})
          and expire_ts > (now() at time zone 'UTC')
        returning *
    `;
    return rows.length === 1 ? toDomain(rows[0]) : null;
}
