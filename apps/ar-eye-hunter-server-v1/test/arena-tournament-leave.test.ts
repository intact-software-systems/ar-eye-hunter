import { afterAll, beforeAll, test } from 'bun:test';
import assert from 'node:assert/strict';

import {
    issueTracedTestSession,
    prepareIntegrationRallarServer,
    type TracedRallarServer
} from '@api-v1/test/db/pglite-traced-rallar-test-runtime.ts';
import {
    cancelTournamentTestCup,
    createTournamentTestCup,
    joinTournamentTestRoom,
    leaveTournamentTestRoom,
    readTournamentTestMatch,
    startTournamentTestMatch,
    toTournamentTestHeaders
} from '@api-v1/test/tournaments/tournament-test-cup.ts';
import { waitFor, waitUntil } from '@api-v1/test/wait-for.ts';
import { EMPTY_INPUT } from '@ar-eye-hunter/arena-player-state.ts';
import type { ArenaTournamentMutation } from '@ar-eye-hunter/server/arena-tournament-mutation.ts';
import type { TournamentArenaInput } from '@ar-eye-hunter/tournament-arena.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { TournamentMatchBinding } from '@shared/api/tournaments/tournament-types.ts';

import { ARENA_TOURNAMENT_GAME_PROFILE } from '../src/create-arena-tournament-services.ts';
import { ARENA_TEST_CONFIGURATION, startArenaTestServer } from './arena-tournament-test-server.ts';

const TEST_TIMEOUT_MS = 120_000;
const MATCH_MS = 60_000;
const FIRST_INPUT: TournamentArenaInput = { sequence: 1, yaw: 0, pitch: 0, controls: { ...EMPTY_INPUT, moveX: 1 } };

let server: TracedRallarServer;

beforeAll(async () => {
    server = await prepareIntegrationRallarServer({ ...ARENA_TEST_CONFIGURATION, authentication: { adminClientIds: ['operator'] } });
    startArenaTestServer(server, { nowEpochMs: () => Date.now(), onSnapshotPublished: () => {} });
}, TEST_TIMEOUT_MS);

afterAll(async () => {
    await server?.stop();
});

test('runs to its result after one player left, whom it takes no more input from', async () => {
    const cup = await createTournamentTestCup(server, ARENA_TOURNAMENT_GAME_PROFILE.scope);
    const { roomRef } = await startTournamentTestMatch(cup);
    const [alice, bob] = cup.players;
    assert.equal(await leaveTournamentTestRoom(server, bob, roomRef), 200);

    assert.equal((await sendFirstInput(roomRef, bob)).reason, 'member-not-active');
    assert.equal((await sendFirstInputInTime(roomRef, alice)).status, 'applied');
    // The owner stays the room's member, without a presence, so from here both are gone.
    assert.equal(await leaveTournamentTestRoom(server, alice, roomRef), 403);

    const status = await waitFor('the settled match', async () => {
        const match = await readTournamentTestMatch(cup, 'semifinal-1');
        return match.status === 'playing' ? undefined : match.status;
    }, MATCH_MS + 20_000);
    assert.equal(status, 'tied');
}, TEST_TIMEOUT_MS);

test('runs on beside a player who chose to watch, whom it takes no more input from', async () => {
    const cup = await createTournamentTestCup(server, ARENA_TOURNAMENT_GAME_PROFILE.scope);
    const { roomRef } = await startTournamentTestMatch(cup);
    const [alice, bob] = cup.players;
    await joinTournamentTestRoom(server, bob, { roomRef, participation: 'spectator' });

    assert.equal((await sendFirstInput(roomRef, bob)).reason, 'forbidden-role');
    assert.equal((await sendFirstInputInTime(roomRef, alice)).status, 'applied');
}, TEST_TIMEOUT_MS);

test('stops its clock when an administrator closes its room, and leaves the tournament to its organizer', async () => {
    const administrator = await issueTracedTestSession(server.rallar.runtime, 'operator');
    const cup = await createTournamentTestCup(server, ARENA_TOURNAMENT_GAME_PROFILE.scope);
    const { roomRef } = await startTournamentTestMatch(cup);
    const [alice] = cup.players;
    assert.equal((await sendFirstInputInTime(roomRef, alice)).status, 'applied');

    const roomPath = `apps/${roomRef.applicationId}/workspaces/${roomRef.workspaceId}/groups/${roomRef.groupId}`;
    const closed = await server.app.request(
        `/api/admin/operations/rooms/${roomPath}/close/requests/${crypto.randomUUID()}`,
        { method: 'POST', headers: toTournamentTestHeaders(administrator), body: '{}' }
    );
    assert.equal(closed.status, 200, await closed.clone().text());

    assert.equal((await sendFirstInput(roomRef, alice)).reason, 'room-unavailable');
    await waitUntil('the clock of the closed room to stop', async () => {
        const [open] = await server.sql<{ count: number; }[]>`
            select count(*)::int as count from resource_inbox
            where ri_topic_id = 'app:ar-eye:tournament-clock' and ri_status <> 'COMPLETED'
                and ri_resource like ${`%${roomRef.groupId}%`}
        `;
        return open.count === 0;
    });
    assert.equal((await readTournamentTestMatch(cup, 'semifinal-1')).status, 'playing');
    await cancelTournamentTestCup(cup, ARENA_TOURNAMENT_GAME_PROFILE.gameLifecycleTopic);
    assert.equal((await readTournamentTestMatch(cup, 'semifinal-1')).status, 'cancelled');
}, TEST_TIMEOUT_MS);

/** The page repeats an input that comes while the arena catches up with the time, and so does this. */
async function sendFirstInputInTime(roomRef: TournamentMatchBinding['roomRef'], player: AuthSession): Promise<ArenaTournamentMutation.Result> {
    return await waitFor('the arena to catch up', async () => {
        const result = await sendFirstInput(roomRef, player);
        return result.reason === 'catching-up' ? undefined : result;
    });
}

async function sendFirstInput(roomRef: TournamentMatchBinding['roomRef'], player: AuthSession): Promise<ArenaTournamentMutation.Result> {
    const path = `/api/ar-eye/rooms/${roomRef.groupId}/tournament/inputs/requests/${crypto.randomUUID()}`;
    const response = await server.app.request(path, {
        method: 'POST',
        headers: toTournamentTestHeaders(player),
        body: JSON.stringify(FIRST_INPUT)
    });
    assert.equal(response.status, 200, await response.clone().text());
    return await response.json() as ArenaTournamentMutation.Result;
}
