import { useEffect, useEffectEvent } from 'react';

import { useSessionEnd } from '../private/use-session-end.ts';
import { watchWaitingRoom, type TableRoom } from '../table-room.ts';

interface ClosedRoom {
    readonly table: TableRoom;
    readonly waiting: boolean;
    closed(): void;
    lose(): void;
}

/** Notices that the host closed the table without the table server, which a page that was away never hears from. */
export function useClosedRoom({ table, waiting, closed, lose }: ClosedRoom) {
    const end = useEffectEvent(closed);
    const disconnect = useEffectEvent(lose);
    useEffect(() => {
        if (waiting) {
            return watchWaitingRoom(table.room, () => end(), () => disconnect());
        }
    }, [waiting, table]);
    useSessionEnd(() => {
        if (table.temporary) {
            closed();
        }
    });
}
