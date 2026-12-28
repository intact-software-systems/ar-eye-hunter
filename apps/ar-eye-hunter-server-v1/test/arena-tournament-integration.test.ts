import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { preparePGliteTracedRallarServer } from '@api-v1/test/db/pglite-traced-rallar-test-runtime.ts';
import {
    applyTournamentTestRequest,
    createTournamentTestCup,
    startTournamentTestMatch,
    toTournamentTestHeaders
} from '@api-v1/test/tournaments/tournament-test-cup.ts';
import { waitFor } from '@api-v1/test/wait-for.ts';
import { decodeArenaTournamentSnapshot, type ArenaTournamentSnapshot } from '@ar-eye-hunter/arena-tournament-snapshot.ts';

import { ARENA_TOURNAMENT_GAME_PROFILE } from '../src/create-arena-tournament-services.ts';
import { ARENA_TEST_CONFIGURATION, startArenaTestServer } from './arena-tournament-test-server.ts';

/** The database and server start alone take about 2 s, and the whole test up to 5.7 s against Bun's default limit of 5 s. */
const TEST_TIMEOUT_MS = 30_000;

test('committed bracket start reaches the native arena through the embedded durable worker', async () => {
    const server = await preparePGliteTracedRallarServer(ARENA_TEST_CONFIGURATION);
    const published: ArenaTournamentSnapshot[] = [];
    startArenaTestServer(server, { nowEpochMs: Date.now, onSnapshotPublished: (snapshot) => published.push(snapshot) });
    try {
        const cup = await createTournamentTestCup(server, ARENA_TOURNAMENT_GAME_PROFILE.scope);
        const { players } = cup;
        const binding = await startTournamentTestMatch(cup);
        const arenaPath = `/api/ar-eye/rooms/${binding.roomRef.groupId}/tournament`;
        const arena = await waitFor('native tournament arena', async () => {
            const response = await server.app.request(arenaPath, { headers: toTournamentTestHeaders(players[0]) });
            assert.equal(response.status, 200, await response.clone().text());
            const value = await response.json();
            if (value === null) {
                return undefined;
            }
            const snapshot = decodeArenaTournamentSnapshot(value);
            return snapshot.state === null ? undefined : snapshot;
        });
        assert.deepEqual(arena.binding, binding);
        assert.equal(arena.state!.arena.match?.status, 'active');
        assert.equal((await server.app.request(arenaPath, { headers: toTournamentTestHeaders(players[2]) })).status, 403);
        await applyTournamentTestRequest(cup, players[0], { type: 'cancel' });
        const terminal = await waitFor('durable native cancellation', async () => published.find((frame) => frame.status === 'cancelled'));
        assert.deepEqual(terminal.binding, binding);
        assert.ok(terminal.attemptRevision > arena.attemptRevision);
    }
    finally {
        await server.stop();
    }
}, TEST_TIMEOUT_MS);
