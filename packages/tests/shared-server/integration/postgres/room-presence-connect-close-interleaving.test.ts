import { describe, expect, it } from 'vitest';

import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { createPostgresTestRequestIdFactory } from './test-support/create-postgres-test-request-id-factory.ts';
import { unwrapAppInboxResult } from './test-support/postgres-group-app-inbox-mutation.ts';
import { seedGroup, toPresenceConnectCommand } from './test-support/postgres-group-formation-fixture.ts';
import { racePastHeldCommit } from './test-support/race-past-held-commit.ts';
import {
    toWsCloseInterleavingConnection,
    withWsCloseInterleavingRun,
    writeWsCloseInterleavingClientClose,
    writeWsCloseInterleavingConnect,
    writeWsCloseInterleavingGroupCleanup,
    type WsCloseInterleavingRun
} from './test-support/ws-close-interleaving-run.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
/** Far longer than an uncontended close takes. */
const CLOSE_BLOCKED_AFTER_MS = 10_000;
/** The room presence arrives this long after the socket closed. */
const PRESENCE_AFTER_CLOSE_MS = 50;
const ROOM_ID = 'room-1';

interface ClosedSocket {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly disconnectedAtEpochMs: number;
}

interface PresenceConnect {
    readonly connectionGenerationId: string;
    readonly connectedAtEpochMs: number;
}

describe('Postgres room presence connect and socket close interleaving', () => {
    postgresIt(
        'leaves no room presence under a closed socket generation whose client disconnect commits between the presence connect\'s read and its commit, after the group cleanup',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const socket = await openSocketInRoom(run);
                await writeWsCloseInterleavingGroupCleanup(run, socket.connection, socket.disconnectedAtEpochMs);

                await connectPresencePastHeldCommit(
                    run,
                    toPresenceAfterClose(socket),
                    async () => await writeWsCloseInterleavingClientClose(run, socket.connection, socket.disconnectedAtEpochMs)
                );

                expect(await readActivePresenceGenerations(run)).toEqual([]);
            });
        },
        60_000
    );

    postgresIt(
        'leaves no room presence under a closed socket generation whose cleanup and client disconnect both commit between the presence connect\'s read and its commit',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const socket = await openSocketInRoom(run);

                await connectPresencePastHeldCommit(run, toPresenceAfterClose(socket), async () => {
                    await writeWsCloseInterleavingGroupCleanup(run, socket.connection, socket.disconnectedAtEpochMs);
                    await writeWsCloseInterleavingClientClose(run, socket.connection, socket.disconnectedAtEpochMs);
                });

                expect(await readActivePresenceGenerations(run)).toEqual([]);
            });
        },
        60_000
    );

    postgresIt(
        'leaves no room presence under a closed socket generation whose cleanup and client disconnect both committed before the presence connect\'s read',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const socket = await openSocketInRoom(run);
                await closeSocket(run, socket);

                await connectPresence(run, toPresenceAfterClose(socket));

                expect(await readActivePresenceGenerations(run)).toEqual([]);
            });
        },
        60_000
    );

    postgresIt(
        'admits a room presence under the session\'s newer socket generation, dated after the older generation\'s recorded close',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const socket = await openSocketInRoom(run);
                await closeSocket(run, socket);
                const reopened = toWsCloseInterleavingConnection(
                    run,
                    `${run.runId}-reopened-socket`,
                    socket.disconnectedAtEpochMs + PRESENCE_AFTER_CLOSE_MS
                );
                await connectSocket(run, reopened);

                await connectPresence(run, {
                    connectionGenerationId: reopened.generationId,
                    connectedAtEpochMs: reopened.generationStartedAtEpochMs + PRESENCE_AFTER_CLOSE_MS
                });

                expect(await readActivePresenceGenerations(run)).toEqual([toPresenceGenerationId(run)]);
            });
        },
        60_000
    );
});

/** Bob's room, and his socket, connected by the closing server's worker and closed a moment later. */
async function openSocketInRoom(run: WsCloseInterleavingRun): Promise<ClosedSocket> {
    const connectedAtEpochMs = Date.now() - 1_000;
    await seedGroup({
        sql: run.setupSql,
        groupRef: toRoomRef(run),
        maxMembers: null,
        activeMemberIds: [run.authSession.clientId],
        atEpochMs: connectedAtEpochMs,
        requestIdFor: createPostgresTestRequestIdFactory(run.runId)
    });
    const connection = toWsCloseInterleavingConnection(run, `${run.runId}-socket`, connectedAtEpochMs);
    await connectSocket(run, connection);
    return { connection, disconnectedAtEpochMs: connectedAtEpochMs + 100 };
}

async function connectSocket(
    run: WsCloseInterleavingRun,
    connection: ClientAuthorisedWsSessionConnectAppInboxPayload
): Promise<void> {
    const status = await run.closing.runUntilCompletion(async () => await writeWsCloseInterleavingConnect(run.closing, run, connection));
    expect(status).toBe('ok');
}

/** The socket's close in the server's order: the group cleanup, then the client disconnect. */
async function closeSocket(run: WsCloseInterleavingRun, socket: ClosedSocket): Promise<void> {
    await writeWsCloseInterleavingGroupCleanup(run, socket.connection, socket.disconnectedAtEpochMs);
    await writeWsCloseInterleavingClientClose(run, socket.connection, socket.disconnectedAtEpochMs);
}

function toPresenceAfterClose(socket: ClosedSocket): PresenceConnect {
    return {
        connectionGenerationId: socket.connection.generationId,
        connectedAtEpochMs: socket.disconnectedAtEpochMs + PRESENCE_AFTER_CLOSE_MS
    };
}

async function connectPresence(run: WsCloseInterleavingRun, presence: PresenceConnect): Promise<void> {
    unwrapAppInboxResult(await runPresenceConnect(run, presence));
}

/** The presence connect reads and is held; the close commits on the other worker; then its transaction runs. */
async function connectPresencePastHeldCommit(
    run: WsCloseInterleavingRun,
    presence: PresenceConnect,
    close: () => Promise<void>
): Promise<void> {
    run.connecting.armBarrier();
    const race = await racePastHeldCommit({
        hold: run.hold,
        startHeld: async () => await runPresenceConnect(run, presence),
        startRaced: close,
        blockedAfterMs: CLOSE_BLOCKED_AFTER_MS
    });
    expect(race.raced).toBe('finished');
    unwrapAppInboxResult(race.heldResult);
}

async function runPresenceConnect(run: WsCloseInterleavingRun, presence: PresenceConnect) {
    const command = toPresenceConnectCommand({
        runtime: run.connecting,
        groupRef: toRoomRef(run),
        authority: run.authSession,
        generationId: toPresenceGenerationId(run),
        connectionGenerationId: presence.connectionGenerationId,
        connectedAtEpochMs: presence.connectedAtEpochMs,
        expiresAtEpochMs: presence.connectedAtEpochMs + 60_000,
        requestId: createPostgresTestRequestIdFactory(run.runId)('presence-connect')
    });
    return await run.connecting.runUntilCompletion(async () =>
        await run.connecting.group.processAuthenticatedGroupEntryUntilCompletion(command.enqueue, run.authSession)
    );
}

function toPresenceGenerationId(run: WsCloseInterleavingRun): string {
    return `${run.runId}-presence`;
}

function toRoomRef(run: WsCloseInterleavingRun): GroupRef {
    return { ...run.scope, groupId: ROOM_ID };
}

async function readActivePresenceGenerations(run: WsCloseInterleavingRun): Promise<readonly string[]> {
    const repository = new GroupStateRepository(
        new PSqlRuntimeStateRepository(run.setupSql),
        new PSqlGroupStateEventRepository(run.setupSql)
    );
    const sessions = await repository.listPresenceSessionsForSessionIds([run.authSession.sessionId]);
    return sessions.filter((session) => session.status === 'active').map((session) => session.generationId);
}
