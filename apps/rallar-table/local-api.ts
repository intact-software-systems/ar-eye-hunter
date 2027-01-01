import { localEnvironment } from '../rallar-cards/server/local-environment.ts';

import {
    gameNightCapacity,
    matchedNight,
    tableLayouts
} from './src/game-night/table-layout.ts';

const origin = process.env.TABLE_ORIGIN ?? 'http://127.0.0.1:5181';
Object.assign(process.env, localEnvironment({ origin, port: Number(process.env.TABLE_API_PORT ?? 8080) }), {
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
    ...(process.env.TABLE_GAME_NIGHT_API === 'false' && { RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: '{}' }),
    RALLAR_EVENT_INVITATION_SCOPES_JSON: JSON.stringify(
        process.env.TABLE_PARTIES === 'true' ? [{ applicationId: 'rallar-table', workspaceId: 'default' }] : []
    )
});
