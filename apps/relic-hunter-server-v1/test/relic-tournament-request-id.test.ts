import { afterAll, beforeAll, test } from 'bun:test';
import assert from 'node:assert/strict';

import type { TracedRallarServer } from '@api-v1/test/db/pglite-traced-rallar-test-runtime.ts';
import { RelicGameInboxService } from '@relic-hunters/server/relic-game-inbox-service.ts';

import {
    deliverRoundClock,
    readRoundClock,
    sendRelicRequest,
    startRelicTestServer,
    toSearchPlan,
    waitForRelicPhase,
    withRelicTestMatch,
    type RelicTestAnswer,
    type RelicTestMatch
} from './relic-tournament-test-match.ts';

const TEST_TIMEOUT_MS = 90_000;

const SETTINGS_REFUSAL: RelicTestAnswer = { status: 409, code: 'tournament-settings-frozen' };
/** Only the room's owner may ask for a reset at all, so the other player's answer is not the owner's. */
const ROLE_REFUSAL: RelicTestAnswer = { status: 403, code: 'forbidden-role' };
const ACCEPTED: RelicTestAnswer = { status: 200, code: null };

/** One PostgreSQL topology stream belongs to one process, so the tests of this file share one server. */
let server: TracedRallarServer;

beforeAll(async () => {
    server = await startRelicTestServer();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
    await server?.stop();
});

test('ends each phase at its deadline beside a player\'s request of the same id', async () => {
    await withRelicTestMatch(server, async (match) => {
        const [alice, bob] = match.cup.players;
        const planning = await waitForRelicPhase(match, 'planning');
        const planningClock = await readRoundClock(match, 'planning');
        const plan = {
            player: alice,
            path: `commands/requests/${planningClock.command.requestId}`,
            body: toSearchPlan(planning)
        };
        assert.deepEqual(await sendRelicRequest(match, plan), ACCEPTED);
        await deliverRoundClock(match, planningClock);
        await waitForRelicPhase(match, 'review');

        const reviewClock = await readRoundClock(match, 'review');
        const reset = { player: alice, path: `reset/requests/${reviewClock.command.requestId}`, body: null };
        assert.deepEqual(await sendRelicRequest(match, reset), SETTINGS_REFUSAL);
        await deliverRoundClock(match, reviewClock);
        assert.equal((await waitForRelicPhase(match, 'planning')).round, planning.round + 1);

        // The first round is over, so only the first answer to its plan is still an acceptance.
        assert.deepEqual(await sendRelicRequest(match, plan), ACCEPTED);
        assert.deepEqual(await sendRelicRequest(match, reset), SETTINGS_REFUSAL);
        assert.deepEqual(
            await sendRelicRequest(match, { player: bob, path: `reset/requests/${planningClock.command.requestId}`, body: null }),
            ROLE_REFUSAL
        );
    });
}, TEST_TIMEOUT_MS);

test('takes the player of a request from the checked login', async () => {
    await withRelicTestMatch(server, async (match) => {
        const [alice, bob] = match.cup.players;
        const planning = await waitForRelicPhase(match, 'planning');
        const plan = toSearchPlan(planning);
        const actorOfBob = { clientId: bob.clientId, sessionId: bob.sessionId, issuedAtEpochMs: Date.now() };

        const mixedLogin = crypto.randomUUID();
        const mixed = { ...alice, clientId: bob.clientId };
        for (const request of [{ path: 'commands', body: plan }, { path: 'reset', body: null }]) {
            const answer = await sendRelicRequest(match, { player: mixed, path: `${request.path}/requests/${mixedLogin}`, body: request.body });
            assert.equal(answer.status, 401);
        }
        assert.deepEqual(await readStoredCommands(match, mixedLogin), []);

        const actorInPlan = crypto.randomUUID();
        const undecodable = { player: alice, path: `commands/requests/${actorInPlan}`, body: { ...plan, actor: actorOfBob } };
        assert.equal((await sendRelicRequest(match, undecodable)).status, 400);
        assert.deepEqual(await readStoredCommands(match, actorInPlan), []);

        const shared = crypto.randomUUID();
        const named = { player: alice, path: `commands/requests/${shared}`, body: { ...plan, username: bob.username } };
        assert.deepEqual(await sendRelicRequest(match, named), ACCEPTED);
        assert.deepEqual((await waitForRelicPhase(match, 'planning')).submittedPlayerIds, [alice.clientId]);
        const byBob = { player: bob, path: `reset/requests/${shared}`, body: null };
        assert.deepEqual(await sendRelicRequest(match, byBob), ROLE_REFUSAL);
        assert.deepEqual(await readStoredCommands(match, shared), [
            { principalId: alice.clientId, sessionId: alice.sessionId, username: alice.username },
            { principalId: bob.clientId, sessionId: bob.sessionId, username: null }
        ]);

        const actorInReset = crypto.randomUUID();
        const reset = { player: alice, path: `reset/requests/${actorInReset}`, body: { username: bob.username, actor: actorOfBob } };
        assert.deepEqual(await sendRelicRequest(match, reset), SETTINGS_REFUSAL);
        assert.deepEqual(await readStoredCommands(match, actorInReset), [
            { principalId: alice.clientId, sessionId: alice.sessionId, username: null }
        ]);
    });
}, TEST_TIMEOUT_MS);

test('admits a request id of up to 128 characters and refuses a longer one before it stores anything', async () => {
    await withRelicTestMatch(server, async (match) => {
        const [alice] = match.cup.players;
        await waitForRelicPhase(match, 'planning');
        const longest = crypto.randomUUID().padEnd(128, 'a');
        const tooLong = crypto.randomUUID().padEnd(129, 'a');
        const reset = (requestId: string) => ({ player: alice, path: `reset/requests/${requestId}`, body: null });

        assert.deepEqual(await sendRelicRequest(match, reset(longest)), SETTINGS_REFUSAL);
        assert.equal((await sendRelicRequest(match, reset(tooLong))).status, 400);

        assert.equal((await readStoredCommands(match, longest)).length, 1);
        assert.deepEqual(await readStoredCommands(match, tooLong), []);
    });
}, TEST_TIMEOUT_MS);

/** Who each AppInbox command of this request id belongs to, in the order of admission. */
async function readStoredCommands({ server }: RelicTestMatch, requestId: string) {
    const rows = await server.sql<{ principalId: string; sessionId: string; username: string | null; }[]>`
        select command #>> '{actor,clientId}' as "principalId", command #>> '{actor,sessionId}' as "sessionId",
               command #>> '{move,username}' as username
        from (
            select ri_row_id, (ri_resource::jsonb #>> '{payload,resource}')::jsonb #> '{data}' as command
            from resource_inbox where ri_topic_id = ${RelicGameInboxService.operation} and ri_resource like ${`%${requestId}%`}
        ) as stored
        order by ri_row_id
    `;
    return [...rows];
}
