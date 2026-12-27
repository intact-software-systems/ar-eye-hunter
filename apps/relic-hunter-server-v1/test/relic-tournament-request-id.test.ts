import { afterAll, beforeAll, test } from 'bun:test';
import assert from 'node:assert/strict';

import { prepareIntegrationRallarServer, type TracedRallarServer } from '@api-v1/test/db/pglite-traced-rallar-test-runtime.ts';
import {
    cancelTournamentTestCup,
    createTournamentTestCup,
    makeTournamentTestClockClaimable,
    readTournamentTestClock,
    startTournamentTestMatch,
    toTournamentTestHeaders,
    type TournamentTestClock,
    type TournamentTestCup
} from '@api-v1/test/tournaments/tournament-test-cup.ts';
import { waitFor } from '@api-v1/test/wait-for.ts';
import { createRelicGame, RELIC_PROTOCOL_VERSION, toRelicPlannedRound, type RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import { RelicGameInboxService } from '@relic-hunters/server/relic-game-inbox-service.ts';
import { decodeRelicGameCommand, RELIC_ROOM_DATA_BINDING, type RelicGameMutationService } from '@relic-hunters/server/relic-game-mutation-service.ts';
import { RELIC_TOURNAMENT_GAME_PROFILE } from '@relic-hunters/server/relic-tournament.ts';
import type { AuthSession } from '@shared/api/api-config.ts';

import { createRelicGameServices } from '../src/create-relic-game-services.ts';
import { initRelicGameRoutes } from '../src/relic-game-routes.ts';
import { installRelicHunterGame } from '../src/relic-game-service.ts';

const RELIC_CLOCK_TOPIC = 'app:relic:tournament-clock';
const TEST_TIMEOUT_MS = 90_000;

/** One started expedition whose rounds end when the test moves the game's time on. */
interface RelicTestMatch {
    readonly server: TracedRallarServer;
    readonly cup: TournamentTestCup;
    readonly gameId: string;
}

interface RelicTestRequest {
    readonly player: AuthSession;
    readonly path: string;
    readonly body: object | null;
}

interface RelicTestAnswer {
    readonly status: number;
    readonly code: string | null;
}

interface RelicRoundClock {
    readonly delivery: TournamentTestClock;
    readonly command: RelicGameMutationService.ClockCommand;
}

const SETTINGS_REFUSAL: RelicTestAnswer = { status: 409, code: 'tournament-settings-frozen' };
/** Only the room's owner may ask for a reset at all, so the other player's answer is not the owner's. */
const ROLE_REFUSAL: RelicTestAnswer = { status: 403, code: 'forbidden-role' };
const ACCEPTED: RelicTestAnswer = { status: 200, code: null };

/** How far the game's time is ahead of the server's. */
const time = { aheadMs: 0 };

/** One PostgreSQL topology stream belongs to one process, so the tests of this file share one server. */
let server: TracedRallarServer;

beforeAll(async () => {
    server = await startRelicTestServer();
}, TEST_TIMEOUT_MS);

afterAll(async () => {
    await server?.stop();
});

test('ends each phase at its deadline beside a player\'s request of the same id', async () => {
    await withRelicTestMatch(async (match) => {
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
    await withRelicTestMatch(async (match) => {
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
    await withRelicTestMatch(async (match) => {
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

async function withRelicTestMatch(run: (match: RelicTestMatch) => Promise<void>): Promise<void> {
    time.aheadMs = 0;
    const cup = await createTournamentTestCup(server, RELIC_TOURNAMENT_GAME_PROFILE.scope);
    const { gameId } = await startTournamentTestMatch(cup);
    try {
        await run({ server, cup, gameId });
    }
    finally {
        await cancelTournamentTestCup(cup, RELIC_TOURNAMENT_GAME_PROFILE.gameLifecycleTopic);
    }
}

async function startRelicTestServer(): Promise<TracedRallarServer> {
    const nowEpochMs = () => Date.now() + time.aheadMs;
    const server = await prepareIntegrationRallarServer({
        group: { roomOwnedAppDataBindings: [{ ...RELIC_ROOM_DATA_BINDING }] },
        tournaments: { profiles: [{ ...RELIC_TOURNAMENT_GAME_PROFILE, noShowGraceMs: 600_000 }] }
    });
    const { app, rallar } = server;
    const sessions = rallar.runtime.authSessionRepository;
    const groups = rallar.runtime.groupsRepository;
    const services = createRelicGameServices({
        database: server.sql,
        groups,
        sessions,
        appInbox: rallar.appInbox,
        outbox: rallar.runtime.outboxQueueReader,
        roomOwnedAppDataBindings: [RELIC_ROOM_DATA_BINDING],
        serviceId: 'relic-request-id',
        wsRuntimeName: rallar.ws.serverPeerId,
        nowEpochMs,
        timing: () => {}
    });
    const relicGame = installRelicHunterGame(rallar, {
        mode: 'group-policy',
        inbox: services.relicGameInboxService,
        mutations: services.relicGameMutations,
        createInitialState: async (gameId) => createRelicGame(gameId, gameId, nowEpochMs()),
        readSession: (sessionId) => sessions.findBySessionId(sessionId)
    });
    initRelicGameRoutes(app, { relicGame, sessions, groups, nowEpochMs });
    rallar.mountRest(app);
    rallar.start();
    return server;
}

async function waitForRelicPhase({ server, cup, gameId }: RelicTestMatch, phase: RelicPublicSnapshot['phase']): Promise<RelicPublicSnapshot> {
    return await waitFor(`the ${phase} phase`, async () => {
        const response = await server.app.request(`/api/relic/games/${gameId}`, { headers: toTournamentTestHeaders(cup.players[0]) });
        if (response.status === 204) {
            return undefined;
        }
        assert.equal(response.status, 200, await response.clone().text());
        const snapshot = await response.json() as RelicPublicSnapshot;
        return snapshot.phase === phase ? snapshot : undefined;
    });
}

async function readRoundClock({ server, gameId }: RelicTestMatch, phase: 'planning' | 'review'): Promise<RelicRoundClock> {
    const delivery = await readTournamentTestClock(server.sql, RELIC_CLOCK_TOPIC, gameId);
    const command = decodeRelicGameCommand(JSON.parse(delivery.resource));
    assert.ok(command.operation === 'tournament-clock');
    assert.equal(command.clock.phase, phase);
    return { delivery, command };
}

async function deliverRoundClock({ server }: RelicTestMatch, { delivery, command }: RelicRoundClock): Promise<void> {
    time.aheadMs = command.clock.dueAtEpochMs - Date.now();
    await makeTournamentTestClockClaimable(server, delivery);
}

async function sendRelicRequest({ server, gameId }: RelicTestMatch, { player, path, body }: RelicTestRequest): Promise<RelicTestAnswer> {
    const response = await server.app.request(`/api/relic/games/${gameId}/${path}`, {
        method: 'POST',
        headers: toTournamentTestHeaders(player),
        ...(body === null ? {} : { body: JSON.stringify(body) })
    });
    const { code } = await response.json() as { readonly code?: string; };
    return { status: response.status, code: code ?? null };
}

function toSearchPlan(round: RelicPublicSnapshot) {
    return { protocolVersion: RELIC_PROTOCOL_VERSION, kind: 'submit-action', ...toRelicPlannedRound(round), action: { kind: 'search' } };
}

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
