import { Temporal } from '@js-temporal/polyfill';
import {
    afterAll,
    beforeAll,
    describe,
    expect,
    it
} from 'vitest';

import { PSqlResourceInboxMaintenance } from '@shared-server/queuebox/postgres/resource-inbox-maintenance.ts';

import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl,
    type TerminablePostgresSql
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

/** Far enough from the database's clock that a host clock a few seconds off it cannot change an answer. */
const HOUR_MS = 60 * 60_000;

// `expire_ts` is a `timestamp` holding UTC, and the sweep compares it with `now() at time zone 'UTC'`. Both are
// wall-clock values, so the answer must not depend on the session's time zone: a value converted through it would
// move by the zone's offset, up to 14 hours.
describe.skipIf(process.env.RALLAR_POSTGRES_INTEGRATION !== '1')('PostgreSQL resource_inbox expiry reached', () => {
    let sql: TerminablePostgresSql | undefined;

    beforeAll(async () => {
        sql = await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl());
    });

    afterAll(async () => {
        await sql?.end();
    });

    it.each(['UTC', 'Pacific/Kiritimati', 'Etc/GMT+12'])(
        'answers the sweep\'s predicate on an instant whatever the session\'s time zone (%s)',
        async (timeZone) => {
            const answers = await sql!.begin(async (transaction) => {
                await transaction`select set_config('TimeZone', ${timeZone}, true)`;
                const maintenance = new PSqlResourceInboxMaintenance(transaction);
                return {
                    past: await maintenance.readExpiryReached(Temporal.Instant.fromEpochMilliseconds(Date.now() - HOUR_MS)),
                    future: await maintenance.readExpiryReached(Temporal.Instant.fromEpochMilliseconds(Date.now() + HOUR_MS))
                };
            });

            expect(answers).toEqual({ past: true, future: false });
        }
    );
});
