import { OrganizerControls } from '@shared-react/room-event/organizer-controls.tsx';
import type { EventActions } from '@shared-react/room-event/seat-controls.tsx';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { toGameNightLink } from '../read-invitation.ts';
import { GameNightShare } from '../table-invitation.tsx';
import { scope } from '../table-participants.ts';
import { PairDisplay } from './display/pair-display.tsx';
import type { GameNightVisit } from './event.ts';
import { PartyInvitation } from './gathering/party-invitation.tsx';
import { TableNearbyHost } from './gathering/table-nearby-host.tsx';
import { tableRollout } from './table-rollout.ts';

interface TableOrganizerProps extends EventActions {
    readonly view: RoomEvent.View;
    readonly event: RallarRoomEvent;
    readonly visit: GameNightVisit;
}
export function TableOrganizerControls(props: TableOrganizerProps) {
    const { view, visit } = props;
    const opposing = view.matchedActivity !== undefined;
    return (
        <OrganizerControls {...props}>
            {tableRollout.parties && visit.sourceParty && (
                <PartyInvitation
                    source={{ ...scope, groupId: visit.sourceParty }}
                    lobby={visit.lobby}
                    opposing={opposing}
                />
            )}
            {!opposing && <TableNearbyHost roomRef={visit.lobby} subject="Game Night" />}
            <PairDisplay key={view.lobby.groupId} lobbyId={view.lobby.groupId} />
            {!opposing && visit.invitationSecret !== null && <GameNightShare link={toGameNightLink(visit)} />}
        </OrganizerControls>
    );
}
