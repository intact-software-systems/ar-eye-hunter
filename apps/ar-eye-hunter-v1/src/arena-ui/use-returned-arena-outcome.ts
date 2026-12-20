import { useState } from 'react';

import { Try } from '@shared/resilience/Either.ts';

const RETURNED_OUTCOME_KEY = 'ar-eye-hunter.arena.returned-outcome';

/**
 * The id of the last outcome this tab's player returned from. Each return is kept in the tab's sessionStorage, and a
 * page honours it only when a signal reloaded it (`PageReloadAtSafePoint.wasOpenedBySignal`): the reloaded page's
 * tournament still holds that match, and its result must not show again (D1116 Q8), whether the signal came before
 * the return or after it. A reload by hand shows the result again. Every outcome has its own id, so a later result
 * shows. A tab that refuses its storage remembers nothing and shows the result again.
 */
export function useReturnedArenaOutcome(openedBySignal: boolean): readonly [
    string | undefined,
    (outcomeId: string) => void
] {
    const [returnedFrom, setReturnedFrom] = useState(() => openedBySignal ? readReturnedArenaOutcome() : undefined);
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
