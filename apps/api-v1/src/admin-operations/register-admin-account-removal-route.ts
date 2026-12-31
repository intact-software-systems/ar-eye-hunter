import type { Hono } from 'hono';

import type { AccountRemovalService } from '@shared-server/rallar-system/account-removal/account-removal-service.ts';
import { decodeAdminAccountRemovalRequest } from '@shared/api/admin-moderation/admin-account-removal.ts';

import { requireAuthMutationResult } from '../routes/auth/auth-mutation-route-support.ts';
import { withAdminMutationJson, type AdminMutationRouteDependencies } from './with-admin-mutation-json.ts';

export interface AdminAccountRemovalRouteDependencies extends AdminMutationRouteDependencies {
    readonly removal: Pick<AccountRemovalService, 'remove'>;
}

export function registerAdminAccountRemovalRoute(app: Hono, dependencies: AdminAccountRemovalRouteDependencies): void {
    app.post(
        '/api/admin/operations/accounts/remove/requests/:requestId',
        (context) =>
            withAdminMutationJson(
                context,
                dependencies,
                async ({ adminSession, requestId, traceId, request }) =>
                    requireAuthMutationResult(
                        await dependencies.removal.remove({
                            ...decodeAdminAccountRemovalRequest(request),
                            administrator: adminSession,
                            requestId,
                            traceId
                        })
                    )
            )
    );
}
