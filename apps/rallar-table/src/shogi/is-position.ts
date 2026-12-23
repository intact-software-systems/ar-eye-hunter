import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import { matchesOutcome } from '../online/matches-outcome.ts';
import { shogi, type Position } from './shogi.ts';

const notation = /^(?:[1-9][a-i][1-9][a-i]\+?|[PLNSGBR]\*[1-9][a-i]|declare)$/;

export function isAction(value: unknown): value is string {
    return typeof value === 'string' && notation.test(value);
}

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    if (!isApiJsonObject(value)) {
        return false;
    }
    const { sfen, checked, side, repetitions, result } = value;
    if (!Array.isArray(repetitions) || typeof sfen !== 'string') {
        return false;
    }
    let expected = shogi.initial();
    for (const action of history) {
        if (!isAction(action)) {
            return false;
        }
        const next = shogi.apply(expected, action).right;
        if (!next) {
            return false;
        }
        expected = next;
    }
    return expected.sfen === sfen && expected.checked === checked && expected.side === side &&
        expected.repetitions.length === repetitions.length &&
        expected.repetitions.every((entry, index) => {
            const occurrence = repetitions[index];
            return isApiJsonObject(occurrence) && entry.sfen === occurrence.sfen &&
                entry.checked === occurrence.checked;
        }) && matchesOutcome(result, expected.result);
}
