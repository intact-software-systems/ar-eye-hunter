import { readRoomGuestSession } from '@shared-server/http/room-guest-request.ts';
import { hashAuthSecret } from '@shared-server/rallar-system/auth/credentials/hash-auth-secret.ts';
import { toRoomGuestCredential } from '@shared-server/rallar-system/auth/credentials/room-guest-credential.ts';
import type { TemporaryEventService } from '@shared-server/rallar-system/room-events/temporary-event-service.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { requireExactKeys, requireOneOf, requireString } from '@shared/api/exact-object-decoding.ts';
import { assertApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import type { Hono } from 'hono';
import type { GroupStateRouteDependencies } from '../group-state/group-state-route-contracts.ts';
import { toGroupStateRouteScope } from '../group-state/group-state-route-contracts.ts';
import { toGroupMutationErrorResponse } from '../group-state/group-state-route-errors.ts';
import { readGuestTransferCommand } from '../group-state/guests/read-guest-transfer-command.ts';
import { toApiMutationRouteFailure } from '../routes/api-mutation-route-failure.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import type { RoomEventRouteDependencies } from './register-room-event-routes.ts';

interface EventGuestRoutes
    extends
        Pick<GroupStateRouteDependencies, 'groupAdmissionQuota' | 'guestTransferWindowMsByApplication'>,
        Pick<RoomEventRouteDependencies, 'readRoom' | 'nowEpochMs'> {
    readonly events:
        & Pick<TemporaryEventService, 'guestTransferred'>
        & Pick<RoomEventRouteDependencies['events'], 'mutate'>;
}

export function registerEventGuestTransferRoutes(app: Hono, dependencies: EventGuestRoutes): void {
    const path = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/event/guest';
    app.post(path + '/status', async (context) => {
        context.header('Cache-Control', 'no-store');
        try {
            const lobby = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId')! };
            const body = await context.req.json<ApiJsonValue>();
            if (!isApiJsonObject(body)) {
                throw new TypeError('Expected a guest proof.');
            }
            requireExactKeys(body, ['guestSecret'], 'Guest status');
            requireString(body.guestSecret, 'Guest secret');
            const guest = await toRoomGuestCredential(lobby, body.guestSecret);
            return context.json({ transferred: await dependencies.events.guestTransferred(lobby, guest.clientId) });
        }
        catch (error) {
            return toGroupMutationErrorResponse(context, error);
        }
    });
    app.post(path + '/requests/:requestId', async (context) => {
        context.header('Cache-Control', 'no-store');
        try {
            const lobby = { ...toGroupStateRouteScope(context), groupId: context.req.param('groupId')! };
            const requestId = assertApiMutationRequestId(context.req.param('requestId')!);
            const body = await context.req.json<ApiJsonValue>();
            if (!isApiJsonObject(body)) {
                throw new TypeError('Expected a guest transfer request.');
            }
            const action = requireOneOf(
                body.action,
                ['issue-transfer', 'redeem-transfer', 'cancel-transfer'] as const,
                'Guest transfer action'
            );
            requireExactKeys(
                body,
                action === 'cancel-transfer' ? ['action', 'guestSecret'] : ['action', 'guestSecret', 'transferCode'],
                'Guest transfer request'
            );
            requireString(body.guestSecret, 'Guest secret');
            const credential = await toRoomGuestCredential(lobby, body.guestSecret);
            dependencies.groupAdmissionQuota.require({
                groupRef: lobby,
                family: 'join-admission',
                principalId: credential.clientId
            });
            const command = readGuestTransferCommand({
                room: lobby,
                action,
                code: body.transferCode,
                windows: dependencies.guestTransferWindowMsByApplication
            });
            const result = await dependencies.events.mutate.submit({
                command: {
                    lobby,
                    principalId: credential.clientId,
                    sessionId: credential.sessionId,
                    requestId,
                    command,
                    ...(action === 'redeem-transfer' && {
                        guestTransport: {
                            sessionId: credential.sessionId,
                            accessTokenDigest: await hashAuthSecret(credential.accessToken)
                        }
                    })
                },
                traceId: readApiRequestTraceId(context)
            });
            if (result.left) {
                throw toApiMutationRouteFailure(result.left);
            }
            if (action !== 'redeem-transfer') {
                return context.json(result.right!);
            }
            const headers = new Headers({
                authorization: 'Bearer ' + credential.accessToken,
                'x-client-id': credential.clientId
            });
            const session = await readRoomGuestSession({
                request: { header: (key) => headers.get(key) ?? undefined },
                roomRef: lobby,
                readSnapshot: dependencies.readRoom,
                nowEpochMs: dependencies.nowEpochMs
            });
            if (!session) {
                throw new TypeError('The transferred place is unavailable.');
            }
            return context.json({
                ...result.right!,
                access: {
                    ...credential,
                    issuedAtEpochMs: session.issuedAtEpochMs,
                    expiresAtEpochMs: session.expiresAtEpochMs
                }
            });
        }
        catch (error) {
            return toGroupMutationErrorResponse(context, error);
        }
    });
}
