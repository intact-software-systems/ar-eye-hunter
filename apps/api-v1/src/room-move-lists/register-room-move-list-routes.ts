import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import type { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import type { RoomMoveListService } from '@shared-server/rallar-system/room-move-lists/room-move-list-service.ts';
import { requirePositiveInteger } from '@shared/api/exact-object-decoding.ts';
import { decodeRoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { Context, Hono } from 'hono';

import {
    requireRoomPlayerSession,
    respondToRoomPlayerChange,
    respondToRoomRead,
    ROOM_PATH,
    type RoomPlayerRequestDependencies
} from '../room-players/room-player-request.ts';

export interface RoomMoveListRouteDependencies extends RoomPlayerRequestDependencies {
    readonly change: Pick<RoomMoveListService['change'], 'submit'>;
    readonly moveLists: Pick<RoomMoveListRepository, 'readPage'>;
}

export function registerRoomMoveListRoutes(app: Hono, dependencies: RoomMoveListRouteDependencies): void {
    app.get(
        `${ROOM_PATH}/move-list`,
        (context) => respondToRoomRead(context, () => readRoomMoveListPage(context, dependencies))
    );
    app.post(`${ROOM_PATH}/move-list/requests/:requestId`, (context) =>
        respondToRoomPlayerChange(context, {
            dependencies,
            decodeChange: decodeRoomMoveListChange,
            submit: (input) => dependencies.change.submit(input)
        }));
}

async function readRoomMoveListPage(
    context: Context,
    dependencies: RoomMoveListRouteDependencies
): Promise<RoomMoveList.Read> {
    const { roomRef, principalId } = await requireRoomPlayerSession(context, dependencies);
    const room = await dependencies.readRoom(roomRef);
    if (!room?.members.some((member) => member.principalId === principalId && member.status === 'active')) {
        throw authorizationDenied('Only current room members can read the move list.');
    }
    const fromNumber = Number(context.req.query('from') ?? '1');
    requirePositiveInteger(fromNumber, 'First room move number');
    return await dependencies.moveLists.readPage(roomRef, fromNumber);
}
