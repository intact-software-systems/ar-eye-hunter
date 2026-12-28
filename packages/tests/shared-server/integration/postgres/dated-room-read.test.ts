import { expect, it, onTestFinished } from 'vitest';

import type { PSqlParameter, PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { GroupStateCurrentSnapshotCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import { InMemoryGroupStateEventStore } from '@shared-server/rallar-system/state-events/in-memory-group-state-event-store.ts';
import { createRuntimeStateVersionReader } from '@shared-server/runtime-state/postgres/create-runtime-state-version-reader.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { createDefaultApplicationPool } from '../../../../../apps/api-v1/test/db/create-default-application-pool.ts';
import { createGroupSnapshot } from '../../rallar-system/websocket/ws-topic-room-authorizer-fixture.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresDatabaseUrl
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const READS = 400;
/** Each statement ahead of the read on its one connection, and how many there are at most. */
const AHEAD_MS = 4;
const MAX_AHEAD = 4;

/** A room in the store, the server's own reader of it on a pool of one connection, and a writer on another. */
async function createDatedRoomReads() {
    const [pool, writing] = await Promise.all([
        createDefaultApplicationPool(1),
        createRuntimeStatePostgresSql(requirePostgresDatabaseUrl())
    ]);
    const ref: GroupRef = { applicationId: 'dated-read', workspaceId: crypto.randomUUID(), groupId: 'room' };
    const writer = new GroupStateRepository(new PSqlRuntimeStateRepository(writing), new InMemoryGroupStateEventStore());
    const { group, members } = createGroupSnapshot({ ...ref, sessionIds: ['sender'], snapshotVersion: 1 });
    await writer.putMember(members[0]);
    const store = new PSqlRuntimeStateRepository(pool.database);
    const cache = new GroupStateCurrentSnapshotCache({
        repository: new GroupStateRepository(store, new InMemoryGroupStateEventStore()),
        versionReader: store,
        nowEpochMs: () => Date.now(),
        maxEntries: 10
    });
    onTestFinished(async () => {
        await writing`delete from runtime_state_store where store_key like ${`%${ref.workspaceId}%`}`;
        await Promise.all([pool.close(), writing.end()]);
    });
    return {
        reading: pool.database,
        writeVersion: async (snapshotVersion: number) => {
            await writer.putGroup({ ...group, snapshotVersion });
        },
        read: async () => {
            let statements = 0;
            const { value, sentAtMs } = await pool.readDated(async (query) =>
                await cache.readSnapshot(
                    ref,
                    createRuntimeStateVersionReader(async <Rows>(strings: TemplateStringsArray, ...values: readonly PSqlParameter[]) => {
                        statements += 1;
                        return await query<Rows>(strings, ...values);
                    })
                )
            );
            return { snapshot: value, sentAtMs, statements };
        }
    };
}

postgresIt('a dated room read shows every change stored before its date, however the read was made and however long it waited', async () => {
    const { reading, writeVersion, read } = await createDatedRoomReads();
    await writeVersion(1);
    const storedAtMs = [0, performance.now()];
    let isReading = true;
    const writing = (async () => {
        for (let version = 2; isReading; version += 1) {
            await writeVersion(version);
            storedAtMs[version] = performance.now();
            // Some reads then find the room as they kept it, and others find it changed.
            await new Promise((resolve) => setTimeout(resolve, version % 12));
        }
    })();
    const seen = { probedOnly: 0, readAfterProbe: 0, waited: 0, tooOld: 0 };

    for (let index = 0; index < READS; index += 1) {
        // The read waits for its connection until the statements and the transactions asked for before it are done.
        const sleep = (sql: PSqlSql) => sql`select pg_sleep(${AHEAD_MS / 1000}::float8)`;
        const ahead = Array.from({ length: index % (MAX_AHEAD + 1) }, () => index % 2 === 0 ? sleep(reading) : reading.begin(sleep));
        const askedAtMs = performance.now();
        const { snapshot, sentAtMs, statements } = await read();
        await Promise.all(ahead);
        const storedBefore = storedAtMs.findLastIndex((atMs) => atMs < sentAtMs);
        seen.tooOld += (snapshot?.group.snapshotVersion ?? 0) < storedBefore ? 1 : 0;
        seen.probedOnly += statements === 1 ? 1 : 0;
        seen.readAfterProbe += statements === 2 ? 1 : 0;
        seen.waited += sentAtMs - askedAtMs > AHEAD_MS ? 1 : 0;
    }
    isReading = false;
    await writing;

    const { tooOld, ...kinds } = seen;
    expect(tooOld).toBe(0);
    for (const [kind, count] of Object.entries(kinds)) {
        expect(count, kind).toBeGreaterThan(READS / 20);
    }
}, 60_000);
