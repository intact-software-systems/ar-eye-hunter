import { requireGuestOrAccountSession } from '@shared-server/http/room-guest-request.ts';
import type { AppInboxFailure } from '@shared-server/rallar-system/app-inbox/app-inbox-failure.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { RoomPlayerCommand } from '@shared-server/rallar-system/room-players/room-player-command.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomPlayerSession } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { decodeExactGroupRef } from '@shared/encoding/decode-exact-group-ref.ts';
import type { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type { Context } from 'hono';

import { toApiMutationFailureResponse, toApiMutationRouteFailure } from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';

export const ROOM_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId';

export interface RoomPlayerRequestDependencies {
    readonly readRoom: (roomRef: GroupRef) => Promise<GroupSnapshot | undefined>;
    readonly requireSession: (request: { header(name: string): string | undefined; }) => Promise<IssuedAuthSession>;
    readonly nowEpochMs: () => number;
}

/** The account, or the guest of exactly the room that the path names. Membership is the caller's to check. */
export async function requireRoomPlayerSession(
    context: Context,
    { readRoom, requireSession, nowEpochMs }: RoomPlayerRequestDependencies
): Promise<RoomPlayerSession> {
    const roomRef = decodeExactGroupRef({
        applicationId: context.req.param('applicationId'),
        workspaceId: context.req.param('workspaceId'),
        groupId: context.req.param('groupId')
    }, 'Room path');
    const session = await requireGuestOrAccountSession({
        request: context.req,
        readSnapshot: readRoom,
        nowEpochMs,
        roomRef
    }, () => requireSession(context.req));
    return { roomRef, principalId: session.clientId, sessionId: session.sessionId };
}

/** Answers a member's read of something the room keeps, which no cache may hold. */
export async function respondToRoomRead<View extends object>(
    context: Context,
    readView: () => Promise<View>
): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        return context.json(await readView());
    }
    catch (error) {
        return toApiMutationFailureResponse(context, toError(error));
    }
}

export interface RoomPlayerChangeRequest<Change, Outcome> {
    readonly dependencies: RoomPlayerRequestDependencies;
    readonly decodeChange: (body: ApiJsonValue) => Change;
    readonly submit: (
        input: { readonly command: RoomPlayerCommand<Change>; readonly traceId: string; }
    ) => Promise<Either<AppInboxFailure, Outcome>>;
}

/** Submits one player's change under the caller's own identity and the request id of the path. */
export async function respondToRoomPlayerChange<Change, Outcome extends object>(
    context: Context,
    { dependencies, decodeChange, submit }: RoomPlayerChangeRequest<Change, Outcome>
): Promise<Response> {
    context.header('Cache-Control', 'private, no-store');
    try {
        const player = await requireRoomPlayerSession(context, dependencies);
        const result = await submit({
            command: {
                ...player,
                requestId: assertApiMutationRequestId(context.req.param('requestId')),
                change: decodeChange(await context.req.json<ApiJsonValue>())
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
