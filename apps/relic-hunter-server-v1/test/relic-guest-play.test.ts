import { test } from 'bun:test';
import type { Hono } from 'hono';
import assert from 'node:assert/strict';

import {
    createRelicGame,
    RELIC_PROTOCOL_VERSION,
    toRelicRoomGroupRef,
    toRelicRoundTrackKey,
    type RelicCommand,
    type RelicPublicSnapshot
} from '@relic-hunters/mod.ts';
import { toBookingGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';

import { withPGliteSql } from '@api-v1/test/db/pglite-auth-test-harness.ts';
import { createTracedApiTestApp } from '@api-v1/test/services/create-traced-api-test-app.ts';
import { initRelicGameRoutes } from '../src/relic-game-routes.ts';
import { installRelicHunterGame } from '../src/relic-game-service.ts';
import {
    createRelicGuestTestStack,
    drainRelicTestInbox,
    RELIC_TEST_GAME_ID,
    type RelicGuestTestStack,
    type RelicTestGuest
} from './relic-game-test-runtime.ts';

type RelicTestMove = RelicCommand extends infer Command ? Command extends RelicCommand ? Omit<Command, 'protocolVersion' | 'gameId' | 'username'> : never :
    never;

interface RelicGuestTestRequest {
    readonly player: RelicTestGuest;
    readonly path: string;
    readonly body: object | null;
}

interface RelicGuestTestGame {
    readonly stack: RelicGuestTestStack;
    readonly post: (request: RelicGuestTestRequest) => Promise<Response>;
    readonly read: (player: RelicTestGuest) => Promise<Response>;
    readonly play: (player: RelicTestGuest, requestId: string, move: RelicTestMove) => Promise<RelicPublicSnapshot>;
}

test('a booked guest joins an expedition, plays a round through and leaves', async () => {
    await withRelicGuestGame(async ({ stack, post, read, play }) => {
        const { guest, owner } = stack;
        assert.equal((await read(guest)).status, 204);
        const initialized = await post({ player: guest, path: 'initialize/requests/guest-initialize', body: null });
        assert.equal(initialized.status, 200);

        const joined = await play(guest, 'guest-join', { kind: 'join-expedition' });
        assert.deepEqual(joined.players.map(({ playerId, username }) => ({ playerId, username })), [
            { playerId: guest.sessionId, username: 'Guest 1' }
        ]);
        assert.equal(joined.adminPlayerId, guest.sessionId);
        const room = await stack.groups.readSnapshot(toRelicRoomGroupRef(RELIC_TEST_GAME_ID));
        assert.equal(room?.members.find(({ principalId }) => principalId === guest.clientId)?.role, 'member');
        await play(owner, 'owner-join', { kind: 'join-expedition' });

        const started = await play(guest, 'guest-start', { kind: 'start-expedition' });
        assert.equal(started.phase, 'planning');
        const plan = {
            kind: 'submit-action',
            plannedGameId: toRelicRoundTrackKey(started),
            round: started.round,
            action: { kind: 'search' }
        } as const;
        const planned = await play(guest, 'guest-plan', plan);
        assert.equal(planned.phase, 'planning');
        assert.deepEqual(planned.submittedPlayerIds, [guest.sessionId]);
        const revealed = await play(owner, 'owner-plan', plan);
        assert.equal(revealed.phase, 'review');
        const nextRound = await play(guest, 'guest-continue', { kind: 'continue-review' });
        assert.equal(nextRound.phase, 'planning');
        assert.equal(nextRound.round, started.round + 1);

        const left = await play(guest, 'guest-leave', { kind: 'leave-expedition' });
        assert.deepEqual(left.players.map(({ playerId }) => playerId), [owner.sessionId]);
        assert.equal(left.adminPlayerId, owner.sessionId);
        assert.equal((await read(guest)).status, 200);
    });
});

test('a guest cannot reset the expedition', async () => {
    await withRelicGuestGame(async ({ stack, post }) => {
        const response = await post({ player: stack.guest, path: 'reset/requests/guest-reset', body: null });
        assert.equal(response.status, 403);
        assert.equal((await response.json() as { code: string; }).code, 'guest-reset-refused');
    });
});

test('a guest seat opens only its own room and closes when the seat is taken away', async () => {
    await withRelicGuestGame(async ({ stack, post, read }) => {
        const elsewhere = await toBookingGuestCredential(toRelicRoomGroupRef('another-expedition'), 'a'.repeat(64));
        const foreign = await read(elsewhere);
        assert.equal(foreign.status, 403);
        assert.deepEqual(await foreign.json(), { error: 'Guest credential belongs to a different room.' });

        await stack.removeGuest();
        const ended = { error: 'Guest access to this room has ended.' };
        const readAfterRemoval = await read(stack.guest);
        assert.equal(readAfterRemoval.status, 403);
        assert.deepEqual(await readAfterRemoval.json(), ended);
        const joinAfterRemoval = await post({
            player: stack.guest,
            path: 'commands/requests/late-join',
            body: { protocolVersion: RELIC_PROTOCOL_VERSION, kind: 'join-expedition' }
        });
        assert.equal(joinAfterRemoval.status, 403);
        assert.deepEqual(await joinAfterRemoval.json(), ended);
    });
});

test('every route answers 401 to a token that opens nothing', async () => {
    await withRelicGuestGame(async ({ stack, post, read }) => {
        const command = { protocolVersion: RELIC_PROTOCOL_VERSION, kind: 'join-expedition' };
        for (const accessToken of ['unknown-token', 'guest.v1.malformed']) {
            const player = { ...stack.guest, accessToken };
            const answers = [
                await read(player),
                await post({ player, path: 'initialize/requests/refused-initialize', body: null }),
                await post({ player, path: 'commands/requests/refused-join', body: command }),
                await post({ player, path: 'reset/requests/refused-reset', body: null })
            ];
            assert.deepEqual(answers.map(({ status }) => status), [401, 401, 401, 401], accessToken);
        }
        assert.equal((await read(stack.owner)).status, 204);
    });
});

async function withRelicGuestGame(run: (game: RelicGuestTestGame) => Promise<void>): Promise<void> {
    await withPGliteSql(async (database) => {
        const stack = await createRelicGuestTestStack(database);
        const app = createRelicGuestTestApp(stack);
        const game = `/api/relic/games/${RELIC_TEST_GAME_ID}`;
        const post = async ({ player, path, body }: RelicGuestTestRequest) =>
            await drainRelicTestInbox(
                stack.reader,
                Promise.resolve(app.request(`${game}/${path}`, {
                    method: 'POST',
                    headers: toRelicTestHeaders(player),
                    ...(body === null ? {} : { body: JSON.stringify(body) })
                }))
            );
        await run({
            stack,
            post,
            read: async (player) => await app.request(game, { headers: toRelicTestHeaders(player) }),
            play: async (player, requestId, move) => {
                const response = await post({
                    player,
                    path: `commands/requests/${requestId}`,
                    body: { protocolVersion: RELIC_PROTOCOL_VERSION, ...move }
                });
                assert.equal(response.status, 200, `${requestId}: ${await response.clone().text()}`);
                return await response.json() as RelicPublicSnapshot;
            }
        });
    });
}

function createRelicGuestTestApp(stack: RelicGuestTestStack): Hono {
    const relicGame = installRelicHunterGame({
        ws: { serverPeerId: 'default-qbox-server', defineTopic: () => {}, on: () => {} }
    }, {
        mode: 'group-policy',
        inbox: stack.services.relicGameInboxService,
        mutations: stack.services.relicGameMutations,
        createInitialState: async (gameId) => createRelicGame(gameId, gameId, Date.now()),
        readSession: (sessionId) => stack.sessions.findBySessionId(sessionId)
    });
    return initRelicGameRoutes(createTracedApiTestApp(), {
        relicGame,
        sessions: stack.sessions,
        groups: stack.groups,
        nowEpochMs: Date.now
    });
}

function toRelicTestHeaders(player: RelicTestGuest): Record<string, string> {
    return {
        authorization: `Bearer ${player.accessToken}`,
        'x-client-id': player.clientId,
        'content-type': 'application/json'
    };
}
