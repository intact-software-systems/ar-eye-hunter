import type { RefObject } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';

import { gameNightNavigation } from '../game-night/game-night-navigation.ts';
import { writeRoomVisit } from '../game-night/game-night-visits.ts';
import type { HeldTable } from '../use-lobby-session.ts';
import { endKeptTable } from './end-kept-table.ts';

type HeldTableRef = RefObject<HeldTable | undefined>;

/** What a game that the room keeps asks of the lobby that holds its table. */
export interface KeptGame {
    /** From here on the player can leave the page and continue later. */
    started(): void;
    end(): Promise<void>;
    /** False when this page ends the table itself. Otherwise leaving the page also closes what the friend left behind. */
    close(): boolean;
}

export function createKeptGame(current: HeldTableRef): KeptGame {
    return { started: () => keepGame(current), end: () => endGame(current), close: () => closeEnded(current) };
}

function keepGame(current: HeldTableRef) {
    const table = current.current?.table;
    if (!table) {
        return;
    }
    current.current = { table, onLeave: 'keep' };
    const { groupId } = table.room.roomRef;
    if (table.temporary) {
        gameNightNavigation.rememberFriendTable({ groupId, series: '', privateSeat: 'playing' });
        void writeRoomVisit('friend-table', groupId, Date.now());
    }
    else {
        gameNightNavigation.rememberFriendTable({ groupId, series: '', principalId: rallar.session()?.clientId });
    }
}

async function endGame(current: HeldTableRef) {
    const table = current.current?.table;
    if (!table) {
        return;
    }
    // The room tells this page of its own departure as it does of the friend's.
    current.current = { table, onLeave: 'ended' };
    try {
        await endKeptTable(table);
    }
    catch (error) {
        current.current = { table, onLeave: 'keep' };
        throw error;
    }
}

function closeEnded(current: HeldTableRef): boolean {
    if (!current.current || current.current.onLeave === 'ended') {
        return false;
    }
    current.current = { ...current.current, onLeave: 'close' };
    return true;
}
