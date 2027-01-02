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
        readonly view: Pick<RoomMatch['view'], 'list' | 'moves' | 'status'>;
    };
}

/**
 * Lets the players of the match on this page agree that others watch it. Each match needs an agreement of its own. While
 * the page cannot read a match, it offers no agreement and sends nothing, and shows one that the player already made: the
 * other players' pages may go on sending. With the seat also its agreement ends.
 */
export function RoomMatchViewing({ match: { view, seatEnd }, ...shown }: RoomMatchViewingProps) {
    return seatEnd === null ? <SeatedMatchViewing {...shown} view={view} /> : null;
}

function SeatedMatchViewing(
    { room, toView, view, ...panel }: ShownMatch & Pick<RoomMatchViewingProps['match'], 'view'>
) {
    const subjectId = view.status === 'rules-differ' ? null : view.list?.listId ?? null;
    const viewing = useRoomViewing({ browser: rallar, room, subjectId, state: view.moves, toView });
    // Somebody who only watches in the room has nothing to decide.
    return viewing.canWithdraw || (viewing.isPlayer && subjectId !== null)
        ? <RoomViewingPanel {...panel} viewing={viewing} />
        : null;
}
