import { isApiJsonObject, type ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import type { Outcome } from '../table-match.ts';

export function matchesOutcome(value: ApiJsonValue | undefined, expected: Outcome | undefined): boolean {
    if (!expected) {
        return value === undefined;
    }
    return isApiJsonObject(value) && value.winner === expected.winner && value.reason === expected.reason;
}
