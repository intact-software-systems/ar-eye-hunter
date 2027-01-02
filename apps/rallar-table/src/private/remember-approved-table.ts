import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { findStateGroup } from '@shared-web/browser/state-read/state-snapshot-http-api.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { gameNightNavigation } from '../game-night/game-night-navigation.ts';
import { tableRollout } from '../game-night/table-rollout.ts';
import { isPrivateTableName } from './private-table-rules.ts';

/**
 * Keeps a seat that the host approved nearby as this tab's private table. The friend lobby then opens it the way it
 * opens a guest's table after a reload. False when the approved room is a party.
 */
export async function rememberApprovedTable(roomRef: GroupRef, signal: AbortSignal): Promise<boolean> {
    const access = await new GuestEventTransfer(roomRef).savedAccess();
    if (!access) {
        throw new Error('No saved seat in this browser.');
    }
    if (tableRollout.parties) {
        const { group } = await findStateGroup(roomRef.groupId, roomRef, {
            authSession: { ...access, guestRoom: roomRef, username: access.clientId },
            signal
        });
        if (!isPrivateTableName(group.displayName ?? '')) {
            return false;
        }
    }
    signal.throwIfAborted();
    gameNightNavigation.rememberFriendTable({
        groupId: roomRef.groupId,
        principalId: access.clientId,
        series: '',
        privateSeat: 'waiting'
    });
    return true;
}
