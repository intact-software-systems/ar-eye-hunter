import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import { requireRoomOwnedAppDataBinding, type RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import { TemporaryGameService, type TemporaryGame } from '@shared-server/game/temporary-game.ts';
import { decodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { isApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readApiV1Configuration } from '../configuration/read-api-v1-configuration.ts';
import { createApiProcessConfigurationInput } from '../runtime/create-api-process-configuration-input.ts';
import { startConfiguredApi, type ConfiguredApi } from '../runtime/start-configured-api.ts';
import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { gameFailure, requireGuest } from './game-http.ts';
import { registerGamePublicationRoutes } from './register-game-publication-routes.ts';

export async function serveTemporaryGame<States extends [object, ...object[]]>(
    ...games: { [Index in keyof States]: TemporaryGame<States[Index]>; }
) {
    const input = createApiProcessConfigurationInput();
    const configuration = await readApiV1Configuration(input);
    if (!configuration.stateApi.strictReadAuthorization && games.some((game) => game.publication)) {
        throw new Error('Game publication requires strict read authorization.');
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
    return startConfiguredApi(configuration, (api) => {
        for (const game of games) {
            installTemporaryGame(api, game);
        }
    });
}

export function installTemporaryGame<State>(api: ConfiguredApi, game: TemporaryGame<State>) {
    const { app, configuration, rallar, databaseLifecycle } = api;
    const dependencies = {
        groups: rallar.runtime.groupsRepository,
        outbox: rallar.runtime.outboxQueueReader,
        appInbox: rallar.appInbox,
        data: rallar.appData.roomOwned(configuration.group.roomOwnedAppDataBindings),
        now: Date.now
    };
    const service = new TemporaryGameService(game, dependencies);
    if (game.publication) {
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
