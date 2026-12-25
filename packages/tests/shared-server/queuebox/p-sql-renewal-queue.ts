import { Temporal } from '@js-temporal/polyfill';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { createPSqlResourceInboxRepository } from '@shared-server/queuebox/postgres/create-p-sql-resource-inbox-repository.ts';
import { PSqlQueueBox } from '@shared-server/queuebox/postgres/p-sql-queue-box.ts';

import type { RenewalQueue } from '../../shared/queuebox/queue-reservation-renewal-contract.ts';

/**
 * A PostgreSQL queue whose own clock is the database's, the one its reservations stamp and its sweep compares
 * against. The instance clock it is given runs hours behind, so a renewal stamped from it shows.
 */
export function createPSqlRenewalQueue(sql: PSqlSql): RenewalQueue {
    const queue = new PSqlQueueBox(
        createPSqlResourceInboxRepository(sql, () => new Date()),
        () => Temporal.Now.instant().subtract({ hours: 3 })
    );
    return {
        queue,
        readClock: async () => {
            const [row] = await sql<{ readonly now: string; }[]>`
                select to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as now
            `;
            return Temporal.Instant.from(row.now);
        },
        passTime: async (milliseconds) => await new Promise((resolve) => setTimeout(resolve, milliseconds + 1)),
        ageReservations: async (milliseconds) => {
            await sql`update resource_inbox set start_ts = start_ts - (${milliseconds} * interval '1 millisecond')`;
        }
    };
}
