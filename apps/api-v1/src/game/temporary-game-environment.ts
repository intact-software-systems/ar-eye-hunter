import { randomBytes } from 'node:crypto';

import type { TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import type { ApiV1ConfigurationEnvironment } from '../configuration/read-api-v1-configuration-environment.ts';

interface LocalGames {
    readonly origin: string;
    readonly port: number;
    readonly roomPoliciesByApplication: Readonly<Record<string, Partial<TemporaryRoomPolicy>>>;
}

/** A private room for this many players and one watcher. */
export function temporaryPlayerRoomPolicy(capacity: number): Partial<TemporaryRoomPolicy> {
    return {
        defaultCapacity: capacity,
        maximumCapacity: capacity,
        spectatorCapacity: 1,
        emptyReturnWindowMs: 14_400_000
    };
}

export function createTemporaryGameEnvironment(
    { origin, port, roomPoliciesByApplication }: LocalGames
): ApiV1ConfigurationEnvironment {
    return {
        RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
        RALLAR_STATE_STRICT_READ_AUTH: 'true',
        RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify(roomPoliciesByApplication),
        RALLAR_HTTP_HOSTNAME: '127.0.0.1',
        PORT: String(port),
        RALLAR_API_BASE_URL: origin,
        RALLAR_WS_BASE_URL: origin.replace(/^http/, 'ws'),
        CORS_ORIGINS: origin,
        RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
    };
}
