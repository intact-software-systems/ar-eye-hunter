import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { GroupSnapshot } from '@shared-web/browser/rooms/room-group-state-translation.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

/**
 * The room of this page's seat as its events last told it. It stays through an outage, although the browser forgets a
 * room that it has not heard of for a minute. Undefined until the page first knows its room.
 */
export function useRoomSnapshot(roomRef: GroupRef): GroupSnapshot | undefined {
    const [known, setKnown] = useState(() => rallar.rooms.session(roomRef).snapshot());
    useEffect(
        () => rallar.rooms.onChange(() => setKnown((last) => rallar.rooms.session(roomRef).snapshot() ?? last)),
        [roomRef]
    );
    return known && isSameGroupRef(known.group, roomRef) ? known : undefined;
}
