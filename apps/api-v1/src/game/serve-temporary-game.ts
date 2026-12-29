import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { randomBytes } from 'node:crypto';

import { requireRoomOwnedAppDataBinding, type RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { TemporaryGameService, type TemporaryGame } from '@shared-server/game/temporary-game.ts';
import { decodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { isApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { createDefaultRallarServer } from '../composition/create-default-rallar-server.ts';
import type { ApiV1ConfigurationEnvironment } from '../configuration/read-api-v1-configuration-environment.ts';
import { readApiV1Configuration } from '../configuration/read-api-v1-configuration.ts';
import { createDefaultApiV1DatabaseLifecycle } from '../db/api-v1-database-lifecycle.ts';
import { createApiProcessConfigurationInput } from '../runtime/create-api-process-configuration-input.ts';
import { serveApiApplication } from '../runtime/serve-api-application.ts';
import { installApiHttpMiddleware } from '../services/install-api-http-middleware.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { createApiTimingSink, toTimingOnSink } from '../services/timing-service.ts';
import { gameFailure, requireGuest } from './game-http.ts';
import { registerGamePublicationRoutes } from './register-game-publication-routes.ts';

interface LocalGame {
    readonly binding: RoomOwnedAppData.Binding;
    readonly origin: string;
    readonly port: number;
    readonly capacity: number;
    readonly spectatorCapacity?: 1;
}

export function temporaryPlayerRoomPolicy(
    { capacity, spectatorCapacity }: Pick<LocalGame, 'capacity' | 'spectatorCapacity'>
) {
    return {
        defaultCapacity: capacity,
        maximumCapacity: capacity,
        spectatorCapacity,
        emptyReturnWindowMs: 14_400_000
    };
}

export function createTemporaryGameEnvironment(
    { binding, origin, port, capacity, spectatorCapacity }: LocalGame
): ApiV1ConfigurationEnvironment {
    return {
        RALLAR_API_CONFIGURATION_PROFILE: 'prod-in-memory',
        RALLAR_STATE_STRICT_READ_AUTH: 'true',
        RALLAR_TEMPORARY_ROOM_POLICIES_BY_APPLICATION_JSON: JSON.stringify({
            [binding.applicationId]: temporaryPlayerRoomPolicy({ capacity, spectatorCapacity })
        }),
        RALLAR_ROOM_OWNED_APP_DATA_BINDINGS_JSON: JSON.stringify([binding]),
        RALLAR_HTTP_HOSTNAME: '127.0.0.1',
        PORT: String(port),
        RALLAR_API_BASE_URL: origin,
        RALLAR_WS_BASE_URL: origin.replace(/^http/, 'ws'),
        CORS_ORIGINS: origin,
        RALLAR_AUTH_CREDENTIAL_SECRET: randomBytes(32).toString('hex'),
        RALLAR_BLACK_BOX_OPERATOR_TOKEN_SECRET: randomBytes(32).toString('hex')
    };
}

export async function serveTemporaryGame<States extends [object, ...object[]]>(
    ...games: { [Index in keyof States]: TemporaryGame<States[Index]>; }
) {
    const input = createApiProcessConfigurationInput();
    const configuration = await readApiV1Configuration(input);
    const publication = input.environment.RALLAR_GAME_PUBLICATION === 'true';
    if (
        publication && (!configuration.stateApi.strictReadAuthorization || !games.some((game) => game.publication))
    ) {
        throw new Error('Game publication requires strict read authorization and a public projection.');
    }
    const bindings = configuration.group.roomOwnedAppDataBindings;
    const applications = new Set<string>();
    for (const { binding } of games) {
        requireRoomOwnedAppDataBinding(bindings, binding);
        // AppInbox turn types are scoped by application, even across workspaces.
        if (applications.has(binding.applicationId)) {
            throw new Error('Duplicate temporary game application: ' + binding.applicationId);
        }
        applications.add(binding.applicationId);
    }
    const databaseLifecycle = await createDefaultApiV1DatabaseLifecycle({
        database: configuration.database,
        pgliteEvidence: configuration.blackBox.pgliteEvidence,
        statementCensus: undefined
    });
    const rallar = await createDefaultRallarServer({ configuration, databaseLifecycle });
    const dependencies = {
        groups: rallar.runtime.groupsRepository,
        outbox: rallar.runtime.outboxQueueReader,
        appInbox: rallar.appInbox,
        data: rallar.appData.roomOwned(bindings),
        now: Date.now
    };
    const app = new Hono();
    installApiHttpMiddleware(app, {
        http: configuration.http,
        stateApi: configuration.stateApi,
        timing: toTimingOnSink(configuration.observability, createApiTimingSink(configuration.observability))
    });
    for (const game of games) {
        const service = new TemporaryGameService(game, dependencies);
        if (publication && game.publication) {
            registerGamePublicationRoutes(app, {
                scope: game.binding,
                game: service,
                appInbox: rallar.appInbox,
                auth: rallar.runtime.authSessionRepository,
                staticAccounts: new Set(configuration.authentication.staticClients.map((account) => account.clientId)),
                runtime: rallar.runtime.runtimeStateReader,
                database: databaseLifecycle.database,
                now: Date.now,
                createId: () => crypto.randomUUID()
            });
        }
        registerGameRoutes(app, game.binding, service);
    }
    return serveApiApplication({ app, rallar, configuration });
}

function registerGameRoutes<State>(app: Hono, binding: RoomOwnedAppData.Binding, service: TemporaryGameService<State>) {
    const { applicationId, workspaceId } = binding;
    const path = `/api/games/${applicationId}/${workspaceId}/:groupId`;
    app.use(path + '/*', bodyLimit({ maxSize: 16384 }));
    app.use(path, async (context, next) => {
        context.header('Cache-Control', 'private, no-store');
        await next();
    });
    app.get(path, async (context) => {
        try {
            const guest = await requireGuest(context, binding);
            return context.json(await service.readView(guest));
        }
        catch (error) {
            return gameFailure(context, toError(error));
        }
    });
    app.post(path + '/requests/:requestId', async (context) => {
        try {
            const guest = await requireGuest(context, binding);
            const input = await context.req.json().catch(() => null);
            const requestId = context.req.param('requestId');
            if (
                !isApiJsonObject(input) || !hasExactKeys(input, ['action', 'revision']) ||
                typeof input.revision !== 'number' || !Number.isSafeInteger(input.revision) || input.revision < 0 ||
                !isApiMutationRequestId(requestId)
            ) {
                return context.json({ error: 'Invalid turn' }, 400);
            }
            const result = await service.submit(guest, {
                requestId,
                revision: input.revision,
                action: decodeJsonWireValue(input.action),
                traceId: readApiRequestTraceId(context)
            });
            if (result.left) {
                return Response.json({ error: result.left.code }, { status: result.left.status });
            }
            const { revision, error } = result.right!;
            return context.json({ revision, error });
        }
        catch (error) {
            return gameFailure(context, toError(error));
        }
    });
}
