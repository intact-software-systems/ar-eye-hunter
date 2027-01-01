import { Chess } from 'chess.js';

import { isApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { matchesOutcome } from '../online/matches-outcome.ts';
import { toPosition, type Position } from './chess.ts';

const notation = /^(?:O-O(?:-O)?|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|(?:[a-h]x)?[a-h](?:[2-7]|[18]=[QRBN]))[+#]?$/;

export function isAction(value: unknown): value is string {
    return typeof value === 'string' && notation.test(value);
}

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    if (!isApiJsonObject(value)) {
        return false;
    }
    const { fen, repetitions, side, result } = value;
    if (typeof fen !== 'string' || !Array.isArray(repetitions)) {
        return false;
    }
    const game = new Chess();
    let expected = toPosition(game, []);
    for (const san of history) {
        if (expected.result || !isAction(san)) {
            return false;
        }
        try {
            // Strict parsing still tolerates incorrect check suffixes.
            if (game.move(san, { strict: true }).san !== san) {
                return false;
            }
        }
        catch {
            return false;
        }
        expected = toPosition(game, expected.repetitions);
    }
    if (
        expected.fen !== fen || expected.side !== side || expected.repetitions.length !== repetitions.length ||
        expected.repetitions.some((key, index) => key !== repetitions[index])
    ) {
        return false;
    }
    return matchesOutcome(result, expected.result);
}
