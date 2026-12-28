import { expect } from 'vitest';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import { CLIENT_STATE_SESSIONS_NAMESPACE } from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import { PSqlGroupStateEventRepository } from '@shared-server/rallar-system/state-events/postgres/p-sql-group-state-event-repository.ts';
import { toClientSessionAdmittedConnections } from '@shared-server/rallar-system/websocket/outbox/to-client-session-admitted-connections.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import type { ClientSession } from '@shared/api/client-types.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';

import { waitMs, type LostHolderInstance, type LostHolderRun } from './lost-ws-connection-holder-cluster.ts';
import { ROOM_IDS, type HeldSocket } from './lost-ws-connection-holder-sockets.ts';
import { readPostgresHeldGenerations } from './read-postgres-held-generations.ts';

/** The run's close commands of one reason: those completed, and every stored entry whatever its status. */
export interface CloseCommandCounts {
    readonly disconnects: number;
    readonly cleanups: number;
    readonly disconnectsOfAnyStatus: number;
    readonly cleanupsOfAnyStatus: number;
    readonly atEpochMs: number;
}

export const CLOSE_COMPLETION_TIMEOUT_MS = 90_000;
const SERVER_LOST = 'server-lost';

/** How a session or a presence row ended: when and why. */
export interface RecordedEnd {
    readonly atEpochMs: number;
    readonly reason: string;
}

type ClosedState = Pick<ClientSession, 'status' | 'disconnectedAtEpochMs' | 'disconnectReason'>;

/**
 * Resolves at the database instant both commands of the given number of server-lost closes have completed and the
 * lost instance holds no record, failing once the loss bound has passed. One entry per command key holds every
 * instance's enqueue of one close, so the counts are once each.
 */
export async function waitForServerLostCloses(
    run: LostHolderRun,
    { lost, closes }: Readonly<{ lost: LostHolderInstance; closes: number; }>
): Promise<number> {
    const deadline = Date.now() + CLOSE_COMPLETION_TIMEOUT_MS;
    let completed = await readServerLostCommandCounts(run);
    while (Date.now() < deadline) {
        if (completed.disconnects > closes || completed.cleanups > closes) {
            throw new Error(`More server-lost commands completed than closes: ${JSON.stringify(completed)}`);
        }
        if (
            completed.disconnects === closes && completed.cleanups === closes &&
            (await readPostgresHeldGenerations(run.setupSql, lost.holderId)).length === 0
        ) {
            return completed.atEpochMs;
        }
        await waitMs(20);
        completed = await readServerLostCommandCounts(run);
    }
    throw new Error(`The ${closes} server-lost closes did not complete: ${JSON.stringify(completed)}`);
}

export async function readServerLostCommandCounts(run: LostHolderRun): Promise<CloseCommandCounts> {
    return await readCloseCommandCounts(run, SERVER_LOST);
}

/** A long key is stored as a sanitised prefix and a hash, so a command is found by the type and ids its message names. */
export async function readCloseCommandCounts(run: LostHolderRun, reason: string): Promise<CloseCommandCounts> {
    const [row] = await run.setupSql<CloseCommandCounts[]>`
        select count(*) filter (where ri_resource like '%CLIENT_AUTHORISED_WS_DISCONNECT%' and ri_status = 'COMPLETED')::int
                 as disconnects,
               count(*) filter (where ri_resource like '%GROUP_PRESENCE_SESSION_CLEANUP%' and ri_status = 'COMPLETED')::int
                 as cleanups,
               count(*) filter (where ri_resource like '%CLIENT_AUTHORISED_WS_DISCONNECT%')::int as "disconnectsOfAnyStatus",
               count(*) filter (where ri_resource like '%GROUP_PRESENCE_SESSION_CLEANUP%')::int as "cleanupsOfAnyStatus",
               floor(extract(epoch from clock_timestamp()) * 1000)::double precision as "atEpochMs"
        from resource_inbox
        where ri_type_id = 'APP_INBOX'
          and ri_resource like ${`%${run.runId}%`} and ri_resource like ${`%:${reason}%`}
    `;
    if (row === undefined) {
        throw new Error('The close command count returned no row');
    }
    return row;
}

export async function expectSessionsClosedAtLapse(
    run: LostHolderRun,
    closed: readonly HeldSocket[],
    lapsedAtEpochMs: number
): Promise<void> {
    await expectSessionsClosed(run, closed, { atEpochMs: lapsedAtEpochMs, reason: SERVER_LOST });
}

/** Each closed login's session ended once, with one session-disconnected event. */
export async function expectSessionsClosed(
    run: LostHolderRun,
    closed: readonly HeldSocket[],
    end: RecordedEnd
): Promise<void> {
    const sessionIds = closed.map((socket) => socket.authSession.sessionId);
    const sessions = await readClientSessions(run);
    expect(sessionIds.map((sessionId) => toClosedState(sessions.get(sessionId))))
        .toEqual(sessionIds.map((): ClosedState => ({ status: 'disconnected', disconnectedAtEpochMs: end.atEpochMs, disconnectReason: end.reason })));
    const events = await readClientDisconnectedEventCounts(run);
    expect(sessionIds.map((sessionId) => events.get(sessionId) ?? 0)).toEqual(sessionIds.map(() => 1));
}

export async function expectPresenceClosedAtLapse(
    run: LostHolderRun,
    closed: readonly HeldSocket[],
    lapsedAtEpochMs: number
): Promise<void> {
    await expectPresenceClosed(run, closed, { atEpochMs: lapsedAtEpochMs, reason: SERVER_LOST });
}

/**
 * Each closed socket's presence in each room ended with it. A cleanup's event names no session, so each room's count of session-disconnected events, one per ended row, shows that each row ended once and
 * no other did.
 */
export async function expectPresenceClosed(
    run: LostHolderRun,
    closed: readonly HeldSocket[],
    end: RecordedEnd
): Promise<void> {
    const sessionIds = closed.map((socket) => socket.authSession.sessionId);
    const expected = ROOM_IDS.flatMap((groupId) =>
        sessionIds.map((sessionId) =>
            toPresenceRow({ groupId, sessionId, status: 'disconnected', disconnectedAtEpochMs: end.atEpochMs, disconnectReason: end.reason })
        )
    );
    const presence = await readPresenceSessions(run, sessionIds);
    expect(presence.map(toPresenceRow).toSorted()).toEqual(expected.toSorted());
    for (const groupId of ROOM_IDS) {
        expect(await readGroupDisconnectedEventCount(run, groupId)).toBe(closed.length);
    }
}

/** A login of the lost instance that reconnected through the holder keeps its new socket and its presence, and never ended. */
export async function expectReconnectedUnder(
    run: LostHolderRun,
    holder: LostHolderInstance,
    reconnected: HeldSocket
): Promise<void> {
    await expectPresentUnder(run, holder, reconnected);
    expect((await readClientDisconnectedEventCounts(run)).get(reconnected.authSession.sessionId)).toBeUndefined();
}

/** The login's socket is the holder's, with the holder's record of it, and present in each room. */
export async function expectPresentUnder(
    run: LostHolderRun,
    holder: LostHolderInstance,
    reconnected: HeldSocket
): Promise<void> {
    const { sessionId } = reconnected.authSession;
    expect((await readClientSessions(run)).get(sessionId)).toMatchObject({ status: 'active', generationId: reconnected.generationId });
    expect(await readPostgresHeldGenerations(run.setupSql, holder.holderId)).toContain(reconnected.generationId);
    expect((await readPresenceSessions(run, [sessionId])).map((session) => [session.groupId, session.status, session.connectionGenerationId]))
        .toEqual(expect.arrayContaining(ROOM_IDS.map((groupId) => [groupId, 'active', reconnected.generationId])));
}

/** The live holders' own sockets are still open, held and present. */
export async function expectHeldSocketsUntouched(
    run: LostHolderRun,
    { holders, sockets }: Readonly<{ holders: readonly LostHolderInstance[]; sockets: readonly HeldSocket[]; }>
): Promise<void> {
    const sessions = await readClientSessions(run);
    expect(sockets.map((socket) => sessions.get(socket.authSession.sessionId)?.status)).toEqual(sockets.map(() => 'active'));
    const held: string[] = [];
    for (const holder of holders) {
        held.push(...await readPostgresHeldGenerations(run.setupSql, holder.holderId));
    }
    expect(held).toEqual(expect.arrayContaining(sockets.map((socket) => socket.generationId)));
    const presence = await readPresenceSessions(run, sockets.map((socket) => socket.authSession.sessionId));
    expect(presence.map((session) => session.status)).toEqual(sockets.flatMap(() => ROOM_IDS.map(() => 'active')));
}

/** One room's presence of one session, compared as a whole row. */
function toPresenceRow(
    row: Pick<GroupPresenceSession, 'groupId' | 'sessionId' | 'status' | 'disconnectedAtEpochMs' | 'disconnectReason'>
): string {
    return JSON.stringify([row.groupId, row.sessionId, row.status, row.disconnectedAtEpochMs, row.disconnectReason]);
}

function toClosedState(session: ClosedState | undefined): ClosedState | undefined {
    return session === undefined
        ? undefined
        : { status: session.status, disconnectedAtEpochMs: session.disconnectedAtEpochMs, disconnectReason: session.disconnectReason };
}

/** The connection that each session's client row names: stored client-state and personal CRDT rows are only for it. */
export async function readNamedConnections(
    run: LostHolderRun
): Promise<ReturnType<typeof toClientSessionAdmittedConnections>> {
    return toClientSessionAdmittedConnections([...(await readClientSessions(run)).values()]);
}

/** The client-state rows stored for the session, sent or not. */
export async function readClientStateRowCount(run: LostHolderRun, sessionId: string): Promise<number> {
    const rows = await run.setupSql<{ stored: number; }[]>`
        select count(*)::int as stored from resource_inbox
        where ri_type_id = ${EnqueuedType.WS_OUTBOX} and ri_resource like '%client-state.%'
          and ri_resource like ${`%${sessionId}%`}
    `;
    return rows[0]!.stored;
}

async function readClientSessions(run: LostHolderRun): Promise<ReadonlyMap<string, ClientSession>> {
    const rows = await run.setupSql<{ store_value: string; }[]>`
        select store_value from runtime_state_store
        where store_namespace = ${CLIENT_STATE_SESSIONS_NAMESPACE} and store_key like ${`%${run.runId}%`}
    `;
    const sessions = rows.map((row) => JSON.parse(row.store_value) as ClientSession);
    return new Map(sessions.map((session) => [session.sessionId, session]));
}

async function readPresenceSessions(run: LostHolderRun, sessionIds: readonly string[]): Promise<readonly GroupPresenceSession[]> {
    return await toGroupStateRepository(run.setupSql).listPresenceSessionsForSessionIds(sessionIds);
}

async function readClientDisconnectedEventCounts(run: LostHolderRun): Promise<ReadonlyMap<string, number>> {
    const rows = await run.setupSql<{ session_id: string; events: number; }[]>`
        select session_id, count(*)::int as events from client_state_events
        where application_id = ${run.scope.applicationId} and workspace_key like ${`%${run.runId}%`}
          and event_type = 'session-disconnected'
        group by session_id
    `;
    return new Map(rows.map((row) => [row.session_id, row.events]));
}

async function readGroupDisconnectedEventCount(run: LostHolderRun, groupId: string): Promise<number> {
    const groupRef: GroupRef = { ...run.scope, groupId };
    const events = await toGroupStateRepository(run.setupSql).listEvents(groupRef);
    return events.filter((event) => event.eventType === 'session-disconnected').length;
}

function toGroupStateRepository(sql: PSqlSql): GroupStateRepository {
    return new GroupStateRepository(new PSqlRuntimeStateRepository(sql), new PSqlGroupStateEventRepository(sql));
}
