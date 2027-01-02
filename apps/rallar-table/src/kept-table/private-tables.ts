import { useEffect, useState } from 'react';

import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { readGuestEventAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';

import { forgetRoomVisit, useDatedRoomVisits, type RoomVisit } from '../game-night/game-night-visits.ts';
import { scope } from '../table-participants.ts';
import type { RunningTable } from './running-tables.ts';

/** The guest's private tables to return to, newest first. Only this browser knows them. */
export function usePrivateTables(): readonly RunningTable[] {
    const visits = useDatedRoomVisits(true, 'friend-table');
    const [tables, setTables] = useState<readonly RunningTable[]>([]);
    useEffect(() => {
        const lifetime = new AbortController();
        void Promise.all(visits.map(readPrivateTable)).then((read) => {
            if (!lifetime.signal.aborted) {
                setTables(read.filter((table) => table !== undefined));
            }
        });
        return () => lifetime.abort();
    }, [visits]);
    return tables;
}

/** Undefined when the time of the seat is over. The library then forgets the visit too. */
async function readPrivateTable({ groupId, atEpochMs }: RoomVisit): Promise<RunningTable | undefined> {
    if (await isSeatOver(groupId)) {
        await forgetRoomVisit('friend-table', groupId);
        return undefined;
    }
    return { visit: { groupId, series: '', privateSeat: 'playing' }, openedAtEpochMs: atEpochMs, friend: undefined };
}

async function isSeatOver(groupId: string): Promise<boolean> {
    try {
        // The seat was saved under the address that the lobby gives Rallar. The library itself does not set Rallar up.
        const access = await readGuestEventAccess(guestRoomProofKey({ ...scope, groupId }, location.origin));
        return access !== null && access.expiresAtEpochMs <= Date.now();
    }
    catch {
        // Nobody knows while the storage cannot be read. Opening the table then says what is wrong.
        return false;
    }
}
