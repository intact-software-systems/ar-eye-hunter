import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { requireGuestOrAccountSession } from '@shared-server/http/room-guest-request.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import type { RoomMoveListService } from '@shared-server/rallar-system/room-move-lists/room-move-list-service.ts';
import { requirePositiveInteger } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeRoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { Context, Hono } from 'hono';

import { toApiMutationFailureResponse, toApiMutationRouteFailure } from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';

export interface RoomMoveListRouteDependencies {
    readonly change: Pick<RoomMoveListService['change'], 'submit'>;
    readonly moveLists: Pick<RoomMoveListRepository, 'readPage'>;
    readonly readRoom: (roomRef: GroupRef) => Promise<GroupSnapshot | undefined>;
    readonly requireSession: (request: { header(name: string): string | undefined; }) => Promise<IssuedAuthSession>;
    readonly nowEpochMs: () => number;
}

const MOVE_LIST_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/move-list';

export function registerRoomMoveListRoutes(app: Hono, dependencies: RoomMoveListRouteDependencies): void {
    app.get(MOVE_LIST_PATH, (context) => readRoomMoveList(context, dependencies));
    app.post(`${MOVE_LIST_PATH}/requests/:requestId`, (context) => changeRoomMoveList(context, dependencies));
}

async function readRoomMoveList(context: Context, dependencies: RoomMoveListRouteDependencies): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const roomRef = toRoomRef(context);
        const session = await requireRoomSession(context, roomRef, dependencies);
        const room = await dependencies.readRoom(roomRef);
        if (!room?.members.some((member) => member.principalId === session.clientId && member.status === 'active')) {
            throw authorizationDenied('Only current room members can read the move list.');
        }
        const fromNumber = Number(context.req.query('from') ?? '1');
        requirePositiveInteger(fromNumber, 'First room move number');
        return context.json(await dependencies.moveLists.readPage(roomRef, fromNumber));
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

async function changeRoomMoveList(context: Context, dependencies: RoomMoveListRouteDependencies): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const roomRef = toRoomRef(context);
        const session = await requireRoomSession(context, roomRef, dependencies);
        const result = await dependencies.change.submit({
            command: {
                roomRef,
                principalId: session.clientId,
                sessionId: session.sessionId,
                requestId: assertApiMutationRequestId(context.req.param('requestId')),
                change: decodeRoomMoveListChange(await context.req.json())
            },
            traceId: readApiRequestTraceId(context)
        });
        return result.left === undefined
            ? context.json(result.right!)
            : toApiMutationFailureResponse(context, toApiMutationRouteFailure(result.left));
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

async function requireRoomSession(
    context: Context,
    roomRef: GroupRef,
    dependencies: RoomMoveListRouteDependencies
): Promise<IssuedAuthSession> {
    return await requireGuestOrAccountSession({
        request: context.req,
        readSnapshot: dependencies.readRoom,
        nowEpochMs: dependencies.nowEpochMs,
        roomRef
    }, () => dependencies.requireSession(context.req));
}

function toRoomRef(context: Context): GroupRef {
    return decodeExactGroupRef({
        applicationId: context.req.param('applicationId'),
        workspaceId: context.req.param('workspaceId'),
        groupId: context.req.param('groupId')
    }, 'Room move list');
}
