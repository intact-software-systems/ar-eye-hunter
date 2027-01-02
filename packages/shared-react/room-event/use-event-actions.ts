import { useEffect, useState } from 'react';

import { isDefinitiveApiMutationFailure } from '@shared-web/browser/api/is-definitive-api-mutation-failure.ts';
import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import type { RoomEvent } from '@shared/api/room-events/room-event.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { useLobbyReturn } from './use-lobby-return.ts';

export interface PendingAction {
    readonly description: string;
    readonly action: RallarRoomEvent.Action['action'] | 'claim';
}

export function changesHosting(action: PendingAction['action']) {
    return action === 'accept-handover' || action === 'claim-organizer' ||
        action === 'offer-handover' || action === 'cancel-handover';
}

export function useEventActions(event: RallarRoomEvent, connection: GuestLobbyConnection) {
    const { state, link, failure, report, disabled } = useLobbyReturn(event, connection);

    const [actionFailure, reportAction] = useState('');
    const [pending, setPending] = usePendingAction(!state.busy && !state.retryPending);
    function begin(description: string, action: PendingAction['action']) {
        report('');
        reportAction('');
        setPending({ description, action });
    }

    async function act(description: string, command: RallarRoomEvent.Action) {
        begin(description, command.action);
        await event.act(command);
        reportAction(await readActionFailure(event, { description, action: command.action }));
    }

    /** The first answer was lost, so a refusal now does not tell whether the action was done. */
    async function retry() {
        await event.retry();
        if (pending && await readActionFailure(event, pending)) {
            reportAction('Could not confirm ' + pending.description + '. Check the lobby before trying again.');
        }
    }

    /** Reads the lobby anew, as a reload would, without leaving the page. */
    async function reopen() {
        reportAction('');
        event.stop();
        await event.start();
    }

    async function takeSeat() {
        const offer = state.view?.offer;
        if (!offer) {
            return;
        }
        begin('taking your seat', 'claim');
        const failure = await claimCourt(event, offer);
        if (!failure) {
            return offer;
        }
        report(failure);
        connection.returnIfLost();
    }
    return {
        state,
        link,
        actions: { disabled, act },
        failure: failure || actionFailure,
        pending,
        begin,
        retry,
        reopen,
        takeSeat
    };
}

/** The action on its way, forgotten once the event has settled it. */
function usePendingAction(isSettled: boolean) {
    const [pending, setPending] = useState<PendingAction>();
    useEffect(() => {
        if (isSettled) {
            setPending(undefined);
        }
    }, [isSettled]);
    return [pending, setPending] as const;
}

/** What to tell about an action that failed for good; an unconfirmed one can still be sent again. */
async function readActionFailure(event: RallarRoomEvent, { description, action }: PendingAction): Promise<string> {
    const { error, retryPending } = event.getState();
    if (!error) {
        return '';
    }
    if (changesHosting(action)) {
        await event.refresh();
        return 'Could not confirm the hosting change. Check who is hosting before trying again.';
    }
    if (retryPending || event.getReadFailure()) {
        return '';
    }
    await event.refresh();
    return 'The server did not accept ' + description + '. The lobby may have changed meanwhile.';
}

/** Says that the seat is lost only on the server's word; a page hidden or cut off meanwhile may have taken it. */
async function claimCourt(event: RallarRoomEvent, { offerRevision }: RoomEvent.Offer): Promise<string> {
    try {
        await event.enterCourt();
        return '';
    }
    catch (error) {
        await event.refresh();
        const { view } = event.getState();
        return isDefinitiveApiMutationFailure(toError(error)) || (view && view.offer?.offerRevision !== offerRevision)
            ? 'Could not take that seat. Check your current offer and try again.'
            : 'Your seat is not confirmed yet. Try again once you are connected.';
    }
}
