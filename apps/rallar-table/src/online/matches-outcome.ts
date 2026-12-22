import { isApiJsonObject } from '@shared/api/api-json-value.ts';

import type { Outcome } from '../table-match.ts';

export function matchesOutcome(value: unknown, expected: Outcome | undefined): boolean {
    if (!expected) {
        return value === undefined;
    }
    return isApiJsonObject(value) && value.winner === expected.winner && value.reason === expected.reason;
}
