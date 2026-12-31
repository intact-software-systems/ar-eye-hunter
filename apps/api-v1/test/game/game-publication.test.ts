import { spyOn, test } from 'bun:test';
import assert from 'node:assert/strict';

import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import { clientStatePrincipalStorageKey } from '@shared-server/rallar-system/client-state/persistence/client-state-principal-storage-key.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { computeRuntimeStateObservations } from '@shared-server/runtime-state/observation/runtime-state-observation.ts';
import { PSqlRuntimeStateRepository } from '@shared-server/runtime-state/postgres/p-sql-runtime-state-repository.ts';
import {
    runGamePublicationScenario,
    withdrawGamePublication,
    type GamePublicationScenario
} from '@shared-test/black-box-runner/http/game-publication-scenario.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { createClientSnapshotFixture, createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';
import { registerGamePublicationRoutes } from '../../src/game/register-game-publication-routes.ts';
import { preparePGliteTracedRallarServer, type TracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };
const ref = { ...scope, groupId: 'private-room' };
const view = { trick: [], scores: [1, 2] };

test('rechecks the signed-in viewer, all blocks and the publication revision for standalone game reads', async () => {
    const server = await preparePGliteTracedRallarServer({});
    try {
        const runtime = new PSqlRuntimeStateRepository(server.sql);
        const scenario = await startGame(server, runtime);
        // Lose the first consent's group fence after reading its authority. Only fresh delivery can win.
        const readBatch = runtime.readRuntimeStateBatch.bind(runtime);
        const audience = spyOn(runtime, 'readRuntimeStateBatch');
        audience.mockImplementationOnce(async (selectors) => {
            const result = await readBatch(selectors);
            const key = groupStateGroupStorageKey(ref);
            const previous = await runtime.findEntry('group-state:groups', key);
            assert.ok(previous);
            await runtime.upsert({ namespace: 'group-state:groups', key, value: previous.value, expireAtTimestamp: previous.expireAtTimestamp });
            return result;
        });
        const display = await runGamePublicationScenario(scenario);
        assert.deepEqual(display.view, { view });
        const { viewer, request } = scenario;
        const headers = { 'x-client-id': viewer.clientId, authorization: 'Bearer ' + viewer.accessToken };
        const listing = () => request(scenario.gamePath + '/publications', { headers });
        const read = () => request(display.url + '/exhibition', { headers });
        await seedFinishedMatches(runtime);
        const current = await (await listing()).json();
        assert.deepEqual(current.publications.map((row: { id: string; }) => row.id), [display.url.split('/').at(-1)]);
        audience.mockImplementationOnce(async (selectors) => {
            const result = await readBatch(selectors);
            await runtime.upsert({
                namespace: 'friends:profiles',
                key: 'principal=alice',
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                value: JSON.stringify({ principalId: 'alice', shareOnline: false, contacts: [{ principalId: 'viewer', status: 'blocked' }], invitations: [] })
            });
            return result;
        });
        assert.equal((await read()).status, 403);
        await runtime.deleteByKey('friends:profiles', 'principal=alice');
        audience.mockRestore();
        const principalKey = clientStatePrincipalStorageKey({ ...scope, principalId: 'viewer' });
        const principal = await runtime.findEntry('client-state:principals', principalKey);
        assert.ok(principal);
        await runtime.deleteByKey('client-state:principals', principalKey);
        assert.deepEqual(await (await listing()).json(), { publications: [] });
        assert.equal((await read()).status, 403);
        await runtime.upsert({
            namespace: 'client-state:principals',
            key: principalKey,
            expireAtTimestamp: principal.expireAtTimestamp,
            value: principal.value
        });
        for (const [principalId, target] of [['viewer', 'alice'], ['alice', 'viewer'], ['alice', 'bob']]) {
            await runtime.upsert({
                namespace: 'friends:profiles',
                key: 'principal=' + principalId,
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                value: JSON.stringify({ principalId, shareOnline: false, contacts: [{ principalId: target, status: 'blocked' }], invitations: [] })
            });
            assert.deepEqual(await (await listing()).json(), { publications: [] });
            assert.equal((await read()).status, 403);
            await runtime.deleteByKey('friends:profiles', 'principal=' + principalId);
        }
        const issued = await server.rallar.runtime.authSessionRepository.findByAccessToken(scenario.firstAccount.accessToken);
        assert.ok(issued);
        await server.rallar.runtime.authSessionRepository.deleteSession(issued);
        assert.equal((await read()).status, 200);
        await withdrawGamePublication(scenario, display.url);
        const rows = await server.sql<{ count: number; }[]>`select count(*)::int as count from resource_inbox where ri_resource::text like ${
            '%' + scenario.firstAccount.accessToken + '%'
        }`;
        assert.equal(rows[0].count, 0);
    }
    finally {
        await server.stop();
    }
}, 30000);

// Finished games can retain approval rows until the room expires. They sort before the live game.
async function seedFinishedMatches(runtime: PSqlRuntimeStateRepository) {
    const namespace = 'game:publications';
    const source = await runtime.findEntry(namespace, groupStateGroupStorageKey(ref));
    assert.ok(source);
    const record = JSON.parse(source.value);
    for (let index = 0; index < 24; index++) {
        const key = groupStateGroupStorageKey({ ...scope, groupId: 'finished-' + index });
        const value = JSON.stringify({ ...record, key, id: crypto.randomUUID() });
        await runtime.upsert({ namespace, key, value, expireAtTimestamp: source.expireAtTimestamp });
    }
}

async function startGame(server: TracedRallarServer, runtime: PSqlRuntimeStateRepository): Promise<GamePublicationScenario> {
    const host = await toRoomGuestCredential(ref, '1'.repeat(64));
    const player = await toRoomGuestCredential(ref, '2'.repeat(64));
    const game = await createGame(runtime, [host, player]);
    const auth = server.rallar.runtime.authSessionRepository;
    const accounts = ['alice', 'bob', 'viewer'].map((clientId) => ({
        clientId,
        username: clientId,
        sessionId: crypto.randomUUID(),
        accessToken: crypto.randomUUID(),
        issuedAtEpochMs: Date.now() - 100,
        expiresAtEpochMs: Date.now() + 60000
    }));
    for (const account of accounts) {
        await auth.putSession(account);
        const { principal } = createClientSnapshotFixture({ ...scope, principalId: account.clientId });
        await runtime.upsert({
            namespace: 'client-state:principals',
            key: clientStatePrincipalStorageKey(principal),
            value: JSON.stringify(principal),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
    }
    registerGamePublicationRoutes(server.app, {
        game,
        auth,
        scope,
        runtime,
        database: server.sql,
        appInbox: server.rallar.appInbox,
        staticAccounts: new Set(accounts.map((account) => account.clientId)),
        now: Date.now,
        createId: () => crypto.randomUUID()
    });
    server.rallar.mountRest(server.app);
    server.rallar.start();
    return {
        host,
        player,
        firstAccount: accounts[0],
        secondAccount: accounts[1],
        viewer: accounts[2],
        gamePath: '/api/games/game/default',
        room: ref.groupId,
        request: async (path, init) => await server.app.request(path, init)
    };
}

async function createGame(runtime: PSqlRuntimeStateRepository, players: readonly { clientId: string; sessionId: string; }[]) {
    const original = createGroupSnapshotFixture({ ...ref, sessionIds: players.map((row) => row.clientId) });
    const deadline = Date.now() + 60000;
    const group = { ...original.group, temporaryPlayerRoom: true as const, expiresAtEpochMs: deadline };
    const snapshot = {
        ...original,
        group,
        members: original.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: deadline } })),
        activeSessions: original.activeSessions.map((row, index) => ({ ...row, sessionId: players[index].sessionId, expiresAtEpochMs: deadline }))
    };
    const projection = { matchId: 'private-match', started: 1, sessionIds: players.map((row) => row.sessionId), view };
    const namespace = 'group-state:groups';
    const key = groupStateGroupStorageKey(ref);
    await runtime.upsert({ namespace, key, value: JSON.stringify(group), expireAtTimestamp: deadline });
    return {
        async readPublication(room: typeof ref) {
            if (room.groupId !== ref.groupId) {
                return null;
            }
            const entry = await runtime.findEntry(namespace, key);
            assert.ok(entry);
            const guard = {
                namespace,
                key,
                value: entry.value,
                expectedRevision: entry.revision,
                expireAtIso: new Date(deadline).toISOString(),
                observations: computeRuntimeStateObservations([])
            };
            return { projection, snapshot, now: Date.now(), deadline, guard, observations: [{ namespace, key, entry }] };
        }
    };
}
