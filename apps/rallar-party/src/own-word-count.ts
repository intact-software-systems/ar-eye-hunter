import { useState } from 'react';

import { highestBeaconCount } from './replay-beacon-race.ts';

/** Names one heat of one race of one room. */
export interface BeaconHeatId {
    readonly groupId: string;
    readonly listId: string;
    readonly heat: number;
}

const keyPrefix = 'beacon-dash.words/';

/** This player's completed words of a heat. The tab keeps them, so a reload loses none. Mount it anew for each heat. */
export function useOwnWordCount(heat: BeaconHeatId) {
    const key = keyPrefix + JSON.stringify([heat.groupId, heat.listId, heat.heat]);
    const [count, setCount] = useState(() => readWordCount(key));
    function addWord() {
        const next = Math.min(count + 1, highestBeaconCount);
        writeWordCount(key, next);
        setCount(next);
    }
    return { count, addWord };
}

function readWordCount(key: string): number {
    try {
        const count = Number(sessionStorage.getItem(key));
        return Number.isInteger(count) && count >= 0 && count <= highestBeaconCount ? count : 0;
    }
    catch {
        return 0;
    }
}

/** Keeps this heat only, because an earlier one no longer takes a score. */
function writeWordCount(key: string, count: number): void {
    try {
        Object.keys(sessionStorage)
            .filter((stored) => stored.startsWith(keyPrefix) && stored !== key)
            .forEach((stored) => sessionStorage.removeItem(stored));
        sessionStorage.setItem(key, String(count));
    }
    catch {
        // A browser without storage still counts until the page reloads.
    }
}
