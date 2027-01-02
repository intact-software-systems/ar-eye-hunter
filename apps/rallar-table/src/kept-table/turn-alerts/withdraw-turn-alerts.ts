import { rallar } from '@shared-web/browser/rallar.ts';
import { disableRoomTurnAlerts } from '@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts';

import { scope } from '../../table-participants.ts';
import { closeTurnAlertNotifications } from './close-turn-alert-notifications.ts';
import { openTurnAlertRooms } from './turn-alert-rooms.ts';

/** A player who leaves does not wait longer for the server to forget the device. */
const longestWithdrawalMs = 3_000;

/** Rejects when the server did not confirm it. The page then still counts the alerts as on. */
export async function turnOffTurnAlerts(groupId: string): Promise<void> {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration?.pushManager) {
        await disableRoomTurnAlerts(rallar, { ...scope, groupId }, {
            manager: registration.pushManager,
            requestId: crypto.randomUUID(),
            signal: AbortSignal.timeout(longestWithdrawalMs)
        });
    }
    await forgetTurnAlerts(groupId);
}

/** Before the player leaves the table. Never keeps the player there: leaving also withdraws the consent of a seat. */
export async function withdrawTurnAlerts(groupId: string): Promise<void> {
    try {
        if (await (await openTurnAlertRooms()).get(groupId) !== undefined) {
            await turnOffTurnAlerts(groupId);
        }
    }
    catch {
        console.warn('Could not turn off the notifications of a table');
    }
}

/** Before the account signs out, which by itself ends no consent. A table that failed keeps its mark for the next time. */
export async function withdrawAccountTurnAlerts(): Promise<void> {
    const account = rallar.session()?.clientId;
    const rooms = await openTurnAlertRooms().then((store) => store.getEntries()).catch(() => []);
    await Promise.all(
        rooms.filter(([, principalId]) => principalId === account).map(([groupId]) => withdrawTurnAlerts(groupId))
    );
}

/** The table ended elsewhere. The server can still hold a message about the friend's last move. */
export async function endTurnAlerts(groupId: string): Promise<void> {
    await withdrawTurnAlerts(groupId);
    await forgetTurnAlerts(groupId);
}

/** The seat is gone, and the server's consent with it. */
export async function forgetTurnAlerts(groupId: string): Promise<void> {
    await closeTurnAlertNotifications(groupId);
    await openTurnAlertRooms().then((rooms) => rooms.delete(groupId)).catch(() => false);
}
