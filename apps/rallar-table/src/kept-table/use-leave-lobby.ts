import { useState } from 'react';

import { gameNightNavigation, type FriendVisit } from '../game-night/game-night-navigation.ts';
import type { HeldTable } from './held-table.ts';

/** The player goes on after this time even when the server has not confirmed that they left or ended the table. */
const longestLeaveMs = 3_000;

interface LeaveLobbyPort {
    readonly held: HeldTable;
    /** The table of a tapped notification, which a fresh page opens instead of the library. */
    readonly tapped: FriendVisit | undefined;
    /** Opens the library on this page. */
    openLibrary(): void;
    /** The page gave up the end of the table, or the end failed. */
    endUnconfirmed(): void;
}

/**
 * The way out of a lobby. An end under way keeps the player on the leaving screen, and with it the connection from every
 * other lobby and sign-in.
 */
export function useLeaveLobby({ held, tapped, openLibrary, endUnconfirmed }: LeaveLobbyPort) {
    const [isLeaving, setLeaving] = useState(false);
    const [isGuest, setGuest] = useState(() => !!gameNightNavigation.friendTable?.privateSeat);
    const [closed] = useState(() => Promise.withResolvers<void>());
    async function settle() {
        setLeaving(true);
        const limit = new Promise<void>((resolve) => setTimeout(resolve, longestLeaveMs));
        if (!await held.confirmEnd(limit)) {
            endUnconfirmed();
            setLeaving(false);
            return;
        }
        await Promise.race([closed.promise, limit]);
        if (isGuest) {
            openFreshPage(tapped);
        }
        else {
            openLibrary();
        }
    }
    return {
        isLeaving,
        leave: () => isGuest || held.isEnding ? void settle() : openLibrary(),
        becameGuest: () => setGuest(true),
        closed: closed.resolve
    };
}

/** Only a fresh page brings the stored login back. It loads before the player can open anything else. */
function openFreshPage(tapped: FriendVisit | undefined) {
    if (tapped) {
        gameNightNavigation.reopenAtTable(tapped);
    }
    else {
        gameNightNavigation.returnToLibrary(false);
    }
}
