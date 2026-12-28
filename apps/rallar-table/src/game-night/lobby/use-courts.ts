import { useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import { useNightDiagnostics } from '../../diagnostics/night.ts';
import { useTableAlert } from '../alerts/table-alerts-opened.tsx';
import type { EventActions } from '../seating.tsx';
import type { RoundSelection } from '../use-round.ts';
import { useLobbyReturn } from './use-lobby-return.ts';

export interface PendingAction {
    readonly description: string;
    readonly action: RallarRoomEvent.Action['action'] | 'claim';
}

export function changesHosting(action: PendingAction['action']) {
    return action === 'accept-handover' || action === 'claim-organizer' ||
        action === 'offer-handover' || action === 'cancel-handover';
}

export function useCourts(event: RallarRoomEvent) {
    const { state, failure, report, disabled } = useLobbyReturn(event);
    const [selection, select] = useState<RoundSelection>();
    const [hostingFailure, reportHosting] = useState('');
    const [pending, setPending] = useState<PendingAction>();
    const night = useNightDiagnostics(event, state.view, rallar.ws);
    const { dismiss } = useTableAlert(event);

    function begin(description: string, action: PendingAction['action']) {
        report('');
        reportHosting('');
        setPending({ description, action });
    }

    async function act(description: string, command: RallarRoomEvent.Action) {
        begin(description, command.action);
        await event.act(command);
        if (command.action === 'decline-offer' || command.action === 'propose') {
            void dismiss();
        }
        if (changesHosting(command.action) && event.getState().error) {
            reportHosting('Could not confirm the hosting change. Check who is hosting before trying again.');
            await event.refresh();
        }
    }
    const actions: EventActions = { disabled, act };

    async function takeSeat() {
        const offer = state.view?.offer;
        if (!offer) {
            return;
        }
        begin('taking your seat', 'claim');
        try {
            await event.enterCourt();
            night?.record('Claim confirmed');
            void dismiss();
            select({ groupId: offer.groupId, occurrence: offer.occurrence, watch: false });
        }
        catch {
            night?.record('Claim unconfirmed');
            await event.refresh();
            report('Could not take that seat. Check your current offer and try again.');
        }
    }

    return { state, actions, pending, failure: failure || hostingFailure, selection, select, takeSeat, begin, night };
}
