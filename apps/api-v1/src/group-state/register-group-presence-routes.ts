import type { Context, Hono } from 'hono';
import { requireRoomParticipantSession } from './group-state-route-authorization.ts';

import type {
    ConnectGroupPresenceSessionRequest,
    DisconnectGroupPresenceSessionRequest,
    DrainGroupPresenceSessionRequest,
    HeartbeatGroupPresenceSessionRequest,
    StateScope
} from '@shared/api/state-types.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { type GroupStateRouteAuthorization } from './group-state-route-authorization.ts';
import {
    toGroupStateRouteScope,
    type GroupStateRouteAuthSession,
    type GroupStateRouteDependencies
} from './group-state-route-contracts.ts';
import { toGroupMutationErrorResponse } from './group-state-route-errors.ts';
import { readGroupStateRouteRequest } from './read-group-state-route-request.ts';
import { toGroupStateCommand } from './to-group-state-command.ts';
import { toGroupStateResponse } from './to-group-state-response.ts';

const GROUP_PRESENCE_PATH =
    '/api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/sessions/:sessionId';

export function registerGroupPresenceRoutes(
    app: Hono,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): void {
    registerConnectGroupPresenceRoute(app, dependencies, authorization);
    registerHeartbeatGroupPresenceRoute(app, dependencies, authorization);
    registerDrainGroupPresenceRoute(app, dependencies, authorization);
    registerDisconnectGroupPresenceRoute(app, dependencies, authorization);
}

function registerConnectGroupPresenceRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): void {
    app.put(
        `${GROUP_PRESENCE_PATH}/requests/:requestId`,
        (context) => writeGroupPresenceConnect(context, dependencies, authorization)
    );
}

function registerHeartbeatGroupPresenceRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): void {
    app.post(
        `${GROUP_PRESENCE_PATH}/heartbeat/requests/:requestId`,
        (context) => writeGroupPresenceHeartbeat(context, dependencies, authorization)
    );
}

function registerDrainGroupPresenceRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): void {
    app.post(
        `${GROUP_PRESENCE_PATH}/drain/requests/:requestId`,
        (context) => writeGroupPresenceDrain(context, dependencies, authorization)
    );
}

function registerDisconnectGroupPresenceRoute(
    app: Hono,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): void {
    app.post(
        `${GROUP_PRESENCE_PATH}/disconnect/requests/:requestId`,
        (context) => writeGroupPresenceDisconnect(context, dependencies, authorization)
    );
}

/** The caller and the presence session a presence route names: its authenticated session, room scope and ids. */
interface GroupPresenceRouteTarget {
    readonly authSession: GroupStateRouteAuthSession;
    readonly scope: StateScope;
    readonly groupId: string;
    readonly sessionId: string;
}

async function writeGroupPresenceConnect(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const { authSession, scope, groupId, sessionId } = await readGroupPresenceRouteTarget(context, dependencies);
        dependencies.groupAdmissionQuota.require({
            family: 'presence-connect',
            groupRef: { ...scope, groupId },
            principalId: authSession.clientId
        });
        authorization.assertSelfSession(authSession, sessionId);
        const receipt = await dependencies.writeGroupAppInbox(
            authSession,
            toGroupStateCommand({
                operation: 'connect-group-presence',
                authSession,
                scope,
                traceId: readApiRequestTraceId(context),
                groupId,
                sessionId,
                request: await readGroupStateRouteRequest<ConnectGroupPresenceSessionRequest>(context)
            })
        );
        return context.json(
            await toGroupStateResponse({
                kind: 'presence',
                principalId: authSession.clientId,
                receipt,
                ref: { ...scope, groupId },
                service: dependencies.groupStateService
            })
        );
    }
    catch (error) {
        return toGroupMutationErrorResponse(context, error);
    }
}

async function writeGroupPresenceHeartbeat(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const { authSession, scope, groupId, sessionId } = await readGroupPresenceRouteTarget(context, dependencies);
        authorization.assertSelfSession(authSession, sessionId);
        const receipt = await dependencies.writeGroupAppInbox(
            authSession,
            toGroupStateCommand({
                operation: 'heartbeat-group-presence',
                authSession,
                scope,
                traceId: readApiRequestTraceId(context),
                groupId,
                sessionId,
                request: await readGroupStateRouteRequest<HeartbeatGroupPresenceSessionRequest>(context)
            })
        );
        return context.json(
            await toGroupStateResponse({
                kind: 'presence',
                principalId: authSession.clientId,
                receipt,
                ref: { ...scope, groupId },
                service: dependencies.groupStateService
            })
        );
    }
    catch (error) {
        return toGroupMutationErrorResponse(context, error);
    }
}

async function writeGroupPresenceDrain(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const { authSession, scope, groupId, sessionId } = await readGroupPresenceRouteTarget(context, dependencies);
        authorization.assertSelfSession(authSession, sessionId);
        const receipt = await dependencies.writeGroupAppInbox(
            authSession,
            toGroupStateCommand({
                operation: 'drain-group-presence',
                authSession,
                scope,
                traceId: readApiRequestTraceId(context),
                groupId,
                sessionId,
                request: await readGroupStateRouteRequest<DrainGroupPresenceSessionRequest>(context)
            })
        );
        return context.json(
            await toGroupStateResponse({
                kind: 'presence',
                principalId: authSession.clientId,
                receipt,
                ref: { ...scope, groupId },
                service: dependencies.groupStateService
            })
        );
    }
    catch (error) {
        return toGroupMutationErrorResponse(context, error);
    }
}

async function writeGroupPresenceDisconnect(
    context: Context,
    dependencies: GroupStateRouteDependencies,
    authorization: GroupStateRouteAuthorization
): Promise<Response> {
    try {
        const { authSession, scope, groupId, sessionId } = await readGroupPresenceRouteTarget(context, dependencies);
        authorization.assertSelfSession(authSession, sessionId);
        const receipt = await dependencies.writeGroupAppInbox(
            authSession,
            toGroupStateCommand({
                operation: 'disconnect-group-presence',
                authSession,
                scope,
                traceId: readApiRequestTraceId(context),
                groupId,
                sessionId,
                request: await readGroupStateRouteRequest<DisconnectGroupPresenceSessionRequest>(context)
            })
        );
        return context.json(
            await toGroupStateResponse({
                kind: 'presence-disconnect',
                principalId: authSession.clientId,
                receipt,
                ref: { ...scope, groupId },
                service: dependencies.groupStateService
            })
        );
    }
    catch (error) {
        return toGroupMutationErrorResponse(context, error);
    }
}

async function readGroupPresenceRouteTarget(
    context: Context,
    dependencies: GroupStateRouteDependencies
): Promise<GroupPresenceRouteTarget> {
    const scope = toGroupStateRouteScope(context);
    const groupId = context.req.param('groupId');
    const authSession = await requireRoomParticipantSession({
        request: context.req,
        roomRef: { ...scope, groupId },
        dependencies
    });
    return { authSession, scope, groupId, sessionId: context.req.param('sessionId') };
}
