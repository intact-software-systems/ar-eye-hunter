import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { computeGroupPresenceSummary } from '@shared-server/rallar-system/group-state/presence/compute-group-presence-summary.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { describe, expect, it } from 'vitest';

import { createWorkerHold } from '../../../shared/alm/create-worker-hold.ts';
import { createTestGroupStateRuntime } from '../../rallar-system/group-state/group-state-test-runtime.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresClient,
    requirePostgresDatabaseUrl,
    withPostgresClients
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { deletePostgresRunRows } from './test-support/delete-postgres-run-rows.ts';
import { holdFirstPostgresCommit } from './test-support/hold-postgres-commit.ts';
import { awaitHoldArrival } from './test-support/race-past-held-commit.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const ROOM = 'room-1';
const PLAYERS = ['alice', 'bob', 'carol'] as const;

describe('Postgres late renewal against the summary work another renewal queued', () => {
    postgresIt('keeps the member when the renewal commits before the work reads', async () => {
        await withLapsedRoom(async (room) => {
            expect((await room.renew(room.first, 'alice')).outboxIds).toHaveLength(1);
            await room.renew(room.second, 'carol');
            await room.converge(room.first);
            expect(await room.listed()).toEqual([...PLAYERS]);
        });
    }, 60_000);

    postgresIt('lists the member again when the renewal is stored but uncommitted while the work reads and writes', async () => {
        await withLapsedRoom(async (room) => {
            await room.renew(room.first, 'alice');
            const hold = createWorkerHold();
            const late = room.renew(holdFirstPostgresCommit(room.second, hold), 'carol');
            await awaitHoldArrival(hold, late);
            await room.converge(room.first);
            hold.release();
            expect((await late).outboxIds).toHaveLength(1);
            await room.converge(room.first);
            expect(await room.listed()).toEqual([...PLAYERS]);
        });
    }, 60_000);

    postgresIt('lists the member again when a renewal attempted in the last instant of the lease commits after the work wrote', async () => {
        await withLapsedRoom(async (room) => {
            await room.renew(room.first, 'alice');
            const hold = createWorkerHold();
            const late = room.renew(holdFirstPostgresCommit(room.second, hold), 'carol', room.silentLeaseEnd - 100);
            await awaitHoldArrival(hold, late);
            await room.converge(room.first);
            expect(await room.listed()).toEqual(['alice', 'bob']);
            hold.release();
            expect((await late).outboxIds).toHaveLength(1);
            await room.converge(room.first);
            expect(await room.listed()).toEqual([...PLAYERS]);
        });
    }, 60_000);

    postgresIt('drops the silent member and then stops queuing work', async () => {
        await withLapsedRoom(async (room) => {
            await room.renew(room.first, 'alice');
            await room.converge(room.first);
            expect(await room.listed()).toEqual(['alice', 'bob']);
            expect((await room.renew(room.second, 'bob')).outboxIds).toEqual([]);
        });
    }, 60_000);
});

interface LapsedRoom {
    readonly first: PSqlSql;
    readonly second: PSqlSql;
    readonly silentLeaseEnd: number;
    renew(sql: PSqlSql, principalId: string, attemptAt?: number): Promise<{ readonly outboxIds: readonly string[]; }>;
    converge(sql: PSqlSql): Promise<void>;
    listed(): Promise<readonly string[]>;
}

/** Three members the summary lists; carol's lease has ended. */
async function withLapsedRoom(test: (room: LapsedRoom) => Promise<void>): Promise<void> {
    await withPostgresClients({
        namespace: null,
        clientCount: 2,
        createClient: async () => await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 4)
    }, async (clients) => {
        const runId = crypto.randomUUID();
        const [first, second] = [requirePostgresClient(clients, 0), requirePostgresClient(clients, 1)];
        const scope = { applicationId: 'lapsed-member-test', workspaceId: runId };
        const ref = { ...scope, groupId: ROOM };
        const base = Date.now() - 11_500;
        const silentLeaseEnd = base + 11_000;
        const repositoryOf = (sql: PSqlSql) => new GroupStateRepository(new PSqlRuntimeStateRepository(sql), new PSqlGroupStateEventRepository(sql));
        const serviceAt = (sql: PSqlSql, now: number) =>
            createTestGroupStateRuntime({
                runtimeRepository: new PSqlRuntimeStateRepository(sql),
                groupStateEventStoreFor: () => new PSqlGroupStateEventRepository(sql),
                now: () => now,
                serviceId: 'lapsed-member-test'
            }).service;
        const converge = async (sql: PSqlSql, now = Date.now()) => {
            const stored = await repositoryOf(sql).readPresenceSummaryEntries(ref);
            const { group, current = null, ...rows } = stored;
            const computed = computeGroupPresenceSummary({ ref, read: { ...rows, current, group: group! }, nowEpochMs: now });
            if (computed.outcome === 'no-op') {
                return;
            }
            await new PSqlRuntimeStateRepository(sql).begin(async (transaction) => {
                const written = new GroupStateRepository(transaction, new PSqlGroupStateEventRepository(sql));
                const result = computed.operation === 'insert'
                    ? await written.insertPresenceSummary(computed.summary)
                    : await written.updatePresenceSummary(computed.summary, computed.expectedRevision!);
                expect(result.status).not.toBe('conflict');
            });
        };
        try {
            const service = serviceAt(first, base);
            await service.createGroup(scope, {
                groupId: ROOM,
                displayName: ROOM,
                kind: 'room',
                joinMode: 'open',
                createdByPrincipalId: 'alice',
                requestId: `create-${runId}`
            });
            for (const principalId of PLAYERS) {
                const actor = { actorPrincipalId: principalId, actorSessionId: `${principalId}-${runId}` };
                if (principalId !== 'alice') {
                    await service.joinGroup(scope, ROOM, { ...actor, requestId: `join-${principalId}-${runId}` });
                }
                await service.connectPresenceSession(scope, ROOM, actor.actorSessionId, {
                    ...actor,
                    principalId,
                    generationId: `presence-${principalId}`,
                    connectionGenerationId: `socket-${principalId}`,
                    publicationKey: null,
                    expiresAtEpochMs: principalId === 'carol' ? silentLeaseEnd : base + 60_000,
                    requestId: `connect-${principalId}-${runId}`
                });
            }
            await converge(first, base + 1);
            await test({
                first,
                second,
                silentLeaseEnd,
                converge,
                renew: async (sql, principalId, now = Date.now()) => {
                    return await serviceAt(sql, now).heartbeatPresenceSessionReceipt(scope, ROOM, `${principalId}-${runId}`, {
                        generationId: `presence-${principalId}`,
                        publicationKey: null,
                        actorPrincipalId: principalId,
                        lastHeartbeatAtEpochMs: now,
                        expiresAtEpochMs: now + 11_000,
                        requestId: `renew-${principalId}-${crypto.randomUUID()}`
                    });
                },
                listed: async () => (await repositoryOf(first).findPresenceSummaryEntry(ref))!.value.activePrincipalIds
            });
        }
        finally {
            await deletePostgresRunRows(first, runId);
        }
    });
}
