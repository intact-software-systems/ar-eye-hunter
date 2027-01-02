import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { requireGuestOrAccountSession } from '@shared-server/http/room-guest-request.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { RoomMoveListCommand } from '@shared-server/rallar-system/room-move-lists/room-move-list-command.ts';
import type { RoomMoveListRepository } from '@shared-server/rallar-system/room-move-lists/room-move-list-repository.ts';
import type { RoomMoveListService } from '@shared-server/rallar-system/room-move-lists/room-move-list-service.ts';
import { decodeRoomTurnAlertCommand } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-command.ts';
import type { RoomTurnAlertService } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-service.ts';
import { requirePositiveInteger } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef, GroupSnapshot, PrincipalId } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import {
    decodeRoomMoveListChange,
    type RoomMoveListChange
} from '@shared/api/room-move-lists/room-move-list-change.ts';
import type { RoomTurnAlertChange } from '@shared/api/room-move-lists/turn-alerts/room-turn-alert-change.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { Context, Hono } from 'hono';

import {
    ApiMutationRouteFailure,
    createApiMutationFailure,
    toApiMutationFailureResponse,
    toApiMutationRouteFailure
} from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';

export interface RoomMoveListRouteDependencies {
    readonly change: Pick<RoomMoveListService['change'], 'submit'>;
    readonly moveLists: Pick<RoomMoveListRepository, 'readPage' | 'readOwnShare'>;
    /** Null on a server without a Web Push key. */
    readonly turnAlerts: Pick<RoomTurnAlertService['change'], 'submit'> | null;
    readonly readRoom: (roomRef: GroupRef) => Promise<GroupSnapshot | undefined>;
    readonly requireSession: (request: { header(name: string): string | undefined; }) => Promise<IssuedAuthSession>;
    readonly nowEpochMs: () => number;
}

const MOVE_LIST_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/move-list';

export function registerRoomMoveListRoutes(app: Hono, dependencies: RoomMoveListRouteDependencies): void {
    app.get(MOVE_LIST_PATH, (context) => readRoomMoveList(context, dependencies));
    app.get(`${MOVE_LIST_PATH}/shares/:deal`, (context) => readOwnRoomShare(context, dependencies));
    app.post(`${MOVE_LIST_PATH}/requests/:requestId`, (context) => changeRoomMoveList(context, dependencies));
    app.post(
        `${MOVE_LIST_PATH}/turn-alerts/requests/:requestId`,
        (context) => changeRoomTurnAlert(context, dependencies)
    );
}

async function readRoomMoveList(context: Context, dependencies: RoomMoveListRouteDependencies): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const roomRef = toRoomRef(context);
        await requireActiveMember(context, roomRef, dependencies);
        const fromNumber = Number(context.req.query('from') ?? '1');
        requirePositiveInteger(fromNumber, 'First room move number');
        return context.json(await dependencies.moveLists.readPage(roomRef, fromNumber));
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

async function readOwnRoomShare(context: Context, dependencies: RoomMoveListRouteDependencies): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const roomRef = toRoomRef(context);
        const principalId = await requireActiveMember(context, roomRef, dependencies);
        const deal = Number(context.req.param('deal'));
        requirePositiveInteger(deal, 'Room deal number');
        const share = await dependencies.moveLists.readOwnShare(roomRef, deal, principalId);
        return share.left === undefined
            ? context.json(share.right!)
            : toApiMutationFailureResponse(context, toShareRefusal(share.left));
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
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

async function changeRoomMoveList(context: Context, dependencies: RoomMoveListRouteDependencies): Promise<Response> {
    return await submitRoomChange(context, dependencies, async (player) => {
        const command = { ...player, change: decodeRoomMoveListChange(await context.req.json()) };
        return await dependencies.change.submit({ command, traceId: readApiRequestTraceId(context) });
    });
}

async function changeRoomTurnAlert(context: Context, dependencies: RoomMoveListRouteDependencies): Promise<Response> {
    return await submitRoomChange(context, dependencies, async (player) => {
        const { turnAlerts } = dependencies;
        if (turnAlerts === null) {
            throw new ApiMutationRouteFailure(createApiMutationFailure({
                code: 'turn-alerts-unavailable',
                status: 503,
                message: 'This server sends no turn alerts.'
            }));
        }
        const command = decodeRoomTurnAlertCommand({ ...player, change: await context.req.json() });
        return await turnAlerts.submit({ command, traceId: readApiRequestTraceId(context) });
    });
}

type RoomPlayerRequest = Omit<RoomMoveListCommand, 'change'>;

/** The change is always made by the caller's own identity; the body cannot name another player. */
async function submitRoomChange<Outcome extends RoomMoveListChange.Outcome | RoomTurnAlertChange.Outcome>(
    context: Context,
    dependencies: RoomMoveListRouteDependencies,
    submit: (player: RoomPlayerRequest) => Promise<Either<AppInboxFailure, Outcome>>
): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const roomRef = toRoomRef(context);
        const session = await requireRoomSession(context, roomRef, dependencies);
        const result = await submit({
            roomRef,
            principalId: session.clientId,
            sessionId: session.sessionId,
            requestId: assertApiMutationRequestId(context.req.param('requestId'))
        });
        return result.left === undefined
            ? context.json(result.right!)
            : toApiMutationFailureResponse(context, toApiMutationRouteFailure(result.left));
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

async function requireActiveMember(
    context: Context,
    roomRef: GroupRef,
    dependencies: RoomMoveListRouteDependencies
): Promise<PrincipalId> {
    const { clientId } = await requireRoomSession(context, roomRef, dependencies);
    const room = await dependencies.readRoom(roomRef);
    if (!room?.members.some((member) => member.principalId === clientId && member.status === 'active')) {
        throw authorizationDenied('Only current room members can read the move list.');
    }
    return clientId;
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
