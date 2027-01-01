import { isApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import { matchesNotation } from '../online/matches-notation.ts';
import { maximumPlies } from './adjudication.ts';
import { xiangqi, type Position } from './xiangqi.ts';

export function isAction(value: unknown): value is string {
    return typeof value === 'string' && /^[a-i][0-9][a-i][0-9]$/.test(value);
}

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    return isApiJsonObject(value) && history.length <= maximumPlies && history.every(isAction) &&
        matchesNotation(value, history, xiangqi);
}
