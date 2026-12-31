import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { decideGroupSnapshotCausalRevision } from '@shared/repository/group-state-snapshot-revision.ts';
import { describe, expect, it } from 'vitest';

import { createWorkerHold } from '../../../shared/alm/create-worker-hold.ts';
import { createTestGroupStateRuntime, type GroupStateTestService } from '../../rallar-system/group-state/group-state-test-runtime.ts';
import {
    createRuntimeStatePostgresSql,
    requirePostgresClient,
    requirePostgresDatabaseUrl,
    withPostgresClients
} from '../../runtime-state/postgres/postgres-runtime-state-client-fixtures.ts';
import { deletePostgresRunRows, NO_POSTGRES_RUN_ROWS, readPostgresRunRowCounts } from './test-support/delete-postgres-run-rows.ts';
import { holdFirstPostgresCommit } from './test-support/hold-postgres-commit.ts';
import { racePastHeldCommit } from './test-support/race-past-held-commit.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
const ROOM = 'room-1';
const PLAYERS = ['alice', 'bob', 'carol'] as const;
const LEASE_MS = 400;
const RECONNECT_WINDOW_MS = 100;
/** The director's first lease ends here, counted from the room's base time. */
const FIRST_LEASE_END = 400;
/** The first instant a claim is admitted while no renewal moved that lease. */
const FIRST_CLAIM_AT = FIRST_LEASE_END + RECONNECT_WINDOW_MS;
/** Far longer than an uncontended write takes: a command still running after it waits on the group row. */
const BLOCKED_AFTER_MS = 1_000;

interface DirectedRoom {
    readonly scope: { readonly applicationId: string; readonly workspaceId: string; };
    readonly base: number;
    readonly firstSql: PSqlSql;
    readonly secondSql: PSqlSql;
    snapshot(): Promise<GroupSnapshot>;
}

describe('Postgres room director claim against a silent lease renewal', () => {
    postgresIt('stores each renewal under the same room revision, and opens the seat only after the last one', async () => {
        await withDirectedRoom(async (room) => {
            const appointed = await room.snapshot();
            for (const at of [100, 300, 600]) {
                const receipt = await renew(room, serviceAt(room, room.firstSql, at), at);
                expect(receipt).toMatchObject({ outcome: 'applied', snapshotVersion: appointed.group.snapshotVersion });
            }
            const renewed = await room.snapshot();
            expect(renewed.causalRevision.groupRevision).toBe(appointed.causalRevision.groupRevision);
            expect(readRoomDirectorSuccession(renewed.group.metadata)?.directorLeaseExpiresAtEpochMs).toBe(room.base + 600 + LEASE_MS);
            expect(decideGroupSnapshotCausalRevision(appointed, renewed)).toBe('duplicate');

            const due = 600 + LEASE_MS + RECONNECT_WINDOW_MS;
            await expect(claim(room, serviceAt(room, room.firstSql, due - 1), 'alice')).rejects.toMatchObject({ code: 'group-mutation-rejected' });
            await claim(room, serviceAt(room, room.firstSql, due), 'alice');
            expect(await readDirector(room)).toMatchObject({ principalId: 'alice', epoch: 2 });
        });
    }, 60_000);

    postgresIt('refuses a claim whose renewal commits between the claim\'s read and its write', async () => {
        await withDirectedRoom(async (room) => {
            const hold = createWorkerHold();
            const claiming = serviceAt(room, room.secondSql, FIRST_CLAIM_AT);
            const race = await racePastHeldCommit({
                hold,
                // A server whose clock is behind still sees the lease running.
                startHeld: async () => await renew(room, serviceAt(room, holdFirstPostgresCommit(room.firstSql, hold), 390), 390),
                startRaced: async () => await toSettled(claim(room, claiming, 'alice')),
                blockedAfterMs: BLOCKED_AFTER_MS
            });
            expect(race.raced).toBe('blocked');
            expect(race.racedResult).toMatchObject({ status: 'rejected', reason: { code: 'runtime-state-write-conflict' } });
            await expect(claim(room, claiming, 'alice')).rejects.toMatchObject({ code: 'group-mutation-rejected' });
            expect(await readDirector(room)).toMatchObject({ principalId: 'bob', epoch: 1 });
        });
    }, 60_000);

    postgresIt('keeps the claimed director when the claim commits between the renewal\'s read and its write', async () => {
        await withDirectedRoom(async (room) => {
            const hold = createWorkerHold();
            const renewing = serviceAt(room, room.secondSql, 390);
            const race = await racePastHeldCommit({
                hold,
                startHeld: async () => await claim(room, serviceAt(room, holdFirstPostgresCommit(room.firstSql, hold), FIRST_CLAIM_AT), 'alice'),
                startRaced: async () => await toSettled(renew(room, renewing, 390)),
                blockedAfterMs: BLOCKED_AFTER_MS
            });
            expect(race.raced).toBe('blocked');
            expect(race.racedResult).toMatchObject({ status: 'rejected', reason: { code: 'runtime-state-write-conflict' } });
            const claimed = await room.snapshot();
            await renew(room, renewing, 390);
            expect((await room.snapshot()).group).toEqual(claimed.group);
            expect(await readDirector(room)).toMatchObject({ principalId: 'alice', epoch: 2 });
        });
    }, 60_000);

    postgresIt('gives one director to two claimants after a silent renewal', async () => {
        await withDirectedRoom(async (room) => {
            await renew(room, serviceAt(room, room.firstSql, 300), 300);
            const due = 300 + LEASE_MS + RECONNECT_WINDOW_MS;
            const hold = createWorkerHold();
            const second = serviceAt(room, room.secondSql, due);
            const race = await racePastHeldCommit({
                hold,
                startHeld: async () => await claim(room, serviceAt(room, holdFirstPostgresCommit(room.firstSql, hold), due), 'alice'),
                startRaced: async () => await toSettled(claim(room, second, 'carol')),
                blockedAfterMs: BLOCKED_AFTER_MS
            });
            expect(race.racedResult).toMatchObject({ status: 'rejected', reason: { code: 'runtime-state-write-conflict' } });
            await expect(claim(room, second, 'carol')).rejects.toMatchObject({ code: 'room-director-changed' });
            expect(await readDirector(room)).toMatchObject({ principalId: 'alice', epoch: 2 });
        });
    }, 60_000);
});

/** A room whose director is bob, holding a lease to FIRST_LEASE_END, with alice and carol present as players. */
async function withDirectedRoom(test: (room: DirectedRoom) => Promise<void>): Promise<void> {
    await withPostgresClients({
        namespace: null,
        clientCount: 2,
        createClient: async () => await createRuntimeStatePostgresSql(requirePostgresDatabaseUrl(), 4)
    }, async (clients) => {
        const runId = crypto.randomUUID();
        const firstSql = requirePostgresClient(clients, 0);
        const scope = { applicationId: 'room-director-claim-test', workspaceId: runId };
        const repository = new GroupStateRepository(new PSqlRuntimeStateRepository(firstSql), new PSqlGroupStateEventRepository(firstSql));
        const room: DirectedRoom = {
            scope,
            base: Date.now(),
            firstSql,
            secondSql: requirePostgresClient(clients, 1),
            snapshot: async () => {
                const snapshot = await repository.readSnapshot({ ...scope, groupId: ROOM });
                if (!snapshot) {
                    throw new Error('Missing room snapshot');
                }
                return snapshot;
            }
        };
        try {
            await seedDirectedRoom(room);
            await test(room);
        }
        finally {
            await deletePostgresRunRows(firstSql, runId);
        }
        expect(await readPostgresRunRowCounts(firstSql, runId)).toEqual(NO_POSTGRES_RUN_ROWS);
    });
}

async function seedDirectedRoom(room: DirectedRoom): Promise<void> {
    const service = serviceAt(room, room.firstSql, 0);
    await service.createGroup(room.scope, {
        groupId: ROOM,
        displayName: ROOM,
        kind: 'room',
        joinMode: 'open',
        createdByPrincipalId: 'alice',
        requestId: toRequestId(room, 'create')
    });
    for (const principalId of PLAYERS) {
        const actor = actorOf(room, principalId);
        if (principalId !== 'alice') {
            await service.joinGroup(room.scope, ROOM, { ...actor, requestId: toRequestId(room, `join-${principalId}`) });
        }
        await service.connectPresenceSession(room.scope, ROOM, actor.actorSessionId, {
            ...actor,
            principalId,
            generationId: `presence-${principalId}`,
            connectionGenerationId: `socket-${principalId}`,
            publicationKey: null,
            expiresAtEpochMs: room.base + (principalId === 'bob' ? FIRST_LEASE_END : 60_000),
            requestId: toRequestId(room, `connect-${principalId}`)
        });
    }
    await service.appointDirector(room.scope, ROOM, {
        ...actorOf(room, 'alice'),
        requestId: toRequestId(room, 'configure'),
        succession: {
            operation: 'configure',
            expectedDirectorEpoch: 0,
            expectedRevision: 0,
            reconnectWindowMs: RECONNECT_WINDOW_MS,
            deputyWindowMs: 0,
            deputyPrincipalId: null
        }
    });
    await service.appointDirector(room.scope, ROOM, {
        ...actorOf(room, 'alice'),
        requestId: toRequestId(room, 'appoint'),
        succession: {
            operation: 'appoint',
            expectedDirectorEpoch: 0,
            targetPrincipalId: 'bob',
            targetSessionId: actorOf(room, 'bob').actorSessionId
        }
    });
}

/** One server process: its own connections, and a clock that reads `offset` past the room's base time. */
function serviceAt(room: DirectedRoom, sql: PSqlSql, offset: number): GroupStateTestService {
    return createTestGroupStateRuntime({
        runtimeRepository: new PSqlRuntimeStateRepository(sql),
        groupStateEventStoreFor: () => new PSqlGroupStateEventRepository(sql),
        now: () => room.base + offset,
        serviceId: 'room-director-claim-test'
    }).service;
}

function actorOf(room: DirectedRoom, principalId: string) {
    return { actorPrincipalId: principalId, actorSessionId: `${principalId}-${room.scope.workspaceId}` };
}

function toRequestId(room: DirectedRoom, name: string): string {
    return `${name}-${room.scope.workspaceId}`;
}

async function renew(room: DirectedRoom, service: GroupStateTestService, offset: number) {
    return await service.heartbeatPresenceSessionReceipt(room.scope, ROOM, actorOf(room, 'bob').actorSessionId, {
        generationId: 'presence-bob',
        publicationKey: null,
        actorPrincipalId: 'bob',
        lastHeartbeatAtEpochMs: room.base + offset,
        expiresAtEpochMs: room.base + offset + LEASE_MS,
        requestId: toRequestId(room, `renew-${offset}`)
    });
}

async function claim(room: DirectedRoom, service: GroupStateTestService, principalId: string) {
    return await service.appointDirector(room.scope, ROOM, {
        ...actorOf(room, principalId),
        requestId: toRequestId(room, `claim-${principalId}-${crypto.randomUUID()}`),
        succession: { operation: 'claim-player', expectedDirectorEpoch: 1 }
    });
}

async function readDirector(room: DirectedRoom) {
    return readRallarGroupDirectorAppointment((await room.snapshot()).group.metadata);
}

async function toSettled<T>(pending: Promise<T>): Promise<PromiseSettledResult<T>> {
    const [settled] = await Promise.allSettled([pending]);
    return settled;
}
