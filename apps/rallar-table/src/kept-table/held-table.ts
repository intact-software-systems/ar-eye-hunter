import { rallar } from '@shared-web/browser/rallar.ts';
import { Command } from '@shared/cache/Command.ts';

import { gameNightNavigation } from '../game-night/game-night-navigation.ts';
import { forgetRoomVisit, writeRoomVisit } from '../game-night/game-night-visits.ts';
import { leaveTable, type TableRoom } from '../table-room.ts';
import { endKeptTable } from './end-kept-table.ts';
import type { TableEnding } from './end-table.tsx';
import { resolveKeptBoard } from './kept-table.ts';
import { forgetTurnAlerts } from './turn-alerts/withdraw-turn-alerts.ts';

interface RunningEnd {
    readonly request: Command<void>;
    /** False when it failed or was given up. */
    readonly isConfirmed: Promise<boolean>;
}

/** The table of a lobby, and what becomes of it when the player leaves the page. */
export class HeldTable {
    private table: TableRoom | undefined;
    private onLeave: 'close' | 'keep' | 'ended' = 'close';
    /** The end that the server has not answered yet. */
    private ending: RunningEnd | undefined;

    /**
     * A game that the room keeps stays from here on, also before the friend came. `isShown` is false when the player left
     * while the table opened: one that is new then closes, because nobody saw it.
     */
    hold(table: TableRoom | undefined, isShown: boolean): void {
        // The sign-in of the table before this one is over, and its end must not go on with the next one.
        this.ending?.request.cancel();
        this.table = table;
        this.onLeave = table && resolveKeptBoard(table.game) && (isShown || table.resuming) ? 'keep' : 'close';
        if (table && isShown) {
            rememberTable(table);
        }
    }

    get isEnding(): boolean {
        return this.ending !== undefined;
    }

    /** Ends the table for both players; rejects when it could not, and then keeps it. */
    async end(ending: TableEnding): Promise<void> {
        const { table } = this;
        if (!table) {
            return;
        }
        const request = new Command<void>((signal) => endKeptTable(table, ending, signal), { errorOnNull: false });
        const ended = this.runEnd(table, request);
        this.ending = { request, isConfirmed: ended.then(() => true, () => false) };
        await ended;
    }

    /** Waits for an end under way, and gives it up at the limit. False when the server did not confirm it. */
    async confirmEnd(limit: Promise<void>): Promise<boolean> {
        if (!this.ending) {
            return true;
        }
        const { request, isConfirmed } = this.ending;
        const confirmed = await Promise.race([isConfirmed, limit.then(() => false)]);
        if (!confirmed) {
            request.cancel();
        }
        return confirmed;
    }

    /** False when this page ends the table itself. Otherwise leaving the page also closes what the friend left behind. */
    close(): boolean {
        // The room tells this page of its own departure as it does of the friend's.
        if (this.ending || this.onLeave === 'ended') {
            return false;
        }
        this.onLeave = 'close';
        return true;
    }

    /** An end under way needs the connection, so it settles first. */
    async leave(): Promise<void> {
        await this.ending?.isConfirmed;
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
            try {
                await leaveTable(this.table);
            }
            finally {
                // The game is over, also when the room is gone already and refuses the departure.
                await forgetTurnAlerts(groupId);
            }
        }
    }

    /** The seat takes the consent for the notifications with it, so the page forgets them only after the end. */
    private async runEnd(table: TableRoom, request: Command<void>): Promise<void> {
        try {
            await request.run();
            this.onLeave = 'ended';
            await forgetTurnAlerts(table.room.roomRef.groupId);
        }
        finally {
            this.ending = undefined;
        }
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
