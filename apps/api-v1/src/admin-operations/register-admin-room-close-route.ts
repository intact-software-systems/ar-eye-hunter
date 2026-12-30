import type { Hono } from 'hono';

import type { GroupStateInboxService } from '@shared-server/rallar-system/group-state/inbox/group-state-inbox-service.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';

import { requireAuthMutationResult } from '../routes/auth/auth-mutation-route-support.ts';
import { withAdminMutationJson, type AdminMutationRouteDependencies } from './with-admin-mutation-json.ts';

export interface AdminRoomCloseRouteDependencies extends AdminMutationRouteDependencies {
    readonly rooms: Pick<GroupStateInboxService, 'closeGroupUntilCompletion'>;
}

export function registerAdminRoomCloseRoute(app: Hono, dependencies: AdminRoomCloseRouteDependencies): void {
    app.post(
        '/api/admin/operations/rooms/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/close/requests/:requestId',
        (context) =>
            withAdminMutationJson(context, dependencies, async (input) => {
                const groupRef = {
                    applicationId: assertValidRallarRouteId(context.req.param('applicationId')),
                    workspaceId: assertValidRallarRouteId(context.req.param('workspaceId')),
                    groupId: assertValidRallarRouteId(context.req.param('groupId'))
                };
                const { adminSession, requestId, traceId } = input;
                return requireAuthMutationResult(
                    await dependencies.rooms.closeGroupUntilCompletion({ groupRef, requestId, traceId }, adminSession)
                );
            })
    );
}
