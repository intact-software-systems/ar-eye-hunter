import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import type { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import type { RoomMoveListService } from '@shared-server/rallar-system/room-move-lists/room-move-list-service.ts';
import { decodeSupportedRoomTurnAlertChange } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-command.ts';
import type { RoomTurnAlertService } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-service.ts';
import { requirePositiveInteger } from '@shared/api/exact-object-decoding.ts';
import type { RoomPlayerSession } from '@shared/api/group-presence/present-room-players.ts';
import { decodeRoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import type { RoomShare } from '@shared/api/room-move-lists/room-shares.ts';
import type { Context, Hono } from 'hono';

import {
    requireRoomPlayerSession,
    respondToRoomPlayerChange,
    respondToRoomRead,
    ROOM_PATH,
    type RoomPlayerRequestDependencies
} from '../room-players/room-player-request.ts';
import { ApiMutationRouteFailure, createApiMutationFailure } from '../routes/api-mutation-route-failure.ts';

export interface RoomMoveListRouteDependencies extends RoomPlayerRequestDependencies {
    readonly change: Pick<RoomMoveListService['change'], 'submit'>;
    readonly moveLists: Pick<RoomMoveListRepository, 'readPage' | 'readOwnShare'>;
    /** Null on a server without a Web Push key. */
    readonly turnAlerts: Pick<RoomTurnAlertService['change'], 'submit'> | null;
}

const MOVE_LIST_PATH = `${ROOM_PATH}/move-list`;

export function registerRoomMoveListRoutes(app: Hono, dependencies: RoomMoveListRouteDependencies): void {
    app.get(
        MOVE_LIST_PATH,
        (context) => respondToRoomRead(context, () => readRoomMoveListPage(context, dependencies))
    );
    app.get(
        `${MOVE_LIST_PATH}/shares/:deal`,
        (context) => respondToRoomRead(context, () => readOwnRoomShare(context, dependencies))
    );
    app.post(`${MOVE_LIST_PATH}/requests/:requestId`, (context) =>
        respondToRoomPlayerChange(context, {
            dependencies,
            decodeChange: decodeRoomMoveListChange,
            submit: (input) => dependencies.change.submit(input)
        }));
    app.post(`${MOVE_LIST_PATH}/turn-alerts/requests/:requestId`, (context) =>
        respondToRoomPlayerChange(context, {
            dependencies,
            decodeChange: decodeSupportedRoomTurnAlertChange,
            submit: (input) => requireTurnAlerts(dependencies).submit(input)
        }));
}

function requireTurnAlerts(
    { turnAlerts }: RoomMoveListRouteDependencies
): NonNullable<RoomMoveListRouteDependencies['turnAlerts']> {
    if (turnAlerts === null) {
        throw new ApiMutationRouteFailure(createApiMutationFailure({
            code: 'turn-alerts-unavailable',
            status: 503,
            message: 'This server sends no turn alerts.'
        }));
    }
    return turnAlerts;
}

async function readRoomMoveListPage(
    context: Context,
    dependencies: RoomMoveListRouteDependencies
): Promise<RoomMoveList.Read> {
    const { roomRef } = await requireActiveMember(context, dependencies);
    const fromNumber = Number(context.req.query('from') ?? '1');
    requirePositiveInteger(fromNumber, 'First room move number');
    return await dependencies.moveLists.readPage(roomRef, fromNumber);
}

async function readOwnRoomShare(context: Context, dependencies: RoomMoveListRouteDependencies): Promise<RoomShare> {
    const { roomRef, principalId } = await requireActiveMember(context, dependencies);
    const deal = Number(context.req.param('deal'));
    requirePositiveInteger(deal, 'Room deal number');
    const share = await dependencies.moveLists.readOwnShare(roomRef, deal, principalId);
    if (share.left !== undefined) {
        throw toShareRefusal(share.left);
    }
    return share.right!;
}

async function requireActiveMember(
    context: Context,
    dependencies: RoomMoveListRouteDependencies
): Promise<RoomPlayerSession> {
    const player = await requireRoomPlayerSession(context, dependencies);
    const room = await dependencies.readRoom(player.roomRef);
    if (!room?.members.some((member) => member.principalId === player.principalId && member.status === 'active')) {
        throw authorizationDenied('Only current room members can read the move list.');
    }
    return player;
}

function toShareRefusal(refusal: RoomMoveListRepository.ShareRefusal): Error {
    return refusal === 'not-seated'
        ? authorizationDenied('Only a seat of the move list has a share.')
        : new ApiMutationRouteFailure(createApiMutationFailure({
            code: refusal,
            status: 404,
            message: 'The current move list has no such deal.'
        }));
}
