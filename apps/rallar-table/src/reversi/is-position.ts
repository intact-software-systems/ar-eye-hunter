import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import type { Seat } from '../table-match.ts';
import {
    computeOutcome,
    hasMove,
    reversi,
    squares,
    type Position
} from './reversi.ts';

export function isAction(value: unknown): value is string {
    return typeof value === 'string' && squares.includes(value);
}

export function isPosition(value: unknown): value is Position {
    if (!isApiJsonObject(value)) {
        return false;
    }
    const { side, board, passed, result } = value;
    if ((side !== 0 && side !== 1) || !isApiJsonObject(board)) {
        return false;
    }
    for (const [square, piece] of Object.entries(board)) {
        if (!isAction(square) || (piece !== 0 && piece !== 1)) {
            return false;
        }
    }
    if (!Object.keys(reversi.initial().board).every((square) => Object.hasOwn(board, square))) {
        return false;
    }
    const position: Position = { side, board: board as Record<string, Seat> };
    const opponent = side === 0 ? 1 : 0;
    if (hasMove(position)) {
        return result === undefined &&
            (passed === undefined || (passed === opponent && !hasMove({ ...position, side: opponent })));
    }
    if (!isApiJsonObject(result) || passed !== undefined || hasMove({ ...position, side: opponent })) {
        return false;
    }
    const outcome = computeOutcome(position);
    return result.winner === outcome.winner && result.reason === outcome.reason;
}
