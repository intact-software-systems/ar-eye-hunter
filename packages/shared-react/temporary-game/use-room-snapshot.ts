import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupSnapshot } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

/** The room of this page's seat as its events tell it. Undefined while the page does not know its room. */
export function useRoomSnapshot(roomRef: GroupRef): GroupSnapshot | undefined {
    const [snapshot, setSnapshot] = useState(() => rallar.rooms.session(roomRef).snapshot());
    useEffect(
        () => rallar.rooms.onChange(() => setSnapshot(rallar.rooms.session(roomRef).snapshot())),
        [roomRef]
    );
    return snapshot;
}
