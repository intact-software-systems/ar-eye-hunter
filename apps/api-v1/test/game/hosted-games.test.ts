import { describe, expect, it } from 'bun:test';

import { publicOrigins } from '../../../../scripts/public-apps/public-root.ts';
import { beaconScope } from '../../../rallar-party/beacon-protocol.ts';
import { readHostedApi } from '../../src/game/read-hosted-api.ts';
import { createApiProcessConfigurationInput } from '../../src/runtime/create-api-process-configuration-input.ts';
import { REPLICA_LINK_ENVIRONMENT } from '../configuration/api-v1-configuration-test-fixture.ts';
import { preparePGliteTracedRallarServer } from '../db/pglite-traced-rallar-test-runtime.ts';

const input = createApiProcessConfigurationInput();
const workers = ['rallar-table', 'rallar-game-night', 'rallar-cards', 'rallar-party'];
const environment = {
    ...REPLICA_LINK_ENVIRONMENT,
    RALLAR_API_CONFIGURATION_PROFILE: 'prod',
    RALLAR_ICE_MODE: 'local',
    RALLAR_API_REPLICA_COUNT: '3',
    RALLAR_AUTH_CREDENTIAL_SECRET: crypto.randomUUID(),
    RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: crypto.randomUUID(),
    RALLAR_BLACK_BOX_OPERATOR_CLIENT_IDS: 'test-operator',
    DATABASE_URL: 'postgres://test:test@127.0.0.1:5432/test',
    CORS_ORIGINS: workers.flatMap(publicOrigins).join(',')
};

function read(overrides: Record<string, string> = {}) {
    return readHostedApi({ ...input, environment: { ...environment, ...overrides } });
}

describe('private games on the controller API', () => {
    it('keeps existing applications and hosts all private games on the production API', async () => {
        const { configuration, games } = await read();
        const group = configuration.group;
        expect(configuration.database.mode).toBe('postgres');
        expect(configuration.stateApi.strictReadAuthorization).toBe(true);
        expect(group.temporaryRoomPoliciesByApplication.dropworks).toBeDefined();
        expect(group.temporaryRoomPoliciesByApplication['grumpy-town']).toBeDefined();
        expect(group.guestEventPoliciesByApplication['pickup-event']).toBeDefined();
        const stores = ['beacon-dash', 'checkers', 'crazy-eights', 'hearts', 'sketch', 'trivia'];
        expect(games.map((game) => game.binding.storeName).sort()).toEqual(stores);
        expect(group.roomOwnedAppDataBindings.map((binding) => binding.storeName).sort()).toEqual(stores);
        for (
            const [application, capacity] of [
                ['rallar-cards', 4],
                ['rallar-cards-eights', 4],
                ['rallar-party', 6],
                ['rallar-party-sketch', 2],
                [beaconScope.applicationId, 6]
            ] as const
        ) {
            expect(group.temporaryRoomPoliciesByApplication[application]).toMatchObject({
                workspaceId: 'default',
                defaultCapacity: capacity,
                maximumCapacity: capacity,
                spectatorCapacity: 1
            });
        }
        const event = group.guestEventPoliciesByApplication['rallar-game-night'];
        const returnUrl = 'https://gamenight.rallar.app/';
        expect(event.courtDestinations).toMatchObject([
            {
                activity: 'checkers',
                launchUrl: 'https://table.rallar.app/checkers-court',
                returnUrl,
                capacity: 2
            },
            {
                activity: 'hearts',
                launchUrl: 'https://cards.rallar.app/',
                returnUrl,
                capacity: 4
            },
            {
                activity: 'trivia',
                launchUrl: 'https://party.rallar.app/',
                returnUrl,
                capacity: 6,
                minimumPlayers: 2
            },
            ...['en', 'nb', 'ja-romaji', 'ja-kana'].map((course) => ({
                activity: 'beacon-dash-' + course,
                launchUrl: 'https://party.rallar.app/beacon-dash',
                returnUrl,
                capacity: 6,
                minimumPlayers: 2,
                storeName: 'beacon-dash',
                destination: beaconScope
            }))
        ]);
        expect(event.courtDestinations?.map((court) => court.minimumPlayers)).toEqual([undefined, undefined, 2, 2, 2, 2, 2]);
    });

    it('leaves local API processes with their own application policies', async () => {
        const { games } = await readHostedApi({ ...input, environment: { RALLAR_AUTH_CREDENTIAL_SECRET: crypto.randomUUID() } });
        expect(games).toHaveLength(0);
    });

    it('refuses incompatible private game configuration before opening a database', async () => {
        await expect(read({ RALLAR_STATE_STRICT_READ_AUTH: 'false' })).rejects.toThrow('strict state reads');
        const origins = workers.flatMap(publicOrigins);
        for (const missing of origins) {
            const others = origins.filter((origin) => origin !== missing).join(',');
            await expect(read({ CORS_ORIGINS: others }), missing).rejects.toThrow('Worker origin');
        }
        await expect(read({ RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]' })).rejects.toThrow('room-owned binding');
        await expect(read({ RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: '{}' })).rejects.toThrow('room policy');
        await expect(read({ RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: '{}' })).rejects.toThrow('event policy');
    });
});

it('installs account-only publication endpoints for Hearts, Trivia and Beacon Dash and keeps every game guest-only', async () => {
    const { games, configuration } = await read();
    const server = await preparePGliteTracedRallarServer({
        group: { roomOwnedAppDataBindings: configuration.group.roomOwnedAppDataBindings.map((binding) => ({ ...binding })) },
        stateApi: { strictReadAuthorization: true }
    });
    try {
        for (const game of games) {
            game.install(server);
        }
        server.rallar.start();
        for (const { binding } of games) {
            const path = '/api/games/' + binding.applicationId + '/default';
            expect((await server.app.request(path + '/private-room')).status).toBe(401);
            const response = await server.app.request(path + '/publications/unlisted/watch');
            const supportsPublication = ['hearts', 'trivia', 'beacon-dash'].includes(binding.storeName);
            expect(response.status).toBe(supportsPublication ? 401 : 404);
        }
    }
    finally {
        await server.stop();
    }
}, 30000);
