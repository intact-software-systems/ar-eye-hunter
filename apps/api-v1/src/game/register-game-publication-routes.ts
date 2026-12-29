import type { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import {
    readGamePublications,
    readGamePublicationSettings,
    readGamePublicationView
} from '@shared-server/game/game-publication-reader.ts';
import {
    GamePublicationService,
    type GamePublicationServiceDependencies
} from '@shared-server/game/game-publication-service.ts';
import { requireApiAuthSession } from '@shared-server/http/request-auth-service.ts';
import type { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import {
    decodeGamePublicationIntent,
    gamePublicationPath,
    isGamePublicationId
} from '@shared/api/discovery/game-publication.ts';
import { isApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readApiRequestTraceId } from '../services/read-api-request-trace-id.ts';
import { gameFailure, requireGuest } from './game-http.ts';

interface PublicationRoutes extends GamePublicationServiceDependencies {
    readonly auth: AuthSessionRepository;
}

export function registerGamePublicationRoutes(app: Hono, dependencies: PublicationRoutes) {
    const base = gamePublicationPath(dependencies.scope);
    app.use(base + '/*', async (context, next) => {
        context.header('Cache-Control', 'private, no-store');
        context.header('X-Robots-Tag', 'noindex, nofollow');
        await next();
    });
    app.get(base + '/publications', async (context) => {
        try {
            const account = await requireApiAuthSession(context.req, dependencies.auth);
            return context.json(await readGamePublications(dependencies, account));
        }
        catch (error) {
            return gameFailure(context, toError(error));
        }
    });
    app.get(base + '/publications/:id/:mode', async (context) => {
        try {
            const account = await requireApiAuthSession(context.req, dependencies.auth);
            const id = context.req.param('id');
            const mode = context.req.param('mode');
            if (!isGamePublicationId(id) || mode !== 'watch' && mode !== 'exhibition') {
                return context.json({ error: 'Game unavailable.' }, 404);
            }
            return context.json(await readGamePublicationView(dependencies, account, { id, mode }));
        }
        catch (error) {
            return gameFailure(context, toError(error));
        }
    });
    registerPlayerPublication(app, dependencies, base + '/:groupId/publication');
}

function registerPlayerPublication(app: Hono, dependencies: PublicationRoutes, path: string) {
    const service = new GamePublicationService(dependencies);
    app.get(path, async (context) => {
        try {
            const guest = await requireGuest(context, dependencies.scope);
            return context.json({ settings: await readGamePublicationSettings(dependencies, guest) });
        }
        catch (error) {
            return gameFailure(context, toError(error));
        }
    });
    app.use(path + '/requests/*', bodyLimit({ maxSize: 2048 }));
    app.post(path + '/requests/:requestId', async (context) => {
        try {
            const guest = await requireGuest(context, dependencies.scope);
            const requestId = context.req.param('requestId');
            const intent = await context.req.json().then(decodeGamePublicationIntent).catch(() => null);
            if (!isApiMutationRequestId(requestId) || !intent) {
                return context.json({ error: 'Invalid publication choice.' }, 400);
            }
            const account = intent.action === 'consent' || intent.action === 'publish'
                ? await requireApiAuthSession({
                    header: (name) =>
                        context.req.header(name === 'authorization' ? 'x-account-authorization' : 'x-account-client-id')
                }, dependencies.auth)
                : null;
            const result = await service.submit(guest, account, {
                requestId,
                intent,
                traceId: readApiRequestTraceId(context)
            });
            if (result.left) {
                return Response.json({ error: result.left.code }, { status: result.left.status });
            }
            return context.json({ error: result.right!.error });
        }
        catch (error) {
            return gameFailure(context, toError(error));
        }
    });
}
