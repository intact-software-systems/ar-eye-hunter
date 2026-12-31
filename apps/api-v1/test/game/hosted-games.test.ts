import { describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';

import { publicOrigins } from '../../../../scripts/public-apps/public-root.ts';
import { readHostedApi } from '../../src/game/read-hosted-api.ts';
import { createApiProcessConfigurationInput } from '../../src/runtime/create-api-process-configuration-input.ts';
import { REPLICA_LINK_ENVIRONMENT } from '../configuration/api-v1-configuration-test-fixture.ts';

const input = createApiProcessConfigurationInput();
const workers = ['rallar-table', 'rallar-game-night', 'rallar-cards', 'rallar-party'];
const environment = {
    ...REPLICA_LINK_ENVIRONMENT,
    RALLAR_API_CONFIGURATION_PROFILE: 'prod',
    RALLAR_HOSTED_GAMES: 'installed',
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
    it('keeps the existing applications and installs only the available game servers', async () => {
        const { configuration, games } = await read();
        const group = configuration.group;
        expect(configuration.database.mode).toBe('postgres');
        expect(configuration.stateApi.strictReadAuthorization).toBe(true);
        expect(group.temporaryRoomPoliciesByApplication.dropworks).toBeDefined();
        expect(group.temporaryRoomPoliciesByApplication['grumpy-town']).toBeDefined();
        expect(group.guestEventPoliciesByApplication['pickup-event']).toBeDefined();
        const installed = ['checkers', 'hearts', 'trivia'].filter((key) => existsSync(new URL('../../src/game/hosts/' + key + '.ts', import.meta.url)));
        expect(games.map((game) => game.binding.storeName)).toEqual(installed);
        expect(group.roomOwnedAppDataBindings.map((binding) => binding.storeName)).toEqual(installed);
        for (const [key, application, capacity] of [['hearts', 'rallar-cards', 4], ['trivia', 'rallar-party', 6]] as const) {
            const room = group.temporaryRoomPoliciesByApplication[application];
            if (installed.includes(key)) {
                expect(room).toMatchObject({ workspaceId: 'default', defaultCapacity: capacity, maximumCapacity: capacity, spectatorCapacity: 1 });
            }
            else {
                expect(room).toBeUndefined();
            }
        }
        const event = group.guestEventPoliciesByApplication['rallar-game-night'];
        if (installed.includes('checkers')) {
            expect(event.courtDestinations).toMatchObject([{
                launchUrl: 'https://table.rallar.app/checkers-court',
                returnUrl: 'https://gamenight.rallar.app/',
                activity: 'checkers',
                capacity: 2
            }]);
        }
        else {
            expect(event).toBeUndefined();
        }
    });

    it('refuses incompatible private game configuration before opening a database', async () => {
        const { games } = await read();
        if (!games.length) {
            await expect(read({ RALLAR_HOSTED_GAMES: 'checkers' })).rejects.toThrow('distinct installed games');
            return;
        }
        await expect(read({ RALLAR_STATE_STRICT_READ_AUTH: 'false' })).rejects.toThrow('strict state reads');
        await expect(read({ CORS_ORIGINS: 'https://example.test' })).rejects.toThrow('Worker origin');
        for (const address of [0, 1]) {
            const oneAddress = workers.map((worker) => publicOrigins(worker)[address]).join(',');
            await expect(read({ CORS_ORIGINS: oneAddress })).rejects.toThrow('Worker origin');
        }
        await expect(read({ RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: '[]' })).rejects.toThrow('room-owned binding');
        await expect(read({
            RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: '{}',
            RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: '{}'
        })).rejects.toThrow('room policy');
    });

    it('can withdraw all hosted games and refuses an unknown selection', async () => {
        const { games } = await read();
        const disabled = await read({ RALLAR_HOSTED_GAMES: 'off' });
        expect(disabled.games).toHaveLength(0);
        expect(disabled.configuration.group.roomOwnedAppDataBindings).toEqual(games.map((game) => game.binding));
        for (const game of games) {
            const key = game.binding.storeName;
            const single = await read({ RALLAR_HOSTED_GAMES: key });
            expect(single.games.map((item) => item.binding)).toEqual([game.binding]);
            expect(single.configuration.group.roomOwnedAppDataBindings).toEqual(disabled.configuration.group.roomOwnedAppDataBindings);
            await expect(read({ RALLAR_HOSTED_GAMES: key + ',' + key })).rejects.toThrow();
        }
        await expect(read({ RALLAR_HOSTED_GAMES: 'other' })).rejects.toThrow();
    });
});
