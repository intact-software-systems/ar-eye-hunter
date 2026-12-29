import { randomBytes } from 'node:crypto';

import { courtGames, gameNightCapacity, matchedNight, tableLayouts } from './src/game-night/table-layout.ts';

const origin = process.env.TABLE_ORIGIN ?? 'http://127.0.0.1:5181';
Object.assign(process.env, {
    RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
    ...(process.env.TABLE_MATCHMAKING === 'true' && process.env.TABLE_PARTIES === 'true' &&
        process.env.TABLE_GAME_NIGHT_API !== 'false' && {
        RALLAR_STATE_STRICT_READ_AUTH: 'true',
        RALLAR_MATCHMAKING_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            'rallar-table': {
                players: 2,
                searchTimeoutMs: 120000,
                confirmationTimeoutMs: 90000,
                maxSearching: 256,
                eventFormats: [{
                    activity: matchedNight.game,
                    capacity: gameNightCapacity,
                    courtCapacities: tableLayouts[matchedNight.layout].capacities
                }]
            }
        })
    }),
    RALLAR_GUEST_EVENT_POLICIES_BY_APPLICATION_JSON: JSON.stringify(
        process.env.TABLE_GAME_NIGHT_API === 'false' ? {} : {
            'rallar-table': {
                workspaceId: 'default',
                courtActivities: courtGames,
                maximumCourts: 2,
                defaultCapacity: gameNightCapacity,
                maximumCapacity: gameNightCapacity
            }
        }
    ),
    RALLAR_EVENT_INVITATION_SCOPES_JSON: JSON.stringify(
        process.env.TABLE_PARTIES === 'true' ? [{ applicationId: 'rallar-table', workspaceId: 'default' }] : []
    ),
    RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify(
        process.env.TABLE_PARTIES === 'true'
            ? { 'rallar-table': { defaultCapacity: 6, maximumCapacity: 6, emptyReturnWindowMs: 14_400_000 } }
            : {}
    ),
    RALLAR_HTTP_HOSTNAME: '127.0.0.1',
    PORT: process.env.TABLE_API_PORT ?? '8080',
    RALLAR_API_BASE_URL: origin,
    RALLAR_WS_BASE_URL: origin.replace('http:', 'ws:'),
    CORS_ORIGINS: origin,
    RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
    RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
});
