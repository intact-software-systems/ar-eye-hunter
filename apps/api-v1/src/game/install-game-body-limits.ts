import type { Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';

const GAME_BODY_BYTES = 16_384;

/** A limit applies while the body is read, so it is installed before any middleware that reads the body. */
export function installGameBodyLimits(app: Hono): void {
    app.use('/api/games/*', bodyLimit({ maxSize: GAME_BODY_BYTES, onError: answerTooLong }));
}

function answerTooLong(context: Context): Response {
    return context.json({ error: 'Request too long.' }, 413);
}
