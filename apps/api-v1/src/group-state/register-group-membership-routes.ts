import type { Hono } from 'hono';

import type {
    BanGroupMemberRequest,
    RemoveGroupMemberRequest,
    SetGroupMemberRoleRequest,
    TransferGroupOwnershipRequest,
    UnbanGroupMemberRequest,
    UpsertGroupMemberRequest
} from '@shared/api/state-types.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import {
    requireJoinAdmissionQuota,
    requireRoomRouteSession,
    type GroupStateRouteAuthorization
} from './group-state-route-authorization.ts';
import { toGroupStateRouteScope, type GroupStateRouteDependencies } from './group-state-route-contracts.ts';
import { toGroupMutationErrorResponse } from './group-state-route-errors.ts';
import { readGroupStateRouteRequest } from './read-group-state-route-request.ts';
import { toGroupStateCommand } from './to-group-state-command.ts';
import { toGroupStateResponse } from './to-group-state-response.ts';

const GROUP_MEMBER_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/members/:principalId';
const GROUP_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId';

export function registerGroupMembershipRoutes(
    app: Hono,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): void {
    registerRemoveGroupMemberRoute(app, dependencies);
    registerBanGroupMemberRoute(app, dependencies);
    registerUnbanGroupMemberRoute(app, dependencies);
    registerSetGroupMemberRoleRoute(app, dependencies);
    registerTransferGroupOwnershipRoute(app, dependencies);
    registerUpsertSelfGroupMemberRoute(app, dependencies, authorization);
}

function registerRemoveGroupMemberRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_MEMBER_PATH}/remove/requests/:requestId`,
        async (context) => {
            try {
                const scope = toGroupStateRouteScope(context);
                const groupId = context.req.param('groupId');
                const authSession = await requireRoomRouteSession(context, dependencies, 'temporary-room');
                const principalId = context.req.param('principalId');
                const written = toGroupStateResponse({
                    kind: 'mutation',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(
                        authSession,
                        toGroupStateCommand({
                            operation: 'remove-group-member',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            principalId,
                            request: await readGroupStateRouteRequest<RemoveGroupMemberRequest>(context)
                        })
                    )
                });

                return context.json(written.snapshot);
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
}

function registerBanGroupMemberRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_MEMBER_PATH}/ban/requests/:requestId`,
        async (context) => {
            try {
                const authSession = await dependencies.requireApiAuthSession(context.req);
                const scope = toGroupStateRouteScope(context);
                const groupId = context.req.param('groupId');
                const principalId = context.req.param('principalId');
                const written = toGroupStateResponse({
                    kind: 'mutation',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(
                        authSession,
                        toGroupStateCommand({
                            operation: 'ban-group-member',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            principalId,
                            request: await readGroupStateRouteRequest<BanGroupMemberRequest>(context)
                        })
                    )
                });

                return context.json(written.snapshot);
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
}

function registerUnbanGroupMemberRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_MEMBER_PATH}/unban/requests/:requestId`,
        async (context) => {
            try {
                const authSession = await dependencies.requireApiAuthSession(context.req);
                const scope = toGroupStateRouteScope(context);
                const groupId = context.req.param('groupId');
                const principalId = context.req.param('principalId');
                const written = toGroupStateResponse({
                    kind: 'mutation',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(
                        authSession,
                        toGroupStateCommand({
                            operation: 'unban-group-member',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            principalId,
                            request: await readGroupStateRouteRequest<UnbanGroupMemberRequest>(context)
                        })
                    )
                });

                return context.json(written.snapshot);
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
}

function registerSetGroupMemberRoleRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.put(
        `${GROUP_MEMBER_PATH}/role/requests/:requestId`,
        async (context) => {
            try {
                const authSession = await dependencies.requireApiAuthSession(context.req);
                const scope = toGroupStateRouteScope(context);
                const groupId = context.req.param('groupId');
                const principalId = context.req.param('principalId');
                const written = toGroupStateResponse({
                    kind: 'mutation',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(
                        authSession,
                        toGroupStateCommand({
                            operation: 'set-group-member-role',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            principalId,
                            request: await readGroupStateRouteRequest<SetGroupMemberRoleRequest>(context)
                        })
                    )
                });

                return context.json(written.snapshot);
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
}

function registerTransferGroupOwnershipRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_PATH}/owner/transfer/requests/:requestId`,
        async (context) => {
            try {
                const scope = toGroupStateRouteScope(context);
                const groupId = context.req.param('groupId');
                const authSession = await requireRoomRouteSession(context, dependencies, 'temporary-room');
                const written = toGroupStateResponse({
                    kind: 'mutation',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(
                        authSession,
                        toGroupStateCommand({
                            operation: 'transfer-group-ownership',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            request: await readGroupStateRouteRequest<TransferGroupOwnershipRequest>(context)
                        })
                    )
                });

                return context.json(written.snapshot);
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
}

function registerUpsertSelfGroupMemberRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): void {
    app.put(
        `${GROUP_MEMBER_PATH}/requests/:requestId`,
        async (context) => {
            try {
                const scope = toGroupStateRouteScope(context);
                const { groupId, principalId } = context.req.param();
                // A seated guest may leave its own room here; the AppInbox refuses every other guest change.
                const authSession = await requireRoomRouteSession(context, dependencies);
                requireJoinAdmissionQuota(dependencies, { ...scope, groupId }, authSession.clientId);
                authorization.assertSelfPrincipal(authSession.clientId, principalId);
                const request = await readGroupStateRouteRequest<UpsertGroupMemberRequest>(context);
                const command = toGroupStateCommand({
                    operation: 'upsert-group-member',
                    authSession,
                    scope,
                    traceId: readApiRequestTraceId(context),
                    groupId,
                    principalId,
                    request
                });
                authorization.assertSelfServiceMemberStatus(request.status);
                const written = toGroupStateResponse({
                    kind: 'mutation',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(authSession, command)
                });
                return context.json(written.snapshot);
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
}
