import type { RoomEvent } from '@shared/api/room-events/room-event.ts';

import { changesHosting, type PendingAction, type useEventActions } from './use-event-actions.ts';

interface PendingActionStatusProps
    extends Pick<ReturnType<typeof useEventActions>, 'failure' | 'pending' | 'retry' | 'reopen'> {
    readonly busy: boolean;
    readonly retryPending: boolean;
    readonly view: RoomEvent.View;
}

/** What became of the guest's last action, and how to send an unconfirmed one again. */
export function PendingActionStatus(
    { failure, pending, retry, reopen, busy, retryPending, view }: PendingActionStatusProps
) {
    return (
        <>
            {failure && <p role="alert">{failure}</p>}
            {busy && pending && <p role="status">Pending {pending.description}…</p>}
            {retryPending && pending && (
                <>
                    {!failure && <p role="alert">The server has not confirmed {pending.description} yet.</p>}
                    {changesAccess(pending.action, view)
                        ? <button disabled={busy} onClick={reopen}>Reopen lobby to check current access</button>
                        : <button disabled={busy} onClick={retry}>Retry {pending.description}</button>}
                </>
            )}
        </>
    );
}

/** An action that may already have changed who can do what is looked up, not sent again. */
function changesAccess(action: PendingAction['action'], { isOrganizer }: RoomEvent.View): boolean {
    return action === 'remove' || changesHosting(action) ||
        (!isOrganizer && (action === 'close' || action === 'release'));
}
