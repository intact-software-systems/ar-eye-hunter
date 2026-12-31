import { existsSync } from 'node:fs';

import { requireRoomOwnedAppDataBinding } from '@shared-server/app-data/room-owned-app-data.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import defaults from '../../resources/configuration/defaults-config.json' with { type: 'json' };
import type { ApiV1Configuration } from '../configuration/api-v1-configuration.ts';
import { computeApiReplicaLimitShare } from '../configuration/compute-api-replica-limit-share.ts';
import {
    readApiV1Configuration,
    type ReadApiV1ConfigurationInput
} from '../configuration/read-api-v1-configuration.ts';
import type { HostedGame } from './hosts/hosted-game.ts';

interface HostedApi {
    readonly configuration: ApiV1Configuration;
    readonly games: readonly HostedGame[];
}

// Only reviewed server modules are eligible. Every replica reserves the entire installed store catalogue,
// including stores whose game has been switched off.
const supported = ['checkers', 'hearts', 'trivia'];

async function installedGames(): Promise<HostedGame[]> {
    const games: HostedGame[] = [];
    for (const key of supported) {
        if (existsSync(new URL('./hosts/' + key + '.ts', import.meta.url))) {
            const module: { default: HostedGame; } = await import(`./hosts/${key}.ts`);
            if (module.default.binding.storeName !== key) {
                throw new Error('Unexpected hosted game store for ' + key);
            }
            games.push(module.default);
        }
    }
    return games;
}

export async function readHostedApi(input: ReadApiV1ConfigurationInput): Promise<HostedApi> {
    const { environment } = input;
    const selection = environment.RALLAR_HOSTED_GAMES;
    if (selection === undefined) {
        return { configuration: await readApiV1Configuration(input), games: [] };
    }
    const installed = await installedGames();
    const games = selectGames(installed, selection);
    if (!installed.length) {
        return { configuration: await readApiV1Configuration(input), games };
    }
    const bindings = [...defaults.group.roomOwnedAppDataBindings, ...installed.map((game) => game.binding)];
    const rooms = { ...defaults.group.temporaryRoomPoliciesByApplication };
    const events = { ...defaults.group.guestEventPoliciesByApplication };
    for (const game of games) {
        if (game.room) {
            Object.assign(rooms, { [game.binding.applicationId]: game.room });
        }
        if (game.event) {
            Object.assign(events, { 'rallar-game-night': game.event });
        }
    }
    const configuration = await readApiV1Configuration({
        ...input,
        environment: {
            RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: JSON.stringify(bindings),
            RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify(rooms),
            RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify(events),
            ...environment
        }
    });
    for (const game of installed) {
        requireRoomOwnedAppDataBinding(configuration.group.roomOwnedAppDataBindings, game.binding);
    }
    for (const game of games) {
        verifyGame(configuration, game);
    }
    return { configuration, games };
}

function selectGames(installed: readonly HostedGame[], selection: string) {
    if (selection === 'off') {
        return [];
    }
    if (selection === 'installed') {
        return installed;
    }
    const keys = selection.split(',');
    const games = installed.filter((game) => keys.includes(game.binding.storeName));
    if (games.length !== keys.length) {
        throw new Error('RALLAR_HOSTED_GAMES must name distinct installed games, installed or off');
    }
    return games;
}

function verifyGame(configuration: ApiV1Configuration, game: HostedGame) {
    const { group, database, http, stateApi } = configuration;
    if (database.mode !== 'postgres' || database.pubSub !== 'postgres' || !stateApi.strictReadAuthorization) {
        throw new Error('Hosted games require PostgreSQL, PostgreSQL notifications and strict state reads');
    }
    if (!game.origins.every((origin) => http.corsOrigins.includes(origin))) {
        throw new Error('Missing game Worker origin for ' + game.binding.applicationId);
    }
    const policy = game.event ?? game.room;
    const configured = game.event
        ? group.guestEventPoliciesByApplication['rallar-game-night']
        : group.temporaryRoomPoliciesByApplication[game.binding.applicationId];
    if (
        !policy || !jsonEquals(configured, {
            ...policy,
            creationLimit: computeApiReplicaLimitShare(policy.creationLimit, http.replicaCount)
        })
    ) {
        throw new Error('Hosted room policy does not match ' + game.binding.applicationId);
    }
}
