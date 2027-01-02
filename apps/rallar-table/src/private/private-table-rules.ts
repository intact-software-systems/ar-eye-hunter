import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toGroupDirectoryListing } from '../../../../packages/shared/api/group-directory/group-directory-listing.ts';

import { tableGames } from '../../public-description.ts';
import * as hostableGames from '../games.ts';

export type FriendAuthority = 'host' | 'server';

interface FriendTitle {
    readonly id: string;
    readonly name: string;
    readonly version: number;
}

interface FriendRules {
    readonly gameId: string;
    readonly rulesVersion: number;
    readonly playerCount: number;
    readonly authority: FriendAuthority;
}

export function isClassic(gameId: string): boolean {
    return Object.values(hostableGames).some((game) => game.id === gameId);
}

export function resolveAuthority(gameId: string, classic: FriendAuthority): FriendAuthority {
    return isClassic(gameId) ? classic : 'server';
}

// Older clients and referees require the numeric version, so they cannot start a second director.
export function tableMetadata(game: FriendTitle, playerCount: number, authority: FriendAuthority) {
    const rulesVersion = authority === 'server' && isClassic(game.id) ? 'server-v' + game.version : game.version;
    return { gameId: game.id, rulesVersion, playerCount };
}

export function privateTableName(game: FriendTitle, authority: FriendAuthority = 'host') {
    const name = game.version === 1 ? game.name : game.name + ' v' + game.version;
    return authority === 'server' && isClassic(game.id) ? name + ' · Server' : name;
}

export function tableRules(group: GroupSnapshot['group']): FriendRules | undefined {
    if (group.temporaryPlayerRoom) {
        if (
            group.eventRoom || group.joinMode !== 'invite-only' ||
            toGroupDirectoryListing(group.metadata) !== 'unlisted'
        ) {
            return;
        }
        const game = tableGames.find((game) => privateTableName(game) === group.displayName) ??
            Object.values(hostableGames).find((game) => privateTableName(game, 'server') === group.displayName);
        if (!game || !group.maxMembers || !supportsCount(game, group.maxMembers)) {
            return;
        }
        const authority = group.displayName === privateTableName(game, 'server') ? 'server' : 'host';
        return { gameId: game.id, rulesVersion: game.version, playerCount: group.maxMembers, authority };
    }

    const { gameId, rulesVersion, playerCount } = group.metadata;
    const game = tableGames.find((game) => game.id === gameId);
    if (!game || typeof playerCount !== 'number' || !supportsCount(game, playerCount)) {
        return;
    }
    if (rulesVersion === game.version) {
        return { gameId: game.id, rulesVersion, playerCount, authority: resolveAuthority(game.id, 'host') };
    }
    if (isClassic(game.id) && rulesVersion === tableMetadata(game, playerCount, 'server').rulesVersion) {
        return { gameId: game.id, rulesVersion: game.version, playerCount, authority: 'server' };
    }
}

function supportsCount(game: typeof tableGames[number], count: number) {
    return 'counts' in game ? game.counts.some((value) => value === count) : count === 2;
}
