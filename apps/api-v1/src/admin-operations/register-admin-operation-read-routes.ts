import { toDatabaseFailureResponse } from '@shared-server/http/database-failure-response.ts';
import type { AdminOperationUseCases } from '@shared-server/rallar-system/admin-operations/admin-operation-use-cases.ts';
import type { IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import { decodeJsonWireValue, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import type {
    AdminMetricsResetCategory,
    AdminMetricsResetRequest,
    AdminOperationsCrdtResponse,
    AdminOperationsOverviewResponse,
    AdminOperationsQueuesResponse,
    AdminOperationsRealtimeResponse,
    AdminOperationsStateResponse,
    AdminOperationsSystemResponse
} from '@shared/api/admin-operations-types.ts';
import { ADMIN_METRICS_RESET_CATEGORIES } from '@shared/api/admin-operations-types.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type { RallarCrdtDebugBundle, RallarCrdtIntegrityReport } from '@shared/crdt/mod.ts';
import { type Context, type Hono } from 'hono';

import {
    decodeCrdtAdminJsonObject,
    decodeCrdtDebugExportRequest,
    decodeCrdtDocumentRequest
} from '../crdt/crdt-admin-route-request-codec.ts';
import {
    requireApiAdminSession as defaultRequireApiAdminSession,
    type ApiAdminAuthDependencies
} from '../services/admin-auth-service.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';

type AdminOperationReadRouteUseCases = Pick<
    AdminOperationUseCases,
    | 'overview'
    | 'queues'
    | 'realtime'
    | 'state'
    | 'crdt'
    | 'system'
    | 'metricsReset'
    | 'crdtIntegrity'
    | 'crdtDebugExport'
>;

export type AdminOperationReadRouteDependencies = Readonly<
    ApiAdminAuthDependencies & {
        operations: AdminOperationReadRouteUseCases;
        requireApiAdminSession?: (
            request: { header(name: string): string | undefined; },
            dependencies: ApiAdminAuthDependencies
        ) => Promise<IssuedAuthSession>;
    }
>;

export function registerAdminOperationReadRoutes(
    app: Hono,
    dependencies: AdminOperationReadRouteDependencies
): void {
    app.get(
        '/api/admin/operations/overview',
        (context) =>
            withAdminRead(
                context,
                dependencies,
                (adminSession) => dependencies.operations.overview.run({ adminSession })
            )
    );
    app.get(
        '/api/admin/operations/queues',
        (context) =>
            withAdminRead(
                context,
                dependencies,
                (adminSession) => dependencies.operations.queues.run({ adminSession })
            )
    );
    app.get(
        '/api/admin/operations/realtime',
        (context) =>
            withAdminRead(
                context,
                dependencies,
                (adminSession) => dependencies.operations.realtime.run({ adminSession })
            )
    );
    app.get(
        '/api/admin/operations/state',
        (context) =>
            withAdminRead(
                context,
                dependencies,
                (adminSession) => dependencies.operations.state.run({ adminSession })
            )
    );
    app.get(
        '/api/admin/operations/state/apps/:applicationId/workspaces/:workspaceId',
        (context) =>
            withAdminRead(context, dependencies, (adminSession) =>
                dependencies.operations.state.run({
                    adminSession,
                    scope: readStateScope(context)
                }))
    );
    app.get(
        '/api/admin/operations/crdt',
        (context) =>
            withAdminRead(
                context,
                dependencies,
                (adminSession) => dependencies.operations.crdt.run({ adminSession })
            )
    );
    app.get(
        '/api/admin/operations/crdt/apps/:applicationId/workspaces/:workspaceId',
        (context) =>
            withAdminRead(context, dependencies, (adminSession) =>
                dependencies.operations.crdt.run({
                    adminSession,
                    scope: readStateScope(context)
                }))
    );
    app.get(
        '/api/admin/operations/system',
        (context) =>
            withAdminRead(
                context,
                dependencies,
                (adminSession) => dependencies.operations.system.run({ adminSession })
            )
    );
    app.post(
        '/api/admin/operations/metrics/reset',
        (context) =>
            withAdminReadJson(
                context,
                dependencies,
                (adminSession, request) =>
                    dependencies.operations.metricsReset.run({
                        adminSession,
                        request: readMetricsResetRequest(request),
                        traceId: readApiRequestTraceId(context)
                    })
            )
    );
    app.post(
        '/api/admin/operations/crdt/integrity',
        (context) =>
            withAdminReadJson(
                context,
                dependencies,
                (adminSession, request) =>
                    dependencies.operations.crdtIntegrity.run({
                        adminSession,
                        traceId: readApiRequestTraceId(context),
                        request: {
                            document: decodeCrdtDocumentRequest(
                                decodeCrdtAdminJsonObject(
                                    request,
                                    'Admin CRDT integrity request'
                                )
                            )
                        }
                    })
            )
    );
    app.post(
        '/api/admin/operations/crdt/debug-export',
        (context) =>
            withAdminReadJson(
                context,
                dependencies,
                (adminSession, request) =>
                    dependencies.operations.crdtDebugExport.run({
                        adminSession,
                        traceId: readApiRequestTraceId(context),
                        request: decodeCrdtDebugExportRequest(
                            decodeCrdtAdminJsonObject(
                                request,
                                'Admin CRDT debug export request'
                            )
                        )
                    })
            )
    );
}

async function withAdminRead<TResult>(
    context: Context,
    dependencies: AdminOperationReadRouteDependencies,
    run: (session: AuthSession) => Promise<TResult>
): Promise<Response> {
    try {
        const adminSession = await requireAdminSession(context, dependencies);
        return context.json(await run(adminSession));
    }
    catch (error) {
        return toAdminReadErrorResponse(
            context,
            error instanceof Error ? error : new Error(String(error))
        );
    }
}

async function withAdminReadJson<TResult>(
    context: Context,
    dependencies: AdminOperationReadRouteDependencies,
    run: (session: AuthSession, request: JsonWireValue) => Promise<TResult>
): Promise<Response> {
    return await withAdminRead(
        context,
        dependencies,
        async (adminSession) => await run(adminSession, await readOptionalJsonBody(context))
    );
}

async function requireAdminSession(
    context: Context,
    dependencies: AdminOperationReadRouteDependencies
): Promise<AuthSession> {
    return await (dependencies.requireApiAdminSession ?? defaultRequireApiAdminSession)(
        context.req,
        {
            adminClientIds: dependencies.adminClientIds,
            requireApiAuthSession: dependencies.requireApiAuthSession
        }
    );
}

async function readOptionalJsonBody(context: Context): Promise<JsonWireValue> {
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

function readStateScope(context: Context): StateScope {
    return {
        applicationId: context.req.param('applicationId')!,
        workspaceId: context.req.param('workspaceId')!
    };
}

function toAdminReadErrorResponse(
    context: { json(value: JsonWireValue, status?: number): Response; },
    error: Error
): Response {
    const databaseFailure = toDatabaseFailureResponse(context, error);
    if (databaseFailure !== undefined) {
        return databaseFailure;
    }
    const message = error.message;
    const status = isStatusError(error)
        ? error.status
        : message.includes('not found')
        ? 404
        : message.startsWith('Unauthorized:')
        ? 401
        : message.startsWith('Forbidden:')
        ? 403
        : message.includes('stale') || message.includes('conflict')
        ? 409
        : 400;
    return context.json({ error: message }, status);
}

interface AdminReadStatusError extends Error {
    readonly status: number;
}

function isStatusError(error: Error): error is AdminReadStatusError {
    return 'status' in error && typeof error.status === 'number';
}

function readMetricsResetRequest(value: JsonWireValue): AdminMetricsResetRequest {
    if (!isJsonObject(value)) {
        throw new TypeError('Admin metrics reset request must be an object');
    }
    return {
        ...(typeof value.requestId === 'string' ? { requestId: value.requestId } : {}),
        ...(typeof value.reason === 'string' ? { reason: value.reason } : {}),
        ...(value.categories === undefined
            ? {}
            : { categories: readMetricsResetCategories(value.categories) })
    };
}

function readMetricsResetCategories(value: JsonWireValue): readonly AdminMetricsResetCategory[] {
    if (!Array.isArray(value)) {
        throw new TypeError('Admin metrics reset categories must be an array');
    }
    return value.map((category) => {
        if (
            !isAdminMetricsResetCategory(category)
        ) {
            throw new TypeError(`Unsupported admin metrics reset category: ${String(category)}`);
        }
        return category;
    });
}

function isJsonObject(value: JsonWireValue): value is Readonly<Record<string, JsonWireValue>> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isAdminMetricsResetCategory(value: JsonWireValue): value is AdminMetricsResetCategory {
    return ADMIN_METRICS_RESET_CATEGORIES.some((category) => category === value);
}
