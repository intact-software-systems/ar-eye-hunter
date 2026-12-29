import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

export function useLobbyReturn(event: RallarRoomEvent) {
    const [state, setState] = useState(event.getState());
    const [seatFailure, report] = useState('');
    const [returnFailure, reportReturnFailure] = useState('');
    const failure = returnFailure || seatFailure;
    useEffect(() => event.onChange(setState), [event]);
    const { view, busy, retryPending } = state;
    const offer = view?.offer;
    const open = view && !view.closed;
    const room = rallar.session()?.guestRoom;
    const returning = open && room && room.groupId !== view.lobby.groupId &&
        !(offer?.deadline === null && offer.groupId === room.groupId);
    useEffect(() => {
        if (!returning || busy || retryPending || failure) {
            return;
        }
        void event.returnToLobby().catch(() =>
            reportReturnFailure('Could not return to the lobby. Reload to recover your place.')
        );
    }, [event, returning, busy, retryPending, failure]);
    return { state, failure, report, disabled: busy || retryPending || !!returning || !!returnFailure };
}
