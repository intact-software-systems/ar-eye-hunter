import { isApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { matchesNotation } from '../online/matches-notation.ts';
import { shogi, type Position } from './shogi.ts';

const notation = /^(?:[1-9][a-i][1-9][a-i]\+?|[PLNSGBR]\*[1-9][a-i]|declare)$/;

export function isAction(value: unknown): value is string {
    return typeof value === 'string' && notation.test(value);
}

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    return isApiJsonObject(value) && history.every(isAction) && matchesNotation(value, history, shogi);
}
