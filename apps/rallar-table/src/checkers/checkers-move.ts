import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';

import { playTurn, resign, type Match } from '../table-match.ts';
import { checkers, type Position, type Side } from './checkers.ts';
import { isPath } from './is-path.ts';

/** What a seated player adds to a room's move list. */
export type CheckersMove = { readonly path: readonly string[]; } | { readonly resign: true; };

/** The same match when the rules do not allow the move, or the value is none. */
export function applyCheckersMove(match: Match<Position>, side: Side, value: ApiJsonValue): Match<Position> {
    if (!isApiJsonObject(value)) {
        return match;
    }
    if (hasExactKeys(value, ['resign']) && value.resign === true) {
        return resign(match, side);
    }
    return hasExactKeys(value, ['path']) && isPath(value.path)
        ? playTurn(checkers, match, { id: match.id, revision: match.revision, seat: side, action: value.path })
        : match;
}
