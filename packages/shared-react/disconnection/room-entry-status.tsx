import { isRoomEntryRefused } from '@shared-web/browser/rooms/entry/is-room-entry-refused.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';

interface RoomEntryStatusProps {
    readonly entry: RallarRoomEntry.State;
    /** The page lost its connection and goes on trying to get back into its room. */
    readonly rejoining: boolean;
    readonly enteringText: string;
}

/** What a game's page says of the room its player enters or is in. */
export function RoomEntryStatus({ entry, rejoining, enteringText }: RoomEntryStatusProps) {
    // One attempt's failure is not the last word while the page goes on trying. A session preview enters no room.
    if (rejoining && entry.destination?.intent === 'join' && !isRoomEntryRefused(entry.failure)) {
        return <p role="status">No connection to the room right now. Still trying to connect you…</p>;
    }
    return (
        <>
            {entry.status === 'joining' && <p role="status">{enteringText}</p>}
            {entry.status === 'entered' && <p aria-live="polite">Entered {entry.destination?.roomRef.groupId}.</p>}
            {entry.failure && <p role="alert">{entry.failure.message}</p>}
        </>
    );
}
