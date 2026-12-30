import { stripVTControlCharacters } from 'node:util';

const ADDRESS = /\b(?:https?|wss?|blob):\S+/gu;
const LONG_IDENTIFIER = /[\w-]{16,}/gu;
const LONGEST_REASON = 200;

/**
 * An error's first line and the line of this folder it came from, without addresses, invitations or room codes: the
 * later lines of a Playwright error quote what the page held.
 */
export function toPublicReason(error: unknown): string {
    if (!(error instanceof Error)) {
        return 'an error without a message';
    }
    const [firstLine] = stripVTControlCharacters(error.message).split('\n');
    const message = firstLine.replace(ADDRESS, '<address>')
        .replace(LONG_IDENTIFIER, (word) => /\d/u.test(word) ? '<identifier>' : word)
        .slice(0, LONGEST_REASON);
    const place = error.stack?.match(/fifty-players\/(?:\w[\w-]*\/)*[\w-]+\.ts:\d+/u)?.[0];
    return place === undefined ? message : `${message} (${place})`;
}
