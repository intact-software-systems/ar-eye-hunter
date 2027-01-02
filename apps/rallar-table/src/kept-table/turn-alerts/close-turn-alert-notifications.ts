import { useEffect } from 'react';

import { isTurnAlert, TURN_ALERT_SHOWN } from './turn-alert-click.ts';

/** Never rejects: a notification that stays is only in the way. */
export async function closeTurnAlertNotifications(groupId: string): Promise<void> {
    try {
        const registration = await navigator.serviceWorker?.getRegistration();
        for (const notification of await registration?.getNotifications() ?? []) {
            if (isTurnAlert(notification.data) && notification.data.room.groupId === groupId) {
                notification.close();
            }
        }
    }
    catch {
        console.warn('Could not close the notifications of a table');
    }
}

/** Closes what told the player about this table, whenever the player has it in view. */
export function useSeenTurnAlerts(groupId: string): void {
    useEffect(() => {
        const lifetime = new AbortController();
        const { signal } = lifetime;
        function see() {
            if (!document.hidden) {
                void closeTurnAlertNotifications(groupId);
            }
        }
        document.addEventListener('visibilitychange', see, { signal });
        navigator.serviceWorker?.addEventListener('message', ({ data }) => {
            if (data === TURN_ALERT_SHOWN) {
                see();
            }
        }, { signal });
        see();
        return () => lifetime.abort();
    }, [groupId]);
}
