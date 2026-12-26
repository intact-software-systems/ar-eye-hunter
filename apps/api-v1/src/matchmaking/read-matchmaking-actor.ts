import type { Context } from 'hono';

import { authorizationDenied } from '@shared-server/http/request-auth-service.ts';
import { readRoomGuestSession } from '@shared-server/http/room-guest-request.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import { decodeStateScope, type StateScope } from '@shared/api/state-types.ts';

import type { EventMatchRoutes, MatchmakingRouteDependencies } from './register-matchmaking-routes.ts';

export interface MatchmakingRouteActor {
    readonly scope: StateScope;
    readonly session: IssuedAuthSession;
    readonly gathering: { readonly source: GroupRef; readonly routes: EventMatchRoutes; } | null;
}

export async function readMatchmakingActor(
    context: Context,
    dependencies: MatchmakingRouteDependencies
): Promise<MatchmakingRouteActor> {
    const scope = decodeStateScope({
        applicationId: context.req.param('applicationId'),
        workspaceId: context.req.param('workspaceId')
    });
    const groupId = context.req.param('groupId');
    if (groupId === undefined) {
        return { scope, session: await dependencies.requireSession(context.req), gathering: null };
    }
    const routes = dependencies.gatherings;
    if (!routes?.scopes.some((enabled) => isSameGroupScope(enabled, scope))) {
        throw authorizationDenied('Event matchmaking is unavailable in this workspace.');
    }
    const source = { ...scope, groupId: assertValidRallarRouteId(groupId) };
    const session = await requireGatheringSession(context, source, routes);
    return { scope, session, gathering: { source, routes } };
}

export async function requireGatheringSession(
    context: Context,
    source: GroupRef,
    routes: Pick<EventMatchRoutes, 'readSnapshot' | 'nowEpochMs'>
): Promise<IssuedAuthSession> {
    const session = await readRoomGuestSession({
        request: context.req,
        roomRef: source,
        temporaryRoomOnly: true,
        readSnapshot: routes.readSnapshot,
        nowEpochMs: routes.nowEpochMs
    });
    if (!session) {
        throw authorizationDenied('Use the guest credential for this gathering.');
    }
    return session;
}
