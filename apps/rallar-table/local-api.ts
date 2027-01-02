import defaults from '../api-v1/resources/configuration/defaults-config.json' with { type: 'json' };
import {
    createTemporaryGameEnvironment,
    temporaryPlayerRoomPolicy
} from '../api-v1/src/game/temporary-game-environment.ts';
import { cardsScope, heartsRulesId, publicDescription as hearts } from '../rallar-cards/public-description.ts';
import {
    courtGames,
    gameNightCapacity,
    matchedNight,
    tableLayouts
} from './src/game-night/table-layout.ts';

const origin = process.env.TABLE_ORIGIN ?? 'http://127.0.0.1:5181';
const cards = 'http://127.0.0.1:5381';
const gameNight = {
    workspaceId: 'default',
    courtActivities: [...courtGames, hearts.id],
    maximumCourts: 2,
    defaultCapacity: gameNightCapacity,
    maximumCapacity: gameNightCapacity,
    courtDestinations: [{
        activity: hearts.id,
        destination: cardsScope,
        launchUrl: cards + '/',
        returnUrl: origin + '/',
        protocol: heartsRulesId,
        result: { from: 'player-agreement' },
        capacity: hearts.capacity
    }]
};
Object.assign(process.env, {
    ...createTemporaryGameEnvironment({
        origin,
        port: Number(process.env.TABLE_API_PORT ?? 8080),
        bindings: [],
        roomPoliciesByApplication: {
            ...defaults.group.temporaryRoomPoliciesByApplication,
            [cardsScope.applicationId]: temporaryPlayerRoomPolicy(hearts.capacity)
        }
    }),
    CORS_ORIGINS: [origin, cards].join(','),
    RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify(
        process.env.TABLE_GAME_NIGHT_API === 'false' ? {} : { 'rallar-table': gameNight }
    ),
    ...(process.env.TABLE_MATCHMAKING === 'true' && process.env.TABLE_PARTIES === 'true' &&
        process.env.TABLE_GAME_NIGHT_API !== 'false' && {
        RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            'rallar-table': {
                players: 2,
                searchTimeoutMs: 120000,
                confirmationTimeoutMs: 90000,
                maxSearching: 256,
                eventFormats: matchedNight.games.map((activity) => ({
                    activity,
                    capacity: gameNightCapacity,
                    courtCapacities: tableLayouts[matchedNight.layout].capacities
                }))
            }
        })
    }),
    RALLAR_EVENT_INVITATION_SCOPES_JSON: JSON.stringify(
        process.env.TABLE_PARTIES === 'true' ? [{ applicationId: 'rallar-table', workspaceId: 'default' }] : []
    )
});
