import { rallar } from '@shared-web/browser/rallar.ts';
import type { ApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { RoomViewingPanel, type RoomViewingPanelProps } from '../room-viewing/room-viewing-panel.tsx';
import { useRoomViewing } from '../room-viewing/use-room-viewing.ts';
import type { RoomMatch } from './use-room-match.ts';

interface ShownMatch extends Omit<RoomViewingPanelProps, 'viewing'> {
    readonly room: GroupRef;
    /** What people outside the room see of the match that these moves make. Pure. */
    readonly toView: (moves: readonly RoomMoveList.Move[]) => ApiJsonObject;
}

interface RoomMatchViewingProps extends ShownMatch {
    readonly match: Pick<RoomMatch, 'seatEnd'> & {
        readonly view: Pick<RoomMatch['view'], 'listId' | 'moves' | 'status'>;
    };
}

interface OpenMatchViewingProps extends ShownMatch {
    readonly listId: string;
    readonly moves: readonly RoomMoveList.Move[];
}

/**
 * Lets the players of the match on this page agree that others watch it. Each match needs an agreement of its own. There
 * is nothing to agree to before the match is open, for a seat that has ended, or for a match that this page cannot read.
 */
export function RoomMatchViewing({ match: { view, seatEnd }, ...shown }: RoomMatchViewingProps) {
    const { listId, moves, status } = view;
    return listId === null || status === 'rules-differ' || seatEnd !== null
        ? null
        : <OpenMatchViewing {...shown} listId={listId} moves={moves} />;
}

function OpenMatchViewing({ room, toView, listId, moves, ...panel }: OpenMatchViewingProps) {
    const viewing = useRoomViewing({ browser: rallar, room, subjectId: listId, state: moves, toView });
    // Somebody who only watches in the room has nothing to decide.
    return viewing.isPlayer || viewing.canWithdraw ? <RoomViewingPanel {...panel} viewing={viewing} /> : null;
}
