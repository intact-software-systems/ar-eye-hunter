import { useEffect, useEffectEvent, useState } from 'react';

import type { RallarConnectionOperations } from '@shared-web/browser/rallar-connection-facade.ts';
import {
    createRoomViewSender,
    type RallarRoomViewSender
} from '@shared-web/browser/rooms/viewing/rallar-room-view-sender.ts';
import { RallarRoomViewing } from '@shared-web/browser/rooms/viewing/rallar-room-viewing.ts';
import { computeRoomPlayers } from '@shared/api/group-presence/present-room-players.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomViewing } from '@shared/api/room-viewing/room-viewing.ts';

/** What the hook needs of the browser object; the `rallar` object fits. */
type RoomViewingBrowser =
    & RallarRoomViewing.Browser
    & RallarRoomViewSender.Browser
    & Pick<RallarConnectionOperations, 'deadlineAfter'>;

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
    readonly busy: boolean;
    readonly error: string | null;
    /** What the page shows now; the players may have agreed to something else. */
    readonly subjectId: string;
    /** False for a spectator, and for anybody else who is no player of the room. */
    readonly isPlayer: boolean;
    readonly agree: () => void;
    readonly withdraw: () => void;
}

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
    const [known, setKnown] = useState<Pick<RoomViewingControls, 'view' | 'busy' | 'error' | 'isPlayer'>>(
        { view: null, busy: false, error: null, isPlayer: false }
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
        const stopListening = viewing.onChange(({ view, busy, error }) =>
            setKnown({ view, busy, error, isPlayer: isRoomPlayer(browser, roomRef) })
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
    return {
        ...known,
        subjectId,
        agree: () => void opened?.viewing.agree(subjectId),
        withdraw: () => void opened?.viewing.withdraw()
    };
}

/** By the server's time, because a guest's seat has an end. The device's own time serves until the page knows that one. */
function isRoomPlayer(browser: RoomViewingBrowser, room: GroupRef): boolean {
    const snapshot = browser.rooms.session(room).snapshot();
    const principalId = browser.session()?.clientId;
    return snapshot !== undefined &&
        computeRoomPlayers(snapshot, browser.deadlineAfter(0) ?? Date.now())
            .some(({ member }) => member.principalId === principalId);
}
