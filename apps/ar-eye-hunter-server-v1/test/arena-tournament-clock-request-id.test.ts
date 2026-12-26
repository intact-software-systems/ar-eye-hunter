import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { requireApiAuthSession } from '@api-v1/src/services/request-auth-service.ts';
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
import { EMPTY_INPUT } from '@ar-eye-hunter/arena-player-state.ts';
import { decodeArenaTournamentSnapshot } from '@ar-eye-hunter/arena-tournament-snapshot.ts';
import { ARENA_TOURNAMENT_SNAPSHOT_SENDER } from '@ar-eye-hunter/arena-tournament-stream.ts';
import { decodeArenaTournamentCommand, type ArenaTournamentMutation } from '@ar-eye-hunter/server/arena-tournament-mutation.ts';
import { AR_EYE_TOURNAMENT_DATA_BINDING } from '@ar-eye-hunter/server/arena-tournament-room.ts';
import type { TournamentArenaInput } from '@ar-eye-hunter/tournament-arena.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';

import { registerArenaTournamentRoutes } from '../src/arena-tournament-routes.ts';
import { ARENA_TOURNAMENT_GAME_PROFILE, createArenaTournamentServices } from '../src/create-arena-tournament-services.ts';

const ARENA_CLOCK_TOPIC = 'app:ar-eye:tournament-clock';
const TEST_TIMEOUT_MS = 90_000;
const FIRST_INPUT: TournamentArenaInput = { sequence: 1, yaw: 0, pitch: 0, controls: { ...EMPTY_INPUT, moveX: 1 } };

/** One started match whose arena time the test can hold still while the server and its queues go on. */
interface ArenaTestMatch {
    readonly server: TracedRallarServer;
    readonly cup: TournamentTestCup;
    readonly path: string;
    readonly roomId: string;
    readonly time: ArenaTestTime;
}

interface ArenaTestTime {
    heldAtEpochMs: number | null;
}

interface HeldArenaTick {
    readonly delivery: TournamentTestClock;
    readonly requestId: string;
}

test('ticks the arena on beside a player\'s input of the same id', async () => {
    const time: ArenaTestTime = { heldAtEpochMs: null };
    const server = await startArenaTestServer(time);
    try {
        const cup = await createTournamentTestCup(server, ARENA_TOURNAMENT_GAME_PROFILE.scope);
        const { roomRef } = await startTournamentTestMatch(cup);
        const match = { server, cup, path: `/api/ar-eye/rooms/${roomRef.groupId}/tournament`, roomId: roomRef.groupId, time };
        const [alice, bob] = cup.players;
        await waitForArenaTime(match, Date.now());

        const firstTick = await holdArenaBeforeTick(match);
        const accepted = await sendArenaInput(match, alice, firstTick.requestId);
        assert.equal(accepted.status, 'applied');
        await releaseArenaTick(match, firstTick);

        const secondTick = await holdArenaBeforeTick(match);
        const refused = await sendArenaInput(match, alice, secondTick.requestId);
        assert.equal(refused.reason, 'stale-input');
        const byOtherPlayer = await sendArenaInput(match, bob, firstTick.requestId);
        assert.equal(byOtherPlayer.status, 'applied');
        assert.notEqual(byOtherPlayer.simulatedAtEpochMs, accepted.simulatedAtEpochMs);
        await releaseArenaTick(match, secondTick);

        assert.deepEqual(await sendArenaInput(match, alice, firstTick.requestId), accepted);
        assert.deepEqual(await sendArenaInput(match, alice, secondTick.requestId), refused);
        assert.deepEqual(await sendArenaInput(match, bob, firstTick.requestId), byOtherPlayer);
        await cancelTournamentTestCup(cup, ARENA_TOURNAMENT_GAME_PROFILE.gameLifecycleTopic);
    }
    finally {
        await server.stop();
    }
}, TEST_TIMEOUT_MS);

async function startArenaTestServer(time: ArenaTestTime): Promise<TracedRallarServer> {
    const nowEpochMs = () => time.heldAtEpochMs ?? Date.now();
    const server = await prepareIntegrationRallarServer({
        group: { roomOwnedAppDataBindings: [{ ...AR_EYE_TOURNAMENT_DATA_BINDING }] },
        tournaments: { profiles: [{ ...ARENA_TOURNAMENT_GAME_PROFILE, noShowGraceMs: 600_000 }] }
    });
    const { app, rallar } = server;
    const sessions = rallar.runtime.authSessionRepository;
    rallar.ws.defineTopic({
        topicId: AppTopics.serverRoomSnapshot,
        scope: 'room',
        fanout: 'live-only',
        participation: 'server',
        serverProducerIds: [ARENA_TOURNAMENT_SNAPSHOT_SENDER]
    });
    const services = createArenaTournamentServices({
        database: server.sql,
        groups: rallar.runtime.groupsRepository,
        sessions,
        appInbox: rallar.appInbox,
        ws: rallar.ws,
        registerStop: (stop) => rallar.runtime.backgroundTasks.register(stop),
        outbox: rallar.runtime.outboxQueueReader,
        bindings: [AR_EYE_TOURNAMENT_DATA_BINDING],
        serviceId: 'arena-clock-request-id',
        nowEpochMs
    });
    registerArenaTournamentRoutes(app, {
        ...services,
        nowEpochMs,
        requireSession: (request) => requireApiAuthSession(request, sessions)
    });
    rallar.mountRest(app);
    rallar.start();
    return server;
}

/** Holds the arena's time and waits for the tick that is due only after it. */
async function holdArenaBeforeTick({ server, roomId, time }: ArenaTestMatch): Promise<HeldArenaTick> {
    const heldAtEpochMs = Date.now();
    time.heldAtEpochMs = heldAtEpochMs;
    return await waitFor('the tick after the held time', async () => {
        const delivery = await readTournamentTestClock(server.sql, ARENA_CLOCK_TOPIC, roomId);
        const { capturedAtEpochMs, requestId } = decodeArenaTournamentCommand(JSON.parse(delivery.resource));
        return capturedAtEpochMs > heldAtEpochMs ? { delivery, requestId } : undefined;
    });
}

/** Every tick follows from the one before, so an arena that reaches the present has run the held tick. */
async function releaseArenaTick(match: ArenaTestMatch, { delivery }: HeldArenaTick): Promise<void> {
    match.time.heldAtEpochMs = null;
    const releasedAtEpochMs = Date.now();
    await makeTournamentTestClockClaimable(match.server, delivery);
    await waitForArenaTime(match, releasedAtEpochMs);
}

async function waitForArenaTime({ server, cup, path }: ArenaTestMatch, epochMs: number): Promise<void> {
    await waitFor('the arena to tick on', async () => {
        const response = await server.app.request(path, { headers: toTournamentTestHeaders(cup.players[0]) });
        assert.equal(response.status, 200, await response.clone().text());
        const { state } = decodeArenaTournamentSnapshot(await response.json());
        return state !== null && state.simulatedAtEpochMs >= epochMs ? state : undefined;
    });
}

async function sendArenaInput(
    { server, path }: ArenaTestMatch,
    player: AuthSession,
    requestId: string
): Promise<ArenaTournamentMutation.Result> {
    const response = await server.app.request(`${path}/inputs/requests/${requestId}`, {
        method: 'POST',
        headers: toTournamentTestHeaders(player),
        body: JSON.stringify(FIRST_INPUT)
    });
    assert.equal(response.status, 200, await response.clone().text());
    return await response.json() as ArenaTournamentMutation.Result;
}
