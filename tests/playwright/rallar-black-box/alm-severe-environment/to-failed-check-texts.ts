import type { AlmLaneCellClaim } from '../alm-lane-cell/check-alm-lane-cell-evidence.ts';

/** Empty for a claim that holds. The claim of a recipe that did not pass already holds the recipe's own error. */
export function toFailedCheckTexts({ claim, actual, expected }: AlmLaneCellClaim): readonly string[] {
    if (typeof actual === 'object') {
        return actual.map((issue) => `${claim}: ${issue}`);
    }
    if (actual === expected) {
        return [];
    }
    return [typeof actual === 'boolean' ? claim : `${claim}: ${actual}, not ${expected}`];
}
