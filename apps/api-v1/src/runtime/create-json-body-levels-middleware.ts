import type { MiddlewareHandler } from 'hono';

import { exceedsJsonLevels } from '@shared/encoding/exceeds-json-levels.ts';

import { createApiMutationFailure } from '../routes/api-mutation-route-failure.ts';

/** The API stores and answers a value of this many levels; room metadata and checkpoints hold what an app chooses. */
const MAX_JSON_BODY_LEVELS = 1_000;

/** Refuses a body of more levels before a route parses it, for every route of a server. */
export function createJsonBodyLevelsMiddleware(): MiddlewareHandler {
    return async (context, next) => {
        const text = context.req.raw.body === null ? '' : await context.req.text().catch(leaveToRoute);
        if (!exceedsJsonLevels(text, MAX_JSON_BODY_LEVELS)) {
            return await next();
        }
        const failure = createApiMutationFailure({
            code: 'json-too-many-levels',
            status: 400,
            message: `A JSON body has at most ${MAX_JSON_BODY_LEVELS} levels of arrays and objects`
        });
        return context.json(failure, 400);
    };
}

/** The route reads the same body, meets the same error and answers it in its own form. */
function leaveToRoute(): string {
    return '';
}
