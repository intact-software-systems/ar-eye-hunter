import type { TemporaryGame } from '@shared-server/game/temporary-game.ts';

import {
    createTemporaryGameEnvironment,
    serveTemporaryGame,
    temporaryPlayerRoomPolicy
} from '../../api-v1/src/game/serve-temporary-game.ts';
import { protocol } from '../../rallar-cards/server/hearts-match.ts';
import { thresholdGame } from '../../rallar-cards/server/threshold-game.ts';
import * as Table from '../../rallar-table/server/checkers-court.ts';
import { courtCapacities } from '../night-activities.ts';

interface TriviaDeployment<State> {
    readonly game: TemporaryGame<State>;
    readonly protocol: string;
    readonly capacity: number;
}

const host = 'http://127.0.0.1:5481';
const table = 'http://127.0.0.1:5281';
const cards = 'http://127.0.0.1:5381';
const party = 'http://127.0.0.1:5581';

export async function serveMixedApi<State extends object>(trivia: TriviaDeployment<State> | undefined) {
    const games = [
        {
            binding: Table.checkersCourt.binding,
            launchUrl: table + '/checkers-court',
            protocol: Table.protocol,
            capacity: courtCapacities.checkers,
            authority: Table.checkersCourt.binding.applicationId
        },
        {
            binding: thresholdGame.binding,
            launchUrl: cards + '/',
            protocol,
            capacity: courtCapacities.hearts,
            authority: thresholdGame.binding.applicationId
        },
        ...(trivia
            ? [{
                binding: trivia.game.binding,
                launchUrl: party + '/',
                protocol: trivia.protocol,
                capacity: trivia.capacity,
                authority: 'trivia',
                requireFullCourt: true
            }]
            : [])
    ];
    const courtDestinations = games.map(({ binding, ...game }) => {
        const { applicationId, workspaceId, namespace, storeName } = binding;
        return {
            ...game,
            activity: storeName,
            destination: { applicationId, workspaceId },
            returnUrl: host + '/',
            namespace,
            storeName
        };
    });

    Object.assign(process.env, createMixedEnvironment(trivia), {
        RALLAR_GAME_PUBLICATION: 'false',
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: JSON.stringify(games.map(({ binding }) => binding)),
        RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            'rallar-game-night': {
                workspaceId: 'default',
                courtActivities: courtDestinations.map(({ activity }) => activity),
                maximumCourts: games.length,
                defaultCapacity: 6,
                maximumCapacity: 6,
                courtDestinations
            }
        })
    });
    return trivia
        ? serveTemporaryGame(Table.checkersCourt, thresholdGame, trivia.game)
        : serveTemporaryGame(Table.checkersCourt, thresholdGame);
}

function createMixedEnvironment<State>(trivia: TriviaDeployment<State> | undefined) {
    const hearts = {
        binding: thresholdGame.binding,
        origin: cards,
        port: 18381,
        capacity: courtCapacities.hearts,
        spectatorCapacity: 1
    } as const;
    return {
        ...createTemporaryGameEnvironment(hearts),
        CORS_ORIGINS: (trivia ? [host, table, cards, party] : [host, table, cards]).join(','),
        ...(trivia && {
            RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
                [hearts.binding.applicationId]: temporaryPlayerRoomPolicy(hearts),
                [trivia.game.binding.applicationId]: temporaryPlayerRoomPolicy({
                    capacity: trivia.capacity,
                    spectatorCapacity: 1
                })
            })
        })
    };
}

if (import.meta.main) {
    await serveMixedApi(undefined);
}
