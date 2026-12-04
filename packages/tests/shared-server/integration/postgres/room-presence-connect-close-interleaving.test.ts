import { describe, expect, it } from 'vitest';

import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { createPostgresTestRequestIdFactory } from './test-support/create-postgres-test-request-id-factory.ts';
import { findSingleRetriedAppInboxAttemptSequence } from './test-support/postgres-app-inbox-attempt-observation.ts';
import { unwrapAppInboxResult } from './test-support/postgres-group-app-inbox-mutation.ts';
import {
    seedGroup,
    toPresenceConnectCommand,
    type GroupFormationCommand
} from './test-support/postgres-group-formation-fixture.ts';
import { racePastHeldCommit } from './test-support/race-past-held-commit.ts';
import {
    CLOSE_BLOCKED_AFTER_MS,
    connectWsCloseInterleavingSocket,
    toWsCloseInterleavingConnection,
    withWsCloseInterleavingRun,
    writeWsCloseInterleavingClientClose,
    writeWsCloseInterleavingGroupCleanup,
    type WsCloseInterleavingRun
} from './test-support/ws-close-interleaving-run.ts';

const postgresIt = process.env.RALLAR_POSTGRES_INTEGRATION === '1' ? it : it.skip;
/** The room presence arrives this long after the socket closed. */
const PRESENCE_AFTER_CLOSE_MS = 50;
const ROOM_ID = 'room-1';

/** A socket of bob's session, open in his room, and the instant its close will be dated. */
interface RoomSocket {
    readonly connection: ClientAuthorisedWsSessionConnectAppInboxPayload;
    readonly disconnectedAtEpochMs: number;
}

interface PresenceConnect {
    readonly connectionGenerationId: string;
    readonly connectedAtEpochMs: number;
}

describe('Postgres room presence connect and socket close interleaving', () => {
    postgresIt(
        'answers inactive, and leaves no room presence, under a closed socket generation whose client disconnect commits between the presence connect\'s read and its commit, after the group cleanup',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const socket = await openSocketInRoom(run);
                await writeWsCloseInterleavingGroupCleanup(run, socket.connection, socket.disconnectedAtEpochMs);

                const result = await connectPresencePastHeldCommit(
                    run,
                    toPresenceConnectCommandAfterClose(run, socket),
                    async () => await writeWsCloseInterleavingClientClose(run, socket.connection, socket.disconnectedAtEpochMs)
                );

                expect(result).toMatchObject({ status: 'inactive' });
                expect(await readActivePresenceGenerations(run)).toEqual([]);
            });
        },
        60_000
    );

    postgresIt(
        'answers inactive on its retry, and leaves no room presence, under a closed socket generation whose cleanup and client disconnect both commit between the presence connect\'s read and its commit',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const socket = await openSocketInRoom(run);
                const command = toPresenceConnectCommandAfterClose(run, socket);

                const result = await connectPresencePastHeldCommit(run, command, async () => {
                    await writeWsCloseInterleavingGroupCleanup(run, socket.connection, socket.disconnectedAtEpochMs);
                    await writeWsCloseInterleavingClientClose(run, socket.connection, socket.disconnectedAtEpochMs);
                });

                expect(result).toMatchObject({ status: 'inactive' });
                // The cleanup's close row conflicts the first commit; the fresh attempt answers inactive.
                expect(findSingleRetriedAppInboxAttemptSequence({
                    traces: [run.connectingTrace],
                    ownedResourceIds: [requireResourceId(command)]
                })).toHaveLength(2);
                expect(await readActivePresenceGenerations(run)).toEqual([]);
            });
        },
        60_000
    );

    postgresIt(
        'answers inactive, and leaves no room presence, under a closed socket generation whose cleanup and client disconnect both committed before the presence connect\'s read',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const socket = await openSocketInRoom(run);
                await closeSocket(run, socket);

                const result = await connectPresence(run, toPresenceConnectCommandAfterClose(run, socket));

                expect(result).toMatchObject({ status: 'inactive' });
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
                await connectWsCloseInterleavingSocket(run, reopened);

                await connectPresence(
                    run,
                    toRoomPresenceConnectCommand(run, {
                        connectionGenerationId: reopened.generationId,
                        connectedAtEpochMs: reopened.generationStartedAtEpochMs + PRESENCE_AFTER_CLOSE_MS
                    })
                );

                expect(await readActivePresenceGenerations(run)).toEqual([toPresenceGenerationId(run)]);
            });
        },
        60_000
    );

    // REST-only presence: the asserted generation holds no socket and no client-state row, and only the recorded close's
    // own generation is refused at any time.
    postgresIt(
        'admits a room presence under another generation with no live client-state row, dated after the recorded close',
        async () => {
            await withWsCloseInterleavingRun(async (run) => {
                const socket = await openSocketInRoom(run);
                await closeSocket(run, socket);

                await connectPresence(
                    run,
                    toRoomPresenceConnectCommand(run, {
                        connectionGenerationId: `${run.runId}-socketless`,
                        connectedAtEpochMs: socket.disconnectedAtEpochMs + PRESENCE_AFTER_CLOSE_MS
                    })
                );

                expect(await readActivePresenceGenerations(run)).toEqual([toPresenceGenerationId(run)]);
            });
        },
        60_000
    );
});

/** Bob's room, and his socket, connected by the closing server's worker; its close is dated a moment later. */
async function openSocketInRoom(run: WsCloseInterleavingRun): Promise<RoomSocket> {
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
    await connectWsCloseInterleavingSocket(run, connection);
    return { connection, disconnectedAtEpochMs: connectedAtEpochMs + 100 };
}

/** The socket's close in the server's order: the group cleanup, then the client disconnect. */
async function closeSocket(run: WsCloseInterleavingRun, socket: RoomSocket): Promise<void> {
    await writeWsCloseInterleavingGroupCleanup(run, socket.connection, socket.disconnectedAtEpochMs);
    await writeWsCloseInterleavingClientClose(run, socket.connection, socket.disconnectedAtEpochMs);
}

function toPresenceConnectCommandAfterClose(run: WsCloseInterleavingRun, socket: RoomSocket): GroupFormationCommand {
    return toRoomPresenceConnectCommand(run, {
        connectionGenerationId: socket.connection.generationId,
        connectedAtEpochMs: socket.disconnectedAtEpochMs + PRESENCE_AFTER_CLOSE_MS
    });
}

function toRoomPresenceConnectCommand(run: WsCloseInterleavingRun, presence: PresenceConnect): GroupFormationCommand {
    return toPresenceConnectCommand({
        runtime: run.connecting,
        groupRef: toRoomRef(run),
        authority: run.authSession,
        generationId: toPresenceGenerationId(run),
        connectionGenerationId: presence.connectionGenerationId,
        connectedAtEpochMs: presence.connectedAtEpochMs,
        expiresAtEpochMs: presence.connectedAtEpochMs + 60_000,
        requestId: createPostgresTestRequestIdFactory(run.runId)('presence-connect')
    });
}

async function connectPresence(run: WsCloseInterleavingRun, command: GroupFormationCommand) {
    return unwrapAppInboxResult(await runPresenceConnect(run, command));
}

/** The presence connect reads and is held; the close commits on the other worker; then its transaction runs. */
async function connectPresencePastHeldCommit(
    run: WsCloseInterleavingRun,
    command: GroupFormationCommand,
    close: () => Promise<void>
) {
    run.connecting.armBarrier();
    const race = await racePastHeldCommit({
        hold: run.hold,
        startHeld: async () => await runPresenceConnect(run, command),
        startRaced: close,
        blockedAfterMs: CLOSE_BLOCKED_AFTER_MS
    });
    expect(race.raced).toBe('finished');
    return unwrapAppInboxResult(race.heldResult);
}

async function runPresenceConnect(run: WsCloseInterleavingRun, command: GroupFormationCommand) {
    return await run.connecting.runUntilCompletion(async () =>
        await run.connecting.group.processAuthenticatedGroupEntryUntilCompletion(command.enqueue, run.authSession)
    );
}

function requireResourceId(command: GroupFormationCommand): string {
    if (command.enqueue.resourceId === undefined) {
        throw new TypeError('The presence connect enqueue names no resource id');
    }
    return command.enqueue.resourceId;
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
