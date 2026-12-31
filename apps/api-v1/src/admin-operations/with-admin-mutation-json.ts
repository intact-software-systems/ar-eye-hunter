import type { Context } from 'hono';

import type { AdminOperationMutationRequest } from '@shared-server/rallar-system/admin-operations/admin-operation-request.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { decodeJsonWireValue, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import { toApiMutationFailureResponse } from '../routes/api-mutation-route-failure.ts';
import { readApiMutationRouteRequestId } from '../routes/api-mutation-route-ingress.ts';
import {
    requireApiAdminSession as defaultRequireApiAdminSession,
    type ApiAdminAuthDependencies
} from '../services/admin-auth-service.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';

export interface AdminMutationRouteDependencies extends ApiAdminAuthDependencies {
    readonly requireApiAdminSession?: (
        request: { header(name: string): string | undefined; },
        dependencies: ApiAdminAuthDependencies
    ) => Promise<IssuedAuthSession>;
}

export async function withAdminMutationJson<TResult>(
    context: Context,
    dependencies: AdminMutationRouteDependencies,
    run: (input: AdminOperationMutationRequest<JsonWireValue>) => Promise<TResult>
): Promise<Response> {
    try {
        const adminSession = await requireAdminSession(context, dependencies);
        const request = await readOptionalJsonBody(context);
        const requestId = readApiMutationRouteRequestId({
            requestId: context.req.param('requestId'),
            idempotencyKey: context.req.header('idempotency-key'),
            mutationBody: request
        });
        return context.json(
            await run({ adminSession, requestId, traceId: readApiRequestTraceId(context), request })
        );
    }
    catch (error) {
        return toApiMutationFailureResponse(
            context,
            error instanceof Error ? error : new Error(String(error))
        );
    }
}

async function requireAdminSession(
    context: Context,
    dependencies: AdminMutationRouteDependencies
): Promise<IssuedAuthSession> {
    return await (dependencies.requireApiAdminSession ?? defaultRequireApiAdminSession)(
        context.req,
        {
            adminClientIds: dependencies.adminClientIds,
            requireApiAuthSession: dependencies.requireApiAuthSession
        }
    );
}

async function readOptionalJsonBody(
    context: Context
): Promise<JsonWireValue> {
    const contentType = context.req.header('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
        return {};
    }
    try {
        return decodeJsonWireValue(await context.req.json(), 'Admin operation request');
    }
    catch {
        const error = new Error('Malformed JSON request body') as Error & { status: number; };
        error.status = 400;
        throw error;
    }
}
