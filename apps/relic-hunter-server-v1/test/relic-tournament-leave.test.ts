import { afterAll, beforeAll, test } from 'bun:test';
import assert from 'node:assert/strict';

import type { TracedRallarServer } from '@api-v1/test/db/pglite-traced-rallar-test-runtime.ts';
import {
    joinTournamentTestRoom,
    leaveTournamentTestRoom,
    returnToTournamentTestRoom
} from '@api-v1/test/tournaments/tournament-test-cup.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import {
    deliverRoundClock,
    readRoundClock,
    sendRelicRequest,
    startRelicTestServer,
    toSearchPlan,
    waitForRelicPhase,
    withRelicTestMatch
} from './relic-tournament-test-match.ts';

const TEST_TIMEOUT_MS = 180_000;
const ROUND_COUNT = 10;

let server: TracedRallarServer;

beforeAll(async () => {
    server = await startRelicTestServer();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
    await server?.stop();
});

test('lets the other player play on after one has left, and nothing more to the one who left', async () => {
    await withRelicTestMatch(server, async (match) => {
        const [alice, bob] = match.cup.players;
        const planning = await waitForRelicPhase(match, 'planning');
        assert.equal(await leaveTournamentTestRoom(server, bob, match.roomRef), 200);

        const plan = { path: `commands/requests/${crypto.randomUUID()}`, body: toSearchPlan(planning) };
        assert.deepEqual(await sendRelicRequest(match, { ...plan, player: bob }), { status: 403, code: 'active-membership-required' });
        assert.deepEqual(await sendRelicRequest(match, { ...plan, player: alice }), { status: 200, code: null });
        await deliverRoundClock(match, await readRoundClock(match, 'planning'));
        await waitForRelicPhase(match, 'review');

        await returnToTournamentTestRoom(server, bob, match.roomRef);
        await deliverRoundClock(match, await readRoundClock(match, 'review'));
        const next = await waitForRelicPhase(match, 'planning');
        const nextPlan = { player: bob, path: `commands/requests/${crypto.randomUUID()}`, body: toSearchPlan(next) };
        assert.deepEqual(await sendRelicRequest(match, nextPlan), { status: 200, code: null });
    });
}, TEST_TIMEOUT_MS);

test('runs on beside a player who chose to watch and then left, and takes no more commands from them', async () => {
    await withRelicTestMatch(server, async (match) => {
        const { cup: { players: [alice, bob] }, roomRef } = match;
        const planning = await waitForRelicPhase(match, 'planning');
        const toPlan = (player: AuthSession) => ({
            player,
            path: `commands/requests/${crypto.randomUUID()}`,
            body: toSearchPlan(planning)
        });
        await joinTournamentTestRoom(server, bob, { roomRef, participation: 'spectator' });
        assert.deepEqual(await sendRelicRequest(match, toPlan(bob)), { status: 403, code: 'spectator-read-only' });
        assert.equal(await leaveTournamentTestRoom(server, bob, roomRef), 200);
        assert.deepEqual(await sendRelicRequest(match, toPlan(bob)), { status: 403, code: 'active-membership-required' });
        assert.deepEqual(await sendRelicRequest(match, toPlan(alice)), { status: 200, code: null });
    });
}, TEST_TIMEOUT_MS);

test('runs to its tied result with both players gone', async () => {
    await withRelicTestMatch(server, async (match) => {
        const [alice, bob] = match.cup.players;
        await waitForRelicPhase(match, 'planning');
        assert.equal(await leaveTournamentTestRoom(server, bob, match.roomRef), 200);
        // The owner stays the room's member, without a presence.
        assert.equal(await leaveTournamentTestRoom(server, alice, match.roomRef), 403);

        for (let round = 1; round <= ROUND_COUNT; round += 1) {
            await deliverRoundClock(match, await readRoundClock(match, 'planning'));
            await waitForRelicPhase(match, 'review');
            await deliverRoundClock(match, await readRoundClock(match, 'review'));
            await waitForRelicPhase(match, round === ROUND_COUNT ? 'finished' : 'planning');
        }

        const finished = await waitForRelicPhase(match, 'finished');
        assert.deepEqual([...finished.winnerIds].sort(), [alice.clientId, bob.clientId].sort());
        assert.equal(finished.tournament?.status, 'finished');
    });
}, TEST_TIMEOUT_MS);
