import type { RallarDataStore } from '@shared-web/browser/rallar-data.ts';
import { readSession } from '@shared/api/auth.ts';
import type { PrincipalId } from '@shared/api/group-types.ts';

import type { FriendVisit } from '../../game-night/game-night-navigation.ts';
import { tableData } from '../../library/table-data.ts';
import { readGuestSeat } from '../read-guest-seat.ts';

/**
 * The tables for which this device tells their player about a turn, each with that player. The server answers no question
 * about the consent, so the page remembers it.
 */
export async function openTurnAlertRooms(): Promise<RallarDataStore<PrincipalId>> {
    return await tableData.open<PrincipalId>('turn-alerts', {
        scope: 'app',
        sync: true,
        hydrate: 'eager',
        durability: 'write-through',
        isValid: (value) => typeof value === 'string'
    });
}

/** False for the choice that another account made on this device. */
export async function hasTurnAlerts(groupId: string, player: PrincipalId | undefined): Promise<boolean> {
    try {
        const owner = await (await openTurnAlertRooms()).get(groupId);
        return owner !== undefined && owner === player;
    }
    catch {
        return false;
    }
}

export async function rememberTurnAlerts(groupId: string, principalId: PrincipalId): Promise<void> {
    try {
        await (await openTurnAlertRooms()).set(groupId, principalId);
    }
    catch {
        // The notifications can come on all the same. Giving up the seat still ends them.
        console.warn('Could not remember the notifications of a table');
    }
}

/** The way back to the table of a notification, from the room alone. A sign-in that ended still leads to its player. */
export async function readTurnAlertVisit(groupId: string): Promise<FriendVisit> {
    const visit = { groupId, series: '' };
    const seat = await readGuestSeat(groupId).catch(() => null);
    const principalId = seat === null
        ? await openTurnAlertRooms().then((rooms) => rooms.get(groupId)).catch(() => undefined) ??
            readSession()?.clientId
        : undefined;
    return principalId === undefined ? { ...visit, privateSeat: 'playing' } : { ...visit, principalId };
}
