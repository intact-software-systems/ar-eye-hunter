import { useState } from 'react';

import { Try } from '@shared/resilience/Either.ts';

const RETURNED_OUTCOME_KEY = 'ar-eye-hunter.arena.returned-outcome';

/**
 * The id of the last outcome this tab's player returned from, which the tab's sessionStorage keeps across a reload: the
 * reloaded page's tournament still holds that match, and its result must not show again (D1116 Q8). Every outcome has
 * its own id, so a later result shows. A tab that refuses its storage remembers nothing and shows the result again.
 */
export function useReturnedArenaOutcome(): readonly [string | undefined, (outcomeId: string) => void] {
    const [returnedFrom, setReturnedFrom] = useState(readReturnedArenaOutcome);
    return [returnedFrom, (outcomeId) => {
        setReturnedFrom(outcomeId);
        Try.compute(() => sessionStorage.setItem(RETURNED_OUTCOME_KEY, outcomeId));
    }];
}

function readReturnedArenaOutcome(): string | undefined {
    return Try.compute(() => sessionStorage.getItem(RETURNED_OUTCOME_KEY)).fold(
        () => undefined,
        (stored) => stored ?? undefined
    );
}
