import { hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { gameNightNavigation, type FriendVisit } from '../game-night/game-night-navigation.ts';
import { forgetRoomVisit } from '../game-night/game-night-visits.ts';
import { openPrivateTable } from '../private/open-private-table.ts';
import { scope } from '../table-participants.ts';
import type { TableRoom } from '../table-room.ts';
import { resolveJoinedTable } from './kept-table.ts';
import { toOpenElsewhereRefusal } from './table-refusal.ts';
import { forgetTurnAlerts } from './turn-alerts/withdraw-turn-alerts.ts';

/** Left says why there is no way back to the table now, in words for the player. A table that is gone is forgotten. */
export async function resumeTable(visit: FriendVisit, signal: AbortSignal): Promise<Either<string, TableRoom>> {
    try {
        return (visit.privateSeat
            ? await resumePrivateTable(visit, signal)
            : await resumeAccountTable(visit, signal)) ??
            await forgetTable(visit);
    }
    catch (cause) {
        const error = toError(cause);
        if (signal.aborted) {
            // The player left while the page entered the room. Nobody holds the table yet, so the connection ends here.
            await rallar.disconnect();
            throw error;
        }
        const openElsewhere = toOpenElsewhereRefusal(error);
        if (openElsewhere) {
            return Either.ofLeft(openElsewhere);
        }
        // A guest whose room is closed is no longer signed in.
        const statuses = visit.privateSeat ? [401, ...goneStatuses] : goneStatuses;
        if (statuses.some((status) => hasApiErrorStatus(error, status))) {
            return await forgetTable(visit);
        }
        throw error;
    }
}

async function forgetTable({ groupId, privateSeat }: FriendVisit): Promise<Either<string, TableRoom>> {
    gameNightNavigation.rememberFriendTable(undefined);
    await forgetTurnAlerts(groupId);
    if (privateSeat) {
        await forgetRoomVisit('friend-table', groupId);
    }
    return Either.ofLeft('Cannot resume this table. It was ended, or its time is over.');
}

const goneStatuses = [403, 404, 410];

async function resumePrivateTable({ groupId, privateSeat, series }: FriendVisit, signal: AbortSignal) {
    const roomRef = { ...scope, groupId };
    if (!await new GuestEventTransfer(roomRef).savedAccess()) {
        return;
    }
    const opened = await openPrivateTable({ kind: 'return', roomRef }, signal);
    return opened.right && privateSeat === 'playing'
        ? Either.ofRight<string, TableRoom>({ ...opened.right, resuming: { series } })
        : opened;
}

async function resumeAccountTable({ groupId, principalId, series }: FriendVisit, signal: AbortSignal) {
    const session = rallar.session();
    if (!session) {
        return Either.ofLeft<string, TableRoom>('Sign in to continue at this table.');
    }
    if (!principalId) {
        return;
    }
    if (session.clientId !== principalId) {
        return Either.ofLeft<string, TableRoom>(
            'This table belongs to another account. Sign out, then sign in with that account to continue.'
        );
    }
    const roomRef = { ...scope, groupId };
    const room = rallar.rooms.session(roomRef);
    await room.refresh({ signal });
    const snapshot = room.snapshot();
    const table = snapshot && resolveJoinedTable(snapshot, principalId);
    if (!table) {
        return;
    }
    await rallar.rooms.enter({ roomRef, presenceOnly: true, leaveCurrent: false, signal });
    return Either.ofRight<string, TableRoom>({ ...table, room, resuming: { series } });
}
