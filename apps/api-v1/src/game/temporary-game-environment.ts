import { randomBytes } from 'node:crypto';

import type { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import type { ApiV1ConfigurationEnvironment } from '../configuration/read-api-v1-configuration-environment.ts';

interface LocalGames {
    readonly origin: string;
    readonly port: number;
    /** The stores of the games that this API serves. */
    readonly bindings: readonly RoomOwnedAppData.Binding[];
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
    { origin, port, bindings, roomPoliciesByApplication }: LocalGames
): ApiV1ConfigurationEnvironment {
    return {
        RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
        RALLAR_STATE_STRICT_READ_AUTH: 'true',
        RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify(roomPoliciesByApplication),
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: JSON.stringify(bindings),
        RALLAR_HTTP_HOSTNAME: '127.0.0.1',
        PORT: String(port),
        RALLAR_API_BASE_URL: origin,
        RALLAR_WS_BASE_URL: origin.replace(/^http/, 'ws'),
        CORS_ORIGINS: origin,
        RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
    };
}
