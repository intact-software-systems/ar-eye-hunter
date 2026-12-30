import type { Context } from 'hono';

/** Rows after this cursor may already be removed, so a page from it could hide a gap. */
export function toExpiredStateEventCursorResponse(context: Context): Response {
    return context.json({
        error: 'Events after this cursor are older than the kept time and may be gone; start again without a cursor.',
        code: 'state-event-cursor-expired'
    }, 410);
}
