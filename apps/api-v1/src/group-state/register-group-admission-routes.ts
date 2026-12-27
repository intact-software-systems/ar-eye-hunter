import type { Hono } from 'hono';

import type {
    AcceptGroupInviteRequest,
    CreateGroupInviteRequest,
    JoinGroupRequest,
    MutationActorInput,
    RevokeGroupInviteRequest,
    RotateGroupJoinCodeRequest
} from '@shared/api/state-types.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { requireJoinAdmissionQuota } from './group-state-route-authorization.ts';
import { toGroupStateRouteScope, type GroupStateRouteDependencies } from './group-state-route-contracts.ts';
import { toGroupMutationErrorResponse } from './group-state-route-errors.ts';
import { readGroupStateRouteRequest } from './read-group-state-route-request.ts';
import { toGroupStateCommand } from './to-group-state-command.ts';
import { toGroupStateResponse } from './to-group-state-response.ts';

const GROUP_INVITE_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/invites/:principalId';
const GROUP_PATH = '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId';
const GROUP_ADMISSION_PATH = `${GROUP_PATH}/admissions/:principalId`;

export function registerGroupAdmissionRoutes(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    registerJoinGroupRoute(app, dependencies);
    registerAcceptGroupInviteRoute(app, dependencies);
    registerRotateGroupJoinCodeRoute(app, dependencies);
    registerCreateGroupInviteRoute(app, dependencies);
    registerRevokeGroupInviteRoute(app, dependencies);
    registerGrantGroupAdmissionRoute(app, dependencies);
    registerDeclineGroupAdmissionRoute(app, dependencies);
}

function registerJoinGroupRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_PATH}/join/requests/:requestId`,
        async (context) => {
            try {
                const authSession = await dependencies.requireApiAuthSession(context.req);
                const scope = toGroupStateRouteScope(context);
                const groupId = context.req.param('groupId');
                requireJoinAdmissionQuota(dependencies, { ...scope, groupId }, authSession.clientId);
                const written = toGroupStateResponse({
                    kind: 'mutation',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(
                        authSession,
                        toGroupStateCommand({
                            operation: 'join-group',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            request: await readGroupStateRouteRequest<JoinGroupRequest>(context)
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

function registerAcceptGroupInviteRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_PATH}/invites/accept/requests/:requestId`,
        async (context) => {
            try {
                const authSession = await dependencies.requireApiAuthSession(context.req);
                const scope = toGroupStateRouteScope(context);
                const groupId = context.req.param('groupId');
                requireJoinAdmissionQuota(dependencies, { ...scope, groupId }, authSession.clientId);
                const written = toGroupStateResponse({
                    kind: 'mutation',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(
                        authSession,
                        toGroupStateCommand({
                            operation: 'accept-group-invite',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            request: await readGroupStateRouteRequest<AcceptGroupInviteRequest>(context)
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

function registerRotateGroupJoinCodeRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_PATH}/join-code/rotate/requests/:requestId`,
        async (context) => {
            try {
                const authSession = await dependencies.requireApiAuthSession(context.req);
                const scope = toGroupStateRouteScope(context);
                const groupId = context.req.param('groupId');
                const response = toGroupStateResponse({
                    kind: 'join-code',
                    principalId: authSession.clientId,
                    written: await dependencies.writeGroupAppInbox(
                        authSession,
                        toGroupStateCommand({
                            operation: 'rotate-group-join-code',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            request: await readGroupStateRouteRequest<RotateGroupJoinCodeRequest>(context)
                        })
                    )
                });

                return context.json(response);
            }
            catch (error) {
                return toGroupMutationErrorResponse(context, error);
            }
        }
    );
}

function registerCreateGroupInviteRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_INVITE_PATH}/requests/:requestId`,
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
                            operation: 'create-group-invite',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            principalId,
                            request: await readGroupStateRouteRequest<CreateGroupInviteRequest>(context)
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

function registerGrantGroupAdmissionRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_ADMISSION_PATH}/grant/requests/:requestId`,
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
                            operation: 'grant-group-admission',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            principalId,
                            request: await readGroupStateRouteRequest<MutationActorInput>(context)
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

function registerDeclineGroupAdmissionRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_ADMISSION_PATH}/decline/requests/:requestId`,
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
                            operation: 'decline-group-admission',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            principalId,
                            request: await readGroupStateRouteRequest<MutationActorInput>(context)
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

function registerRevokeGroupInviteRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies
): void {
    app.post(
        `${GROUP_INVITE_PATH}/revoke/requests/:requestId`,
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
                            operation: 'revoke-group-invite',
                            authSession,
                            scope,
                            traceId: readApiRequestTraceId(context),
                            groupId,
                            principalId,
                            request: await readGroupStateRouteRequest<RevokeGroupInviteRequest>(context)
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
