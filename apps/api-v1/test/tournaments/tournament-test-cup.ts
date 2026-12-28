import assert from 'node:assert/strict';

import type { PSqlSql } from '@shared-server/postgres/p-sql-sql.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import {
    decodeTournamentMutationResult,
    type TournamentMutationResult
} from '@shared/api/tournaments/tournament-mutation-result.ts';
import type { TournamentRequest } from '@shared/api/tournaments/tournament-request.ts';
import { decodeTournamentSnapshot } from '@shared/api/tournaments/tournament-snapshot.ts';
import type {
    TournamentAttempt,
    TournamentMatch,
    TournamentMatchBinding,
    TournamentRef
} from '@shared/api/tournaments/tournament-types.ts';

import {
    issueTracedTestSession,
    writeTracedRequest,
    type TracedRallarServer
} from '../db/pglite-traced-rallar-test-runtime.ts';
import { waitFor, waitUntil } from '../wait-for.ts';

/** A launched four-player cup driven over HTTP. Its ids are its own, so a database can hold many. */
export interface TournamentTestCup {
    readonly server: TracedRallarServer;
    readonly ref: TournamentRef;
    /** In registration order: the first is the organizer, the first two meet in `semifinal-1`. */
    readonly players: readonly [AuthSession, AuthSession, AuthSession, AuthSession];
}

export interface TournamentTestRequest {
    readonly player: AuthSession;
    readonly requestId: string;
    readonly request: TournamentRequest;
}

/** One persisted clock delivery: the queue row and the domain text it carries. */
export interface TournamentTestClock {
    readonly rowId: number;
    readonly resource: string;
}

export interface TournamentTestJoin {
    readonly roomRef: TournamentMatchBinding['roomRef'];
    readonly participation: 'player' | 'spectator';
}

interface TournamentTestConnection {
    readonly app: TracedRallarServer['app'];
    readonly player: AuthSession;
    readonly roomRef: TournamentMatchBinding['roomRef'];
    readonly generationId: string;
}

const SCHEDULE_LEAD_MS = 1_000;

export async function createTournamentTestCup(
    server: TracedRallarServer,
    scope: StateScope
): Promise<TournamentTestCup> {
    const run = crypto.randomUUID();
    const signIn = async (name: string) => await issueTracedTestSession(server.rallar.runtime, `${name}-${run}`);
    const players = [
        await signIn('alice'),
        await signIn('bob'),
        await signIn('charlie'),
        await signIn('dana')
    ] as const;
    const cup = { server, ref: { ...scope, tournamentId: `cup-${run}` }, players };
    await applyTournamentTestRequest(cup, players[0], { type: 'create', title: 'Friday cup' });
    for (const player of players) {
        await applyTournamentTestRequest(cup, player, { type: 'register' });
    }
    await applyTournamentTestRequest(cup, players[0], { type: 'launch' });
    return cup;
}

export async function sendTournamentTestRequest(
    { server, ref }: TournamentTestCup,
    { player, requestId, request }: TournamentTestRequest
): Promise<TournamentMutationResult> {
    const response = await server.app.request(`${toTournamentTestPath(ref)}/requests/${requestId}`, {
        method: 'POST',
        headers: toTournamentTestHeaders(player),
        body: JSON.stringify(request)
    });
    assert.equal(response.status, 200, await response.clone().text());
    return decodeTournamentMutationResult(await response.json(), { ref, requestId });
}

export async function applyTournamentTestRequest(
    cup: TournamentTestCup,
    player: AuthSession,
    request: TournamentRequest
): Promise<void> {
    const { status, code } = await sendTournamentTestRequest(cup, { player, requestId: crypto.randomUUID(), request });
    assert.equal(status, 'applied', `${request.type}: ${code}`);
}

export async function readTournamentTestMatch(
    { server, ref, players }: TournamentTestCup,
    slot: TournamentMatchBinding['slot']
): Promise<TournamentMatch> {
    const response = await server.app.request(toTournamentTestPath(ref), {
        headers: toTournamentTestHeaders(players[0])
    });
    assert.equal(response.status, 200, await response.clone().text());
    const match = decodeTournamentSnapshot(await response.json()).tournament?.matches.find((candidate) =>
        candidate.slot === slot
    );
    assert.ok(match, `the launched cup has its ${slot}`);
    return match;
}

export async function scheduleTournamentTestMatch(
    cup: TournamentTestCup,
    slot: TournamentMatchBinding['slot']
): Promise<TournamentAttempt> {
    await applyTournamentTestRequest(cup, cup.players[0], {
        type: 'schedule',
        slot,
        scheduledAtEpochMs: Date.now() + SCHEDULE_LEAD_MS
    });
    const { attempt } = await readTournamentTestMatch(cup, slot);
    assert.ok(attempt, `${slot} is scheduled`);
    return attempt;
}

/** Starts `semifinal-1` with both of its players checked in and live in the match's room. */
export async function startTournamentTestMatch(cup: TournamentTestCup): Promise<TournamentMatchBinding> {
    const slot = 'semifinal-1';
    const { binding, scheduledAtEpochMs } = await scheduleTournamentTestMatch(cup, slot);
    const { attemptId, roomRef } = binding;
    const competitors = cup.players.slice(0, 2);
    for (const player of competitors) {
        await applyTournamentTestRequest(cup, player, { type: 'check-in', slot, attemptId });
    }
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, scheduledAtEpochMs - Date.now())));
    await applyTournamentTestRequest(cup, cup.players[0], { type: 'start', slot, attemptId });
    for (const player of competitors) {
        await connectToTournamentTestRoom({ app: cup.server.app, player, roomRef, generationId: player.sessionId });
    }
    return binding;
}

/** What the Leave button sends: the presence ends, then the membership. Answers the status of the second. */
export async function leaveTournamentTestRoom(
    { app }: TracedRallarServer,
    player: AuthSession,
    roomRef: TournamentMatchBinding['roomRef']
): Promise<number> {
    const { clientId, sessionId } = player;
    const roomPath = toTournamentTestRoomPath(roomRef);
    await writeTracedRequest(app, player, {
        path: `${roomPath}/sessions/${sessionId}/disconnect/requests/disconnect-${sessionId}`,
        method: 'POST',
        traceId: `disconnect-${sessionId}`,
        body: {
            principalId: clientId,
            generationId: sessionId,
            actorPrincipalId: clientId,
            actorSessionId: sessionId,
            reason: 'left-group'
        }
    });
    const response = await app.request(`${roomPath}/members/${clientId}/requests/leave-${sessionId}`, {
        method: 'PUT',
        headers: toTournamentTestHeaders(player),
        body: JSON.stringify({
            status: 'left',
            actorPrincipalId: clientId,
            actorSessionId: sessionId,
            reason: 'left-group'
        })
    });
    return response.status;
}

/** Takes a player's own way back into a room they left: the join, then the presence. */
export async function returnToTournamentTestRoom(
    server: TracedRallarServer,
    player: AuthSession,
    roomRef: TournamentMatchBinding['roomRef']
): Promise<void> {
    await joinTournamentTestRoom(server, player, { roomRef, participation: 'player' });
    await connectToTournamentTestRoom({ app: server.app, player, roomRef, generationId: crypto.randomUUID() });
}

export async function joinTournamentTestRoom(
    { app }: TracedRallarServer,
    player: AuthSession,
    { roomRef, participation }: TournamentTestJoin
): Promise<void> {
    const requestId = `join-${crypto.randomUUID()}`;
    await writeTracedRequest(app, player, {
        path: `${toTournamentTestRoomPath(roomRef)}/join/requests/${requestId}`,
        method: 'POST',
        traceId: requestId,
        body: { participation, actorPrincipalId: player.clientId, actorSessionId: player.sessionId }
    });
}

/** The newest delivery on a clock's topic that names the given attempt, room or game. */
export async function readTournamentTestClock(sql: PSqlSql, topicId: string, id: string): Promise<TournamentTestClock> {
    return await waitFor(`a delivery on ${topicId}`, async () => {
        const [row] = await sql<TournamentTestClock[]>`
            select ri_row_id::double precision as "rowId", ri_resource::jsonb #>> '{payload,resource}' as resource
            from resource_inbox where ri_topic_id = ${topicId} and ri_resource like ${`%${id}%`}
            order by ri_row_id desc limit 1
        `;
        return row;
    });
}

/**
 * Queue claims use the database's time, so a test that moves only the game's time makes the due row claimable.
 * A row that a worker holds has no next time; its worker gives it one.
 */
export async function makeTournamentTestClockClaimable(
    { sql, rallar }: TracedRallarServer,
    { rowId }: TournamentTestClock
): Promise<void> {
    await sql`
        update resource_inbox set next_ts = now() at time zone 'UTC'
        where ri_row_id = ${rowId} and ri_status in ('NEW', 'RETRY')
    `;
    rallar.runtime.qboxEngine.wake();
}

/** Cancels the cup and waits until its game has taken the cancellation, so a shared database keeps no running match. */
export async function cancelTournamentTestCup(cup: TournamentTestCup, gameLifecycleTopic: string): Promise<void> {
    await applyTournamentTestRequest(cup, cup.players[0], { type: 'cancel' });
    await waitUntil('the game to take the cancellation', async () => {
        const [open] = await cup.server.sql<{ count: number; }[]>`
            select count(*)::int as count from resource_inbox
            where ri_topic_id = ${gameLifecycleTopic} and ri_status <> 'COMPLETED' and ri_resource like ${`%${cup.ref.tournamentId}%`}
        `;
        return open.count === 0;
    });
}

export function toTournamentTestHeaders(session: AuthSession): Record<string, string> {
    return {
        authorization: `Bearer ${session.accessToken}`,
        'x-client-id': session.clientId,
        'content-type': 'application/json'
    };
}

function toTournamentTestPath(ref: TournamentRef): string {
    return `/api/tournaments/apps/${ref.applicationId}/workspaces/${ref.workspaceId}/tournaments/${ref.tournamentId}`;
}

export function toTournamentTestRoomPath(
    { applicationId, workspaceId, groupId }: TournamentMatchBinding['roomRef']
): string {
    return `/api/state/apps/${applicationId}/workspaces/${workspaceId}/groups/${groupId}`;
}

async function connectToTournamentTestRoom(
    { app, player, roomRef, generationId }: TournamentTestConnection
): Promise<void> {
    const { clientId, sessionId } = player;
    await writeTracedRequest(app, player, {
        path: `${toTournamentTestRoomPath(roomRef)}/sessions/${sessionId}/requests/connect-${generationId}`,
        method: 'PUT',
        traceId: `connect-${generationId}`,
        body: { principalId: clientId, generationId, connectionGenerationId: generationId, publicationKey: null }
    });
}
