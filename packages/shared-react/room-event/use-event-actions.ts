import { useState } from 'react';

import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';

import { useLobbyReturn } from './use-lobby-return.ts';

export interface PendingAction {
    readonly description: string;
    readonly action: RallarRoomEvent.Action['action'] | 'claim';
}

export function changesHosting(action: PendingAction['action']) {
    return action === 'accept-handover' || action === 'claim-organizer' ||
        action === 'offer-handover' || action === 'cancel-handover';
}

export function useEventActions(event: RallarRoomEvent) {
    const { state, failure, report, disabled } = useLobbyReturn(event);

    const [hostingFailure, reportHosting] = useState('');
    const [pending, setPending] = useState<PendingAction>();
    function begin(description: string, action: PendingAction['action']) {
        report('');
        reportHosting('');
        setPending({ description, action });
    }

    async function act(description: string, command: RallarRoomEvent.Action) {
        begin(description, command.action);
        await event.act(command);
        if (changesHosting(command.action) && event.getState().error) {
            reportHosting('Could not confirm the hosting change. Check who is hosting before trying again.');
            await event.refresh();
        }
    }

    async function takeSeat() {
        const offer = state.view?.offer;
        if (!offer) {
            return;
        }
        begin('taking your seat', 'claim');
        try {
            await event.enterCourt();
            return offer;
        }
        catch {
            await event.refresh();
            report('Could not take that seat. Check your current offer and try again.');
        }
    }
    return { state, actions: { disabled, act }, failure: failure || hostingFailure, pending, begin, takeSeat };
}
