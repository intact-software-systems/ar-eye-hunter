import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { subscribeViewInvalidations } from '../../api/subscribe-view-invalidations.ts';
import type { SubscribeViewRecovery } from '../../api/subscribe-view-recovery.ts';

interface EventViewSubscription {
    readonly browser: SubscribeViewRecovery.Browser;
    readonly scope: GroupRef;
    readonly resource: 'room-event' | 'room-event-organizer';
    readonly changed: () => void;
}

export function subscribeEventView(input: EventViewSubscription) {
    const stopNotices = subscribeViewInvalidations({ ...input, changed: notice => {
        if (!notice || ('groupId' in notice && notice.groupId === input.scope.groupId)) input.changed();
    } });
    if (input.resource !== 'room-event') return stopNotices;
    let closedSession: string | undefined;
    const stopClose = input.browser.ws.onLifecycle(event => {
        if (event.kind === 'open') closedSession = undefined;
        if (event.kind !== 'close' || event.intentional || event.code !== 1008) return;
        const session = input.browser.session();
        if (!session?.guestRoom || !isSameGroupScope(session.guestRoom, input.scope) || isSameGroupRef(session.guestRoom, input.scope) || session.sessionId === closedSession) return;
        // The released court can revoke its socket before the lobby's last notice reaches this guest.
        closedSession = session.sessionId;
        input.changed();
    }, { emitCurrent: false });
    return () => { stopClose(); stopNotices(); };
}
