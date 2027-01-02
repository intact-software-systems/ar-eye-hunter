import type { ComponentType } from 'react';

import type { GroupSnapshot, PrincipalId } from '@shared/api/group-types.ts';

import { catalogue, playerCounts } from '../catalogue.ts';
import type { EndedTable } from '../party/group-table.tsx';
import type { TableRoom } from '../table-room.ts';
import type { TableEnding } from './end-table.tsx';

/** What the board of a table gets whose game stays in the room's move list, so it goes on while both pages are closed. */
export interface KeptTableProps {
    readonly table: TableRoom;
    /** Back to the library. The table and its game stay. */
    leave(): void;
    /** Ends the game for both players, or closes the table that waits for it, and opens the library; rejects when it could not. */
    endTable(ending: TableEnding): Promise<void>;
    onEnd(ended: EndedTable): void;
    /** The player's sign-in ended. The table stays, and the lobby leads back to it after another sign-in. */
    signedOut(): void;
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
    return { game, count, creator: isTableCreator(group, principalId) };
}

/** Only the room knows who created the table: the creator can also come in with the link for the friend. */
export function isTableCreator(
    { ownerPrincipalId }: GroupSnapshot['group'],
    principalId: PrincipalId | undefined
): boolean {
    return ownerPrincipalId === principalId;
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
