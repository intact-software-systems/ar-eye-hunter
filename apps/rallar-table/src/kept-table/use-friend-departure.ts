import { useEffect, useEffectEvent } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';

import type { TableRoom } from '../table-room.ts';
import { hasFriendLeft } from './kept-table.ts';

/** Notices that the friend ended the table, also while this page was away. `hasFriend`: the other seat was taken. */
export function useFriendDeparture({ room, temporary }: TableRoom, hasFriend: boolean, departed: () => void) {
    const end = useEffectEvent(departed);
    const check = useEffectEvent(() => {
        const snapshot = room.snapshot();
        const me = rallar.session()?.clientId;
        if (snapshot && me && (snapshot.group.status !== 'active' || (hasFriend && hasFriendLeft(snapshot, me)))) {
            departed();
        }
    });
    useEffect(() => rallar.rooms.onChange(() => check(), { emitCurrent: false }), [room]);
    useEffect(() => check(), [hasFriend, room]);
    useEffect(() => {
        // A private table that closes takes the guest's session with it.
        if (temporary) {
            return rallar.auth.onChange(({ authenticated }) => {
                if (!authenticated) {
                    end();
                }
            }, { emitCurrent: false });
        }
    }, [temporary]);
}
