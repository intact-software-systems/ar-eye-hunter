import { useState } from 'react';

import { useEventActions } from '@shared-react/room-event/use-event-actions.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import { useNightDiagnostics } from '../../diagnostics/night.ts';
import { useTableAlert } from '../alerts/table-alerts-opened.tsx';
import type { GameNightEntry } from '../event.ts';
import type { RoundSelection } from '../use-round.ts';
import { openLobbyTables } from './open-lobby-tables.ts';

type CourtsInput = Pick<Extract<GameNightEntry, { kind: 'active'; }>, 'event' | 'connection' | 'visit'>;

export function useCourts({ event, connection, visit }: CourtsInput) {
    const lobby = useEventActions(event, connection);
    const [selection, select] = useState<RoundSelection>();
    const [requestedClose, requestClose] = useState(false);
    const night = useNightDiagnostics(event, lobby.state.view, rallar.ws);
    const { dismiss } = useTableAlert(event);
    async function act(description: string, command: RallarRoomEvent.Action) {
        requestClose(command.action === 'close');
        await lobby.actions.act(description, command);
        if (command.action === 'decline-offer' || command.action === 'propose') {
            void dismiss();
        }
    }
    async function takeSeat() {
        const offer = await lobby.takeSeat();
        if (offer) {
            night?.record('Claim confirmed');
            void dismiss();
            select({ groupId: offer.groupId, occurrence: offer.occurrence, watch: false });
        }
        else {
            night?.record('Claim unconfirmed');
        }
    }
    /** Shows the lobby in any case; while it cannot be reached it says so itself. */
    async function reopenTables() {
        try {
            await event.returnToLobby();
            await openLobbyTables(visit.lobby.groupId);
        }
        catch {
            await event.refresh();
            connection.returnByItself();
        }
        select(undefined);
    }
    return {
        ...lobby,
        actions: { disabled: lobby.actions.disabled, act },
        selection,
        select,
        takeSeat,
        reopenTables,
        requestedClose,
        night
    };
}
