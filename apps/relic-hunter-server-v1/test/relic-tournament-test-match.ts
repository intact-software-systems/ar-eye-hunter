import assert from 'node:assert/strict';

import {
    prepareIntegrationRallarServer,
    type TracedRallarServer
} from '@api-v1/test/db/pglite-traced-rallar-test-runtime.ts';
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
import {
    createRelicGame,
    RELIC_PROTOCOL_VERSION,
    toRelicPlannedRound,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import {
    decodeRelicGameCommand,
    RELIC_ROOM_DATA_BINDING,
    type RelicGameMutationService
} from '@relic-hunters/server/relic-game-mutation-service.ts';
import { RELIC_TOURNAMENT_GAME_PROFILE } from '@relic-hunters/server/relic-tournament.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { TournamentMatchBinding } from '@shared/api/tournaments/tournament-types.ts';

import { createRelicGameServices } from '../src/create-relic-game-services.ts';
import { initRelicGameRoutes } from '../src/relic-game-routes.ts';
import { installRelicHunterGame } from '../src/relic-game-service.ts';

const RELIC_CLOCK_TOPIC = 'app:relic:tournament-clock';

/** One started expedition whose rounds end when the test moves the game's time on. */
export interface RelicTestMatch {
    readonly server: TracedRallarServer;
    readonly cup: TournamentTestCup;
    readonly gameId: string;
    readonly roomRef: TournamentMatchBinding['roomRef'];
}

export interface RelicTestRequest {
    readonly player: AuthSession;
    readonly path: string;
    readonly body: object | null;
}

export interface RelicTestAnswer {
    readonly status: number;
    readonly code: string | null;
}

export interface RelicRoundClock {
    readonly delivery: TournamentTestClock;
    readonly command: RelicGameMutationService.ClockCommand;
}

/** How far the game's time is ahead of the server's. */
const time = { aheadMs: 0 };

export async function withRelicTestMatch(
    server: TracedRallarServer,
    run: (match: RelicTestMatch) => Promise<void>
): Promise<void> {
    time.aheadMs = 0;
    const cup = await createTournamentTestCup(server, RELIC_TOURNAMENT_GAME_PROFILE.scope);
    const { gameId, roomRef } = await startTournamentTestMatch(cup);
    try {
        await run({ server, cup, gameId, roomRef });
    }
    finally {
        await cancelTournamentTestCup(cup, RELIC_TOURNAMENT_GAME_PROFILE.gameLifecycleTopic);
    }
}

export async function startRelicTestServer(): Promise<TracedRallarServer> {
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

export async function waitForRelicPhase(
    { server, cup, gameId }: RelicTestMatch,
    phase: RelicPublicSnapshot['phase']
): Promise<RelicPublicSnapshot> {
    return await waitFor(`the ${phase} phase`, async () => {
        const response = await server.app.request(`/api/relic/games/${gameId}`, {
            headers: toTournamentTestHeaders(cup.players[0])
        });
        if (response.status === 204) {
            return undefined;
        }
        assert.equal(response.status, 200, await response.clone().text());
        const snapshot = await response.json() as RelicPublicSnapshot;
        return snapshot.phase === phase ? snapshot : undefined;
    });
}

export async function readRoundClock(
    { server, gameId }: RelicTestMatch,
    phase: 'planning' | 'review'
): Promise<RelicRoundClock> {
    const delivery = await readTournamentTestClock(server.sql, RELIC_CLOCK_TOPIC, gameId);
    const command = decodeRelicGameCommand(JSON.parse(delivery.resource));
    assert.ok(command.operation === 'tournament-clock');
    assert.equal(command.clock.phase, phase);
    return { delivery, command };
}

export async function deliverRoundClock(
    { server }: RelicTestMatch,
    { delivery, command }: RelicRoundClock
): Promise<void> {
    time.aheadMs = command.clock.dueAtEpochMs - Date.now();
    await makeTournamentTestClockClaimable(server, delivery);
}

export async function sendRelicRequest(
    { server, gameId }: RelicTestMatch,
    { player, path, body }: RelicTestRequest
): Promise<RelicTestAnswer> {
    const response = await server.app.request(`/api/relic/games/${gameId}/${path}`, {
        method: 'POST',
        headers: toTournamentTestHeaders(player),
        ...(body === null ? {} : { body: JSON.stringify(body) })
    });
    const { code } = await response.json() as { readonly code?: string; };
    return { status: response.status, code: code ?? null };
}

export function toSearchPlan(round: RelicPublicSnapshot) {
    return {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        kind: 'submit-action',
        ...toRelicPlannedRound(round),
        action: { kind: 'search' }
    };
}
