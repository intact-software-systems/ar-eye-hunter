import { randomBytes } from 'node:crypto';

import type { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { TemporaryRoomPolicy } from '@shared/api/room-guests/temporary-room-policy.ts';

import type { ApiV1ConfigurationEnvironment } from '../configuration/read-api-v1-configuration-environment.ts';

interface LocalGames {
    readonly origin: string;
    readonly port: number;
    readonly rooms: readonly LocalRoom[];
    readonly existingRoomPolicies?: Readonly<Record<string, Partial<TemporaryRoomPolicy>>>;
    readonly eventBindings?: readonly RoomOwnedAppData.Binding[];
}

interface LocalRoom {
    readonly binding: RoomOwnedAppData.Binding;
    readonly capacity: number;
    readonly spectatorCapacity?: 1;
}

export function temporaryPlayerRoomPolicy(
    { capacity, spectatorCapacity }: Pick<LocalRoom, 'capacity' | 'spectatorCapacity'>
) {
    return {
        defaultCapacity: capacity,
        maximumCapacity: capacity,
        spectatorCapacity,
        emptyReturnWindowMs: 14_400_000
    };
}

export function createTemporaryGameEnvironment(
    { origin, port, rooms, existingRoomPolicies, eventBindings = [] }: LocalGames
): ApiV1ConfigurationEnvironment {
    return {
        RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
        RALLAR_STATE_STRICT_READ_AUTH: 'true',
        RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            ...existingRoomPolicies,
            ...Object.fromEntries(rooms.map((room) => [room.binding.applicationId, temporaryPlayerRoomPolicy(room)]))
        }),
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: JSON.stringify([
            ...rooms.map((room) => room.binding),
            ...eventBindings
        ]),
        RALLAR_HTTP_HOSTNAME: '127.0.0.1',
        PORT: String(port),
        RALLAR_API_BASE_URL: origin,
        RALLAR_WS_BASE_URL: origin.replace(/^http/, 'ws'),
        CORS_ORIGINS: origin,
        RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
    };
}
