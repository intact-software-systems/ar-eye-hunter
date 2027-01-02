import { hasApiDenialCode, hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';

/** Why the server let nobody in at a table, in words for the player; undefined for another failure. */
export function toTableRefusal(error: Error): string | undefined {
    if (hasApiDenialCode(error, 'group-full')) {
        return 'This table is full.';
    }
    return [404, 410].some((status) => hasApiErrorStatus(error, status))
        ? 'This table has closed or expired.'
        : toOpenElsewhereRefusal(error);
}

/** One device at a time can hold a seat. */
export function toOpenElsewhereRefusal(error: Error): string | undefined {
    return hasApiDenialCode(error, 'member-session-limit-reached')
        ? 'This game is open on another device. Close it there, or try again in two minutes.'
        : undefined;
}
