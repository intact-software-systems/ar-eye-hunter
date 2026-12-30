import type { AuthSession } from '@shared/api/api-config.ts';
import type { TournamentMatchBinding } from '@shared/api/tournaments/tournament-types.ts';
import { afterAll, beforeAll, test } from 'bun:test';
import assert from 'node:assert/strict';

import { createPGliteTracedRallarServer, issueTracedTestSession, type PGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';
import { waitFor } from '../wait-for.ts';
import {
    applyTournamentTestRequest,
    createTournamentTestCup,
    readTournamentTestMatch,
    startTournamentTestMatch,
    toTournamentTestHeaders
} from './tournament-test-cup.ts';

const TEST_TIMEOUT_MS = 60_000;
const NO_SHOW_GRACE_MS = 5_000;
const SCOPE = { applicationId: 'game', workspaceId: 'default' };
const SLOT = 'semifinal-1';

let server: PGliteTracedRallarServer;
let administrator: AuthSession;

beforeAll(async () => {
    server = await createPGliteTracedRallarServer({
        authentication: { adminClientIds: ['operator'] },
        tournaments: {
            profiles: [{
                scope: SCOPE,
                rulesId: 'native-v1',
                noShowGraceMs: NO_SHOW_GRACE_MS,
                gameLifecycleTopic: 'app:game:tournament-start'
            }]
        }
    });
    administrator = await issueTracedTestSession(server.rallar.runtime, 'operator');
}, TEST_TIMEOUT_MS);

afterAll(async () => {
    await server?.stop();
});

test('goes on after an administrator closed the room of a match: the other player goes through when one withdraws', async () => {
    const cup = await createTournamentTestCup(server, SCOPE);
    const { roomRef } = await startTournamentTestMatch(cup);
    const [alice, bob] = cup.players;

    await closeRoom(roomRef);

    assert.equal((await readTournamentTestMatch(cup, SLOT)).status, 'playing');
    await applyTournamentTestRequest(cup, bob, { type: 'withdraw' });
    const resolution = await waitFor('the settled match', async () => {
        const match = await readTournamentTestMatch(cup, SLOT);
        return match.status === 'complete' ? match.resolution : undefined;
    }, NO_SHOW_GRACE_MS + 20_000);
    assert.equal(resolution?.winnerPrincipalId, alice.clientId);
    assert.equal(resolution?.reason, 'withdrawal');
}, TEST_TIMEOUT_MS);

test('lets the organizer play the match of a closed room again in a new room, or cancel the tournament', async () => {
    const cup = await createTournamentTestCup(server, SCOPE);
    const closed = await startTournamentTestMatch(cup);
    await closeRoom(closed.roomRef);

    const replay = await startTournamentTestMatch(cup);
    assert.notEqual(replay.roomRef.groupId, closed.roomRef.groupId);
    assert.equal((await readTournamentTestMatch(cup, SLOT)).status, 'playing');

    await closeRoom(replay.roomRef);
    await applyTournamentTestRequest(cup, cup.players[0], { type: 'cancel' });
    assert.equal((await readTournamentTestMatch(cup, SLOT)).status, 'cancelled');
}, TEST_TIMEOUT_MS);

async function closeRoom(roomRef: TournamentMatchBinding['roomRef']): Promise<void> {
    const { applicationId, workspaceId, groupId } = roomRef;
    const response = await server.app.request(
        `/api/admin/operations/rooms/apps/${applicationId}/workspaces/${workspaceId}/groups/${groupId}/close/requests/${crypto.randomUUID()}`,
        { method: 'POST', headers: toTournamentTestHeaders(administrator), body: '{}' }
    );
    assert.equal(response.status, 200, await response.clone().text());
    assert.deepEqual(await response.json(), { groupRef: roomRef, alreadyClosed: false });
}
