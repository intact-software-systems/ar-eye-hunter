import { useEffect, useEffectEvent, useState } from 'react';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

export interface LeaveAfterMove {
    /** The player chose to leave while a move is on its way, so the page waits for it or for another choice. */
    readonly isWaiting: boolean;
    leave(): void;
    stay(): void;
}

/** Leaving ends the page's connection, and with it a move that the server does not have yet. A refused move stays in view. */
export function useLeaveAfterMove({ ownMove, refusal }: RoomMatchView, leave: () => void): LeaveAfterMove {
    const [isLeaving, setLeaving] = useState(false);
    const isUnsent = ownMove !== null;
    const finish = useEffectEvent(() => {
        setLeaving(false);
        if (refusal === null) {
            leave();
        }
    });
    useEffect(() => {
        if (isLeaving && !isUnsent) {
            finish();
        }
    }, [isLeaving, isUnsent]);
    return {
        isWaiting: isLeaving && isUnsent,
        leave: () => isUnsent ? setLeaving(true) : leave(),
        stay: () => setLeaving(false)
    };
}
