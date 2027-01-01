import type { ComponentType } from 'react';

import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { catalogue, playerCounts } from '../catalogue.ts';
import type { EndedTable } from '../party/group-table.tsx';
import type { TableRoom } from '../table-room.ts';

/** What the board of a table gets whose game stays in the room's move list, so it goes on while both pages are closed. */
export interface KeptTableProps {
    readonly table: TableRoom;
    /** Back to the library. The game stays. */
    leave(): void;
    /** Ends the game for both players and opens the library; rejects when it could not. */
    endGame(): Promise<void>;
    /** The game can no longer be lost by leaving the page. */
    started(): void;
    onEnd(ended: EndedTable): void;
}

/** The board of a game that the room keeps, or undefined for a game that lives in the pages or at the table server. */
export function resolveKeptBoard(game: TableRoom['game']): ComponentType<KeptTableProps> | undefined {
    return 'kept' in game ? game.kept : undefined;
}

export type JoinedTable = Pick<TableRoom, 'game' | 'count' | 'creator'>;

/** The table in this room when the player holds a seat at it and this page knows its rules. */
export function resolveJoinedTable(
    { group, members }: GroupSnapshot,
    principalId: string
): JoinedTable | undefined {
    const game = catalogue.find((entry) => entry.id === group.metadata.gameId);
    const count = game && resolvePlayerCount(group, game);
    if (
        !count || group.status !== 'active' || group.eventRoom ||
        !members.some((member) =>
            member.principalId === principalId && member.status === 'active' && member.role !== 'spectator'
        )
    ) {
        return;
    }
    return { game, count, creator: group.ownerPrincipalId === principalId };
}

export function resolvePlayerCount(
    { maxMembers, metadata }: GroupSnapshot['group'],
    game: TableRoom['game']
): number | undefined {
    return maxMembers !== null && playerCounts(game).includes(maxMembers) && metadata.playerCount === maxMembers &&
            metadata.gameId === game.id && metadata.rulesVersion === game.version
        ? maxMembers
        : undefined;
}

/** Whether a friend took the other seat and gave it up again. */
export function hasFriendLeft({ members }: GroupSnapshot, principalId: string): boolean {
    const friends = members.filter((member) => member.principalId !== principalId);
    return friends.length > 0 && friends.every(({ status }) => status !== 'active');
}
