import { useState } from 'react';

import { Try } from '@shared/resilience/Either.ts';

const RETURNED_OUTCOME_KEY = 'ar-eye-hunter.arena.returned-outcome';

/**
 * The id of the last outcome this tab's player returned from. A return made while the page holds its reload signal is
 * kept in the tab's sessionStorage across the reload it starts: the reloaded page's tournament still holds that match,
 * and its result must not show again (D1116 Q8). Any other return is kept only in the page, so a reload by hand shows
 * the result again. Every outcome has its own id, so a later result shows. A tab that refuses its storage remembers
 * nothing and shows the result again.
 */
export function useReturnedArenaOutcome(): readonly [
    string | undefined,
    (outcomeId: string, keptAcrossReload: boolean) => void
] {
    const [returnedFrom, setReturnedFrom] = useState(readReturnedArenaOutcome);
    return [returnedFrom, (outcomeId, keptAcrossReload) => {
        setReturnedFrom(outcomeId);
        if (keptAcrossReload) {
            Try.compute(() => sessionStorage.setItem(RETURNED_OUTCOME_KEY, outcomeId));
        }
    }];
}

function readReturnedArenaOutcome(): string | undefined {
    return Try.compute(() => sessionStorage.getItem(RETURNED_OUTCOME_KEY)).fold(
        () => undefined,
        (stored) => stored ?? undefined
    );
}
