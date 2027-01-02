import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import type { RoomViewingService } from '@shared-server/rallar-system/room-viewing/room-viewing-service.ts';
import { decodeRoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';
import type { Context, Hono } from 'hono';

import {
    requireRoomPlayerSession,
    respondToRoomPlayerChange,
    respondToRoomRead,
    ROOM_PATH,
    type RoomPlayerRequestDependencies
} from '../room-players/room-player-request.ts';

export interface RoomViewingRouteDependencies extends RoomPlayerRequestDependencies {
    readonly viewing: Pick<RoomViewingService, 'readMemberViewing'> & {
        readonly change: Pick<RoomViewingService['change'], 'submit'>;
    };
}

export function registerRoomViewingRoutes(app: Hono, dependencies: RoomViewingRouteDependencies): void {
    app.get(
        `${ROOM_PATH}/viewing`,
        (context) => respondToRoomRead(context, () => readMemberRoomViewing(context, dependencies))
    );
    app.post(`${ROOM_PATH}/viewing/requests/:requestId`, (context) =>
        respondToRoomPlayerChange(context, {
            dependencies,
            decodeChange: decodeRoomViewingChange,
            submit: ({ command, traceId }) =>
                dependencies.viewing.change.submit({ command: { ...command, newViewingId: null }, traceId })
        }));
}

async function readMemberRoomViewing(
    context: Context,
    dependencies: RoomViewingRouteDependencies
): Promise<RoomViewing.Member> {
    const viewing = await dependencies.viewing.readMemberViewing(
        await requireRoomPlayerSession(context, dependencies)
    );
    if (viewing === null) {
        throw authorizationDenied('Only current room members can read whether the room may be viewed.');
    }
    return viewing;
}
