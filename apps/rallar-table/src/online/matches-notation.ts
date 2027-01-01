import type { ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';
import {
    arePlainJsonValuesEqual,
    isPlainJsonValue
} from '../../../../packages/shared/repository/compare-plain-json.ts';

import type { TableRules, TurnState } from '../table-match.ts';

// For games whose complete action is also their canonical history notation.
export function matchesNotation<P extends TurnState>(
    value: ApiJsonObject,
    history: readonly string[],
    rules: TableRules<P, string>
): boolean {
    let expected = rules.initial();
    for (const action of history) {
        const next = rules.apply(expected, action).right;
        if (!next || rules.describe(action, expected, next) !== action) {
            return false;
        }
        expected = next;
    }
    // Compare from the replayed tree to bound traversal by the game schema.
    return isPlainJsonValue(expected) && arePlainJsonValuesEqual(expected, value) && isPlainJsonValue(value);
}
