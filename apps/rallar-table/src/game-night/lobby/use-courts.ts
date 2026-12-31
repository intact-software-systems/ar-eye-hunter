import { useState } from 'react';

import { useEventActions } from '@shared-react/room-event/use-event-actions.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import { useNightDiagnostics } from '../../diagnostics/night.ts';
import { useTableAlert } from '../alerts/table-alerts-opened.tsx';
import type { RoundSelection } from '../use-round.ts';

export function useCourts(event: RallarRoomEvent) {
    const lobby = useEventActions(event);
    const [selection, select] = useState<RoundSelection>();
    const night = useNightDiagnostics(event, lobby.state.view, rallar.ws);
    const { dismiss } = useTableAlert(event);
    async function act(description: string, command: RallarRoomEvent.Action) {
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
    return { ...lobby, actions: { disabled: lobby.actions.disabled, act }, selection, select, takeSeat, night };
}
