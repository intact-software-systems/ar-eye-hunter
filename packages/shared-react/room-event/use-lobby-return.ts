import { useEffect, useState, useSyncExternalStore } from 'react';

import type { AuthenticatedResource } from '@shared-web/browser/api/authenticated-resource.ts';
import { isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

interface LobbyState extends AuthenticatedResource.State<RoomEvent.View | null> {
    /** The lobby could not be read just now, and the view is what the guest saw before. */
    readonly isStale: boolean;
}

/** A failure that stands until the page has come back into its room. */
interface LobbyFailure {
    readonly text: string;
    readonly returns: number;
}

/**
 * The lobby as the guest sees it. A cut keeps what was shown, and the page reads the lobby again once it is back. A read
 * that fails while the connection stands shows no lobby, because nobody knows whether the guest still has access.
 */
function useLobbyState(event: RallarRoomEvent, link: GuestLobbyConnection.State): LobbyState {
    const [{ current, lastView }, setState] = useState(() => {
        const initial = event.getState();
        return { current: initial, lastView: initial.view };
    });
    useEffect(
        () => event.onChange((next) => setState((shown) => ({ current: next, lastView: next.view ?? shown.lastView }))),
        [event]
    );
    const failure = event.getReadFailure();
    const isCut = link.isReturning || !navigator.onLine;
    const isStale = isCut && !current.view && !!lastView && failure !== undefined && isTemporaryApiFailure(failure);
    return { ...current, view: isStale ? lastView : current.view, isStale };
}

export function useLobbyReturn(event: RallarRoomEvent, connection: GuestLobbyConnection) {
    const link = useSyncExternalStore(connection.onChange, connection.getState);
    const state = useLobbyState(event, link);
    const [seatFailure, setSeatFailure] = useState<LobbyFailure>();
    const [returnFailure, setReturnFailure] = useState<LobbyFailure>();
    // Another tab of the same guest goes to the lobby with the connection it has; only a press takes that from it.
    const isReplaced = link.connection.kind === 'replaced';
    const isReturnBlocked = returnFailure?.returns === link.returns;
    const failure = link.hasMissedLobby
        ? 'Could not return to the lobby yet. This page keeps trying by itself.'
        : [isReplaced ? undefined : returnFailure, seatFailure].find((known) => known?.returns === link.returns)
            ?.text ?? '';
    const { view, busy, retryPending, isStale } = state;
    const offer = view?.offer;
    const open = view && !view.closed;
    const room = rallar.session()?.guestRoom;
    const returning = open && room && room.groupId !== view.lobby.groupId &&
        !(offer?.deadline === null && offer.groupId === room.groupId);
    const canReturn = returning && !busy && !retryPending && !failure && !isStale && !link.isReturning && !isReplaced;
    useEffect(() => {
        if (!canReturn) {
            return;
        }
        void event.returnToLobby().catch(() => {
            setReturnFailure({
                text: 'Could not return to the lobby. Reload to recover your place.',
                returns: connection.getState().returns
            });
            connection.returnByItself();
        });
    }, [event, connection, canReturn]);
    return {
        state,
        link,
        failure,
        report: (text: string) => setSeatFailure(text ? { text, returns: connection.getState().returns } : undefined),
        disabled: busy || retryPending || !!returning || isReturnBlocked || isStale
    };
}
