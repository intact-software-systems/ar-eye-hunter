import type { Hono } from 'hono';

import type { AdminOperationMutationRequest } from '@shared-server/rallar-system/admin-operations/admin-operation-request.ts';
import { normalizeAuthUsername } from '@shared-server/rallar-system/auth/credentials/normalize-auth-username.ts';
import type { AppAuthInboxService } from '@shared-server/rallar-system/auth/inbox/app-auth-inbox-service.ts';
import type { AuthAccountTarget } from '@shared-server/rallar-system/auth/mutation/auth-mutation-contracts.ts';
import {
    assertExactAuthPersistenceKeys,
    decodeAuthPersistenceObject,
    decodeAuthPersistenceString
} from '@shared-server/rallar-system/auth/persistence/auth-persistence-value-decoding.ts';
import type { AuthUserStatus } from '@shared-server/rallar-system/auth/persistence/persisted-auth-user.ts';
import type { JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import { requireAuthMutationResult } from '../routes/auth/auth-mutation-route-support.ts';
import { withAdminMutationJson, type AdminMutationRouteDependencies } from './with-admin-mutation-json.ts';

export interface AdminAccountRouteDependencies extends AdminMutationRouteDependencies {
    readonly accounts: Pick<AppAuthInboxService, 'setAccountAccess' | 'issuePasswordReset'>;
}

export function registerAdminAccountRoutes(app: Hono, dependencies: AdminAccountRouteDependencies): void {
    app.post(
        '/api/admin/operations/accounts/block/requests/:requestId',
        (context) =>
            withAdminMutationJson(context, dependencies, async (input) =>
                requireAuthMutationResult(
                    await dependencies.accounts.setAccountAccess(toAccountAccessInput(input, 'disabled'))
                ))
    );
    app.post(
        '/api/admin/operations/accounts/unblock/requests/:requestId',
        (context) =>
            withAdminMutationJson(context, dependencies, async (input) =>
                requireAuthMutationResult(
                    await dependencies.accounts.setAccountAccess(toAccountAccessInput(input, 'active'))
                ))
    );
    app.post(
        '/api/admin/operations/accounts/password-reset/requests/:requestId',
        (context) =>
            withAdminMutationJson(context, dependencies, async (input) =>
                requireAuthMutationResult(
                    await dependencies.accounts.issuePasswordReset({
                        administrator: input.adminSession,
                        requestId: input.requestId,
                        traceId: input.traceId,
                        target: decodeAccountTarget(input.request)
                    })
                ))
    );
}

function toAccountAccessInput(
    input: AdminOperationMutationRequest<JsonWireValue>,
    status: AuthUserStatus
): Parameters<AppAuthInboxService['setAccountAccess']>[0] {
    return {
        administrator: input.adminSession,
        requestId: input.requestId,
        traceId: input.traceId,
        target: decodeAccountTarget(input.request),
        status
    };
}

function decodeAccountTarget(input: JsonWireValue): AuthAccountTarget {
    const request = decodeAuthPersistenceObject(input, 'Account request');
    if ('clientId' in request) {
        assertExactAuthPersistenceKeys(request, ['clientId'], 'Account request');
        return { kind: 'client-id', clientId: decodeAuthPersistenceString(request.clientId, 'Account clientId') };
    }
    assertExactAuthPersistenceKeys(request, ['username'], 'Account request');
    return {
        kind: 'username',
        normalizedUsername: normalizeAuthUsername(decodeAuthPersistenceString(request.username, 'Account username'))
    };
}
