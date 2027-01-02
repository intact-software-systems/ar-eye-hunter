import { useEffect, useEffectEvent, useState } from 'react';

import {
    createRoomViewSender,
    type RallarRoomViewSender
} from '@shared-web/browser/rooms/viewing/rallar-room-view-sender.ts';
import { RallarRoomViewing } from '@shared-web/browser/rooms/viewing/rallar-room-viewing.ts';
import { readPresenceEpochMs } from '@shared-web/browser/rooms/viewing/read-presence-epoch-ms.ts';
import { computeRoomPlayers } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';

/** What the hook needs of the browser object; the `rallar` object fits. */
type RoomViewingBrowser = RallarRoomViewing.Browser & RallarRoomViewSender.Browser;

interface UseRoomViewingInput<State> extends Pick<RallarRoomViewSender.Input<State>, 'room' | 'toView'> {
    readonly browser: RoomViewingBrowser;
    /** What the players agree to show, by the app's own id, for example the match on this page. */
    readonly subjectId: string;
    /** The newest state of that subject. A change is a new object. */
    readonly state: State;
}

/** What the page knows of the room's viewing. `RoomViewingPanel` shows it. */
export interface RoomViewingControls {
    /** Null until it is read. */
    readonly view: RoomViewing.Member | null;
    /** The player's own change that is on its way. */
    readonly underWay: RoomViewingChange['action'] | null;
    /** The player's own change whose answer was lost, so nobody knows here whether the server got it. */
    readonly unanswered: RoomViewingChange['action'] | null;
    readonly error: string | null;
    /** What the page shows now; the players may have agreed to something else. */
    readonly subjectId: string;
    /** False for a spectator, and for anybody else who is no player of the room. */
    readonly isPlayer: boolean;
    readonly agree: () => void;
    readonly withdraw: () => void;
}

type KnownViewing = ReturnType<RallarRoomViewing['getState']> & Pick<RoomViewingControls, 'isPlayer'>;

interface OpenedViewing<State> {
    readonly viewing: RallarRoomViewing;
    readonly sender: RallarRoomViewSender<State>;
}

/**
 * Owns the agreement to show this room and sends its public view while it is open. Use it once, in the component that
 * lives as long as the player is in the room: closing the panel must not stop the view.
 */
export function useRoomViewing<State>(
    { browser, room, toView, subjectId, state }: UseRoomViewingInput<State>
): RoomViewingControls {
    const { applicationId, workspaceId, groupId } = room;
    const toNewestView = useEffectEvent(toView);
    const [opened, setOpened] = useState<OpenedViewing<State>>();
    const [decision, setDecision] = useState<RoomViewingChange['action'] | null>(null);
    const [{ busy, retryPending, ...known }, setKnown] = useState<KnownViewing>(
        { view: null, busy: false, retryPending: false, error: null, isPlayer: false }
    );
    useEffect(() => {
        const roomRef = { applicationId, workspaceId, groupId };
        const viewing = new RallarRoomViewing(browser, roomRef);
        const sender = createRoomViewSender<State>({
            browser,
            room: roomRef,
            viewing,
            toView: (shown) => toNewestView(shown)
        });
        const stopListening = viewing.onChange((state) =>
            setKnown({ ...state, isPlayer: isRoomPlayer(browser, roomRef) })
        );
        setOpened({ viewing, sender });
        void viewing.start();
        return () => {
            stopListening();
            sender.stop();
            viewing.stop();
        };
    }, [browser, applicationId, workspaceId, groupId]);
    useEffect(() => opened?.sender.show(subjectId, state), [opened, subjectId, state]);
    function decide(action: RoomViewingChange['action']): void {
        setDecision(action);
        void (action === 'agree' ? opened?.viewing.agree(subjectId) : opened?.viewing.withdraw());
    }
    return {
        ...known,
        underWay: busy ? decision : null,
        unanswered: retryPending ? decision : null,
        subjectId,
        agree: () => decide('agree'),
        withdraw: () => decide('withdraw')
    };
}

function isRoomPlayer(browser: RoomViewingBrowser, room: GroupRef): boolean {
    const snapshot = browser.rooms.session(room).snapshot();
    const principalId = browser.session()?.clientId;
    return snapshot !== undefined &&
        computeRoomPlayers(snapshot, readPresenceEpochMs(browser))
            .some(({ member }) => member.principalId === principalId);
}
