import type { Temporal } from '@js-temporal/polyfill';

import type { Timers } from '@shared/resilience/timers.ts';
import { startDrainableRepeating } from '@shared/resilience/timing/start-drainable-repeating.ts';

import type { PSqlSql } from '../../postgres/p-sql-sql.ts';
import { toPgTimestamp } from './resource-inbox-row-codec.ts';

export const RESOURCE_INBOX_EXPIRY_EVICTION_INTERVAL_MS = 15_000;

export interface ResourceInboxExpiryInput {
    readonly timers: Timers;
    readonly intervalMs: number;
    readonly onFailure: (error: Error) => void;
    readonly entries: ExpiredRowOwner;
    readonly results: ExpiredRowOwner;
}

interface ExpiredRowOwner {
    deleteExpired(): Promise<number>;
}

export class PSqlResourceInboxMaintenance {
    private readonly sql: PSqlSql;

    constructor(sql: PSqlSql) {
        this.sql = sql;
    }

    async deleteExpired(): Promise<number> {
        const rows = await this.sql<{ ri_row_id: bigint; }[]>`
            delete
            from resource_inbox
            where expire_ts <= (now() at time zone 'UTC')
            returning ri_row_id
        `;

        return rows.length;
    }

    /**
     * `deleteExpired`'s predicate on a row whose `expire_ts` is `expiryTs`: the instant as the UTC text an insert casts
     * to `timestamp(6)`, against the same wall clock, so the session's time zone takes no part.
     */
    async readExpiryReached(expiryTs: Temporal.Instant): Promise<boolean> {
        const [row] = await this.sql<{ reached: boolean; }[]>`
            select ${toPgTimestamp(expiryTs)}::timestamp(6) <= (now() at time zone 'UTC') as reached
        `;
        return row?.reached === true;
    }
}

/** Cancels the next eviction and drains both table writes before the SQL owner can close. */
export function startResourceInboxExpiryEviction(input: ResourceInboxExpiryInput): () => Promise<void> {
    return startDrainableRepeating({
        timers: input.timers,
        intervalMs: input.intervalMs,
        firstRun: 'now',
        retryBackoff: { baseMs: 10000, maxMs: 20000 },
        onFailure: input.onFailure,
        run: () => evictResourceInbox(input)
    });
}

async function evictResourceInbox(owners: ResourceInboxExpiryInput): Promise<void> {
    const removedEntries = await owners.entries.deleteExpired();
    if (removedEntries > 0) {
        console.log(`Evicted expired resource_inbox rows: ${removedEntries}`);
    }
    const removedResults = await owners.results.deleteExpired();
    if (removedResults > 0) {
        console.log(`Evicted expired resource_inbox_results rows: ${removedResults}`);
    }
}
