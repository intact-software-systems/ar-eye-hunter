import { rallar } from '@shared-web/browser/rallar.ts';

import { gameNightNavigation } from '../game-night/game-night-navigation.ts';
import { forgetRoomVisit, writeRoomVisit } from '../game-night/game-night-visits.ts';
import { leaveTable, type TableRoom } from '../table-room.ts';
import { endKeptTable } from './end-kept-table.ts';
import type { TableEnding } from './end-table.tsx';
import { resolveKeptBoard } from './kept-table.ts';
import { forgetTurnAlerts } from './turn-alerts/withdraw-turn-alerts.ts';

/** The table of a lobby, and what becomes of it when the player leaves the page. */
export class HeldTable {
    private table: TableRoom | undefined;
    private onLeave: 'close' | 'keep' | 'ended' = 'close';
    private ending: Promise<void> | undefined;

    /**
     * A game that the room keeps stays from here on, also before the friend came. `isShown` is false when the player left
     * while the table opened: one that is new then closes, because nobody saw it.
     */
    hold(table: TableRoom | undefined, isShown: boolean): void {
        this.table = table;
        this.onLeave = table && resolveKeptBoard(table.game) && (isShown || table.resuming) ? 'keep' : 'close';
        if (table && isShown) {
            rememberTable(table);
        }
    }

    /** Ends the table for both players; rejects when it could not, and then keeps it. */
    async end(ending: TableEnding): Promise<void> {
        if (!this.table) {
            return;
        }
        // The room tells this page of its own departure as it does of the friend's.
        this.onLeave = 'ended';
        this.ending = this.endTable(this.table, ending);
        await this.ending;
    }

    /** Waits for an end that is on its way, whatever comes of it. */
    async settle(): Promise<void> {
        await this.ending?.catch(() => undefined);
    }

    /** False when this page ends the table itself. Otherwise leaving the page also closes what the friend left behind. */
    close(): boolean {
        if (this.onLeave === 'ended') {
            return false;
        }
        this.onLeave = 'close';
        return true;
    }

    async leave(): Promise<void> {
        await this.settle();
        if (!this.table) {
            return;
        }
        if (this.onLeave === 'keep') {
            // The server tells only a player about a move who has no open session in the room.
            await rallar.disconnect();
            return;
        }
        const { groupId } = this.table.room.roomRef;
        if (this.table.temporary) {
            await forgetRoomVisit('friend-table', groupId);
        }
        if (this.onLeave === 'close') {
            await leaveTable(this.table);
            await forgetTurnAlerts(groupId);
        }
    }

    /** The seat takes the consent for the notifications with it, so the page forgets them only after the end. */
    private async endTable(table: TableRoom, ending: TableEnding): Promise<void> {
        try {
            await endKeptTable(table, ending);
        }
        catch (error) {
            this.onLeave = 'keep';
            throw error;
        }
        await forgetTurnAlerts(table.room.roomRef.groupId);
    }
}

/** Where a reload of this page, and for a kept private table also the library, leads back to. */
function rememberTable({ game, room, temporary, resuming }: TableRoom): void {
    const { groupId } = room.roomRef;
    const isKept = resolveKeptBoard(game) !== undefined;
    if (isKept && temporary) {
        gameNightNavigation.rememberFriendTable({ groupId, series: '', privateSeat: 'playing' });
        void writeRoomVisit('friend-table', groupId, room.snapshot()?.group.created.atEpochMs ?? Date.now());
    }
    else if (isKept) {
        gameNightNavigation.rememberFriendTable({ groupId, series: '', principalId: rallar.session()?.clientId });
    }
    else if (temporary && !resuming) {
        gameNightNavigation.rememberFriendTable({ groupId, series: '', privateSeat: 'waiting' });
    }
}
