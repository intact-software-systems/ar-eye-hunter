import { isApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import type { Action, Position } from './morris.ts';

export function isAction(value: unknown): value is Action {
    return isApiJsonObject(value) && isPoint(value.to) && (value.from === null || isPoint(value.from)) &&
        (value.remove === null || isPoint(value.remove));
}

export function isPosition(value: unknown): value is Position {
    if (!isApiJsonObject(value)) {
        return false;
    }
    const { side, board, reserves, prior, result } = value;
    if (
        (side !== 0 && side !== 1) || !Array.isArray(board) || board.length !== 24 || !Array.isArray(reserves) ||
        reserves.length !== 2
    ) {
        return false;
    }
    const [ivory, onyx] = reserves;
    if (!isReserve(ivory) || !isReserve(onyx) || ((ivory || onyx) && onyx - ivory !== side)) {
        return false;
    }
    if (
        !Array.isArray(prior) || prior.length > 100 ||
        !prior.every((key) => typeof key === 'string' && /^[01][01-]{24}$/.test(key))
    ) {
        return false;
    }
    if (
        result !== undefined &&
        (!isApiJsonObject(result) || typeof result.reason !== 'string' ||
            (result.winner !== 'draw' && result.winner !== 0 && result.winner !== 1))
    ) {
        return false;
    }
    const totals = [ivory, onyx];
    for (const piece of board) {
        if (piece === null) {
            continue;
        }
        if (piece !== 0 && piece !== 1) {
            return false;
        }
        totals[piece]++;
    }
    return totals.every((count) => count <= 9 && count >= (result ? 2 : 3));
}

function isPoint(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 24;
}

function isReserve(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 9;
}
