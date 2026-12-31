import { stripVTControlCharacters } from 'node:util';

const ADDRESS = /\b(?:https?|wss?|blob):\S+/gu;
/** Letters and digits in one word, as room codes and identifiers have. */
const IDENTIFIER = /\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]+/giu;
const DURATION = /^\d+m?s$/u;
const LONGEST_REASON = 200;

/**
 * An error's first line and the line of this folder it came from, without addresses, invitations or room codes: the
 * later lines of a Playwright error quote what the page held.
 */
export function toPublicReason(error: Error): string {
    const [firstLine] = stripVTControlCharacters(error.message).split('\n');
    const message = firstLine.replace(ADDRESS, '<address>')
        .replace(IDENTIFIER, (word) => DURATION.test(word) ? word : '<identifier>')
        .slice(0, LONGEST_REASON);
    const place = error.stack?.match(/fifty-players\/(?:\w[\w-]*\/)*[\w-]+\.ts:\d+/u)?.[0];
    return place === undefined ? message : `${message} (${place})`;
}
