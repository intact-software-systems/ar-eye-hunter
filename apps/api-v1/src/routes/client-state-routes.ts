import { type IssuedAuthSession } from '@shared-server/rallar-system/auth/persistence/auth-session-types.ts';
import type { ClientStateService } from '@shared-server/rallar-system/client-state/client-state-service-contracts.ts';
import {
    isStateEventCursorExpired,
    toKeptStateEventPageQuery
} from '@shared-server/rallar-system/state-events/retention/kept-state-event-page.ts';
import {
    computeStateEventCutoffs,
    type StateEventRetention
} from '@shared-server/rallar-system/state-events/retention/state-event-retention.ts';
import {
    readStateEventListQuery,
    type StateEventListQuery
} from '@shared-server/rallar-system/state-events/state-event-listing.ts';
import type { ClientEvent, ClientPrincipalRef, ClientSnapshot } from '@shared/api/client-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { Hono, type Context } from 'hono';
import { authorizationDenied } from '../services/request-auth-service.ts';
import { toExpiredStateEventCursorResponse } from '../state-event-retention/to-expired-state-event-cursor-response.ts';
import {
    registerClientStateMutationRoutes,
    type ClientStateMutationRouteDependencies
} from './client-state-mutation-routes.ts';
import {
    readCurrentClientSnapshot,
    registerClientStatePointReadRoute,
    type ClientStatePointRead,
    type ClientStatePointRouteDependencies
} from './client-state-point-read-route.ts';
import { readClientStateRouteScope } from './read-client-state-route-scope.ts';
import { toClientStateRouteErrorResponse } from './to-client-state-route-error-response.ts';

export type ClientStateRouteService =
    & Pick<
        ClientStateService,
        | 'listSnapshots'
        | 'readSnapshot'
        | 'readPresenceSnapshot'
        | 'listEvents'
        | 'listRecentEvents'
        | 'listEventPage'
    >
    & Readonly<{
        readCurrentSnapshot?(ref: ClientPrincipalRef): Promise<ClientSnapshot | undefined>;
    }>;

export type ClientStateRouteDependencies =
    & Pick<ClientStatePointRouteDependencies, 'readGuestRoom'>
    & ClientStateMutationRouteDependencies
    & Readonly<{
        clientStateService: ClientStateRouteService;
        readClientSnapshot: ClientStatePointRead;
        strictReadAuthorization: boolean;
        stateEventRetention: StateEventRetention.Limits;
        nowEpochMs: () => number;
    }>;

export function registerClientStateRoutes(
    app: Hono,
    dependencies: ClientStateRouteDependencies
): void {
    const deps = dependencies;

    app.get(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/clients',
        async (c) => {
            try {
                const scope = readClientStateRouteScope(c);
                const authSession = await readStrictReadAuthSession(c.req, deps);
                const snapshots = authSession
                    ? [
                        await readCurrentClientSnapshot(deps.clientStateService, {
                            ...scope,
                            principalId: authSession.clientId
                        })
                    ].filter(isDefined)
                    : await deps.clientStateService.listSnapshots(scope);
                hydrateClientSnapshots(deps, snapshots);
                return c.json(snapshots);
            }
            catch (error) {
                return toClientStateRouteErrorResponse(
                    c,
                    error instanceof Error ? error : new Error(String(error))
                );
            }
        }
    );

    registerClientStatePointReadRoute(app, {
        read: deps.readClientSnapshot,
        readGuestRoom: deps.readGuestRoom,
        nowEpochMs: deps.nowEpochMs,
        requireAuthSession: deps.requireApiAuthSession,
        strictReadAuthorization: deps.strictReadAuthorization,
        hydrate: (snapshots) => hydrateClientSnapshots(deps, snapshots),
        toErrorResponse: (response, error) =>
            toClientStateRouteErrorResponse(
                response,
                error instanceof Error ? error : new Error(String(error))
            )
    });

    app.get(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/clients/:principalId/presence',
        async (c) => {
            try {
                const principalId = c.req.param('principalId');
                await assertCanReadClientState(c.req, deps, principalId);
                const snapshot = await deps.clientStateService.readPresenceSnapshot({
                    ...readClientStateRouteScope(c),
                    principalId
                });

                return snapshot
                    ? c.json(snapshot)
                    : c.json({ error: `Client presence not found: ${principalId}` }, 404);
            }
            catch (error) {
                return toClientStateRouteErrorResponse(
                    c,
                    error instanceof Error ? error : new Error(String(error))
                );
            }
        }
    );

    app.get(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/clients/:principalId/events',
        async (c) => {
            try {
                const principalId = c.req.param('principalId');
                await assertCanReadClientState(c.req, deps, principalId);
                const ref = {
                    ...readClientStateRouteScope(c),
                    principalId
                };
                const query = readStateEventListQuery(
                    new URL(c.req.raw.url).searchParams
                );

                return c.json(
                    await listRecentClientEventsForArrayRoute(
                        deps.clientStateService,
                        ref,
                        query
                    )
                );
            }
            catch (error) {
                return toClientStateRouteErrorResponse(
                    c,
                    error instanceof Error ? error : new Error(String(error))
                );
            }
        }
    );

    app.get(
        '/api/state/apps/:applicationId/workspaces/:workspaceId/clients/:principalId/events/page',
        (context) => readClientEventPage(context, deps)
    );

    registerClientStateMutationRoutes(app, deps);
}

async function readClientEventPage(context: Context, deps: ClientStateRouteDependencies): Promise<Response> {
    try {
        const principalId = context.req.param('principalId')!;
        await assertCanReadClientState(context.req, deps, principalId);

        const query = readStateEventListQuery(new URL(context.req.raw.url).searchParams);
        const cutoffs = computeStateEventCutoffs(deps.stateEventRetention, deps.nowEpochMs());
        if (isStateEventCursorExpired(query, cutoffs)) {
            return toExpiredStateEventCursorResponse(context);
        }
        return context.json(
            await deps.clientStateService.listEventPage(
                { ...readClientStateRouteScope(context), principalId },
                toKeptStateEventPageQuery(query, cutoffs)
            )
        );
    }
    catch (error) {
        return toClientStateRouteErrorResponse(context, toError(error));
    }
}

async function listRecentClientEventsForArrayRoute(
    service: ClientStateRouteService,
    ref: ClientPrincipalRef,
    query: StateEventListQuery
): Promise<readonly ClientEvent[]> {
    return await service.listRecentEvents(ref, query);
}

async function assertCanReadClientState(
    req: {
        header(name: string): string | undefined;
    },
    deps: ClientStateRouteDependencies,
    principalId: string
): Promise<void> {
    const authSession = await readStrictReadAuthSession(req, deps);
    if (!authSession) {
        return;
    }

    if (authSession.clientId !== principalId) {
        throw authorizationDenied(
            'Forbidden: state read principal id does not match authenticated client'
        );
    }
}

async function readStrictReadAuthSession(
    req: {
        header(name: string): string | undefined;
    },
    deps: ClientStateRouteDependencies
): Promise<IssuedAuthSession | undefined> {
    return deps.strictReadAuthorization ? await deps.requireApiAuthSession(req) : undefined;
}

function hydrateClientSnapshots(
    deps: ClientStateRouteDependencies,
    clients: readonly ClientSnapshot[]
): void {
    if (clients.length === 0) {
        return;
    }

    void deps.hydrateStateSyncSnapshotCaches({ clients })
        .catch((error) => console.warn('Failed to hydrate client state sync snapshot caches', error));
}

function isDefined<T>(value: T | undefined): value is T {
    return value !== undefined;
}
