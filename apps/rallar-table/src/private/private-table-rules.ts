import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toGroupDirectoryListing } from '../../../../packages/shared/api/group-directory/group-directory-listing.ts';

import { tableGames } from '../../public-description.ts';

/** Players read this name in the invitation, and `tableRules` reads the game and its rules version back from it. */
export function privateTableName(game: { readonly name: string; readonly version: number; }) {
    return game.version === 1 ? game.name : game.name + ' v' + game.version;
}

// Temporary rooms carry a title and a seat limit. Account tables carry explicit rules metadata.
export function tableRules(group: GroupSnapshot['group']) {
    if (!group.temporaryPlayerRoom) {
        return group.metadata;
    }
    const match = tableGames.find((game) => privateTableName(game) === group.displayName);
    if (
        !match || group.eventRoom || group.joinMode !== 'invite-only' ||
        toGroupDirectoryListing(group.metadata) !== 'unlisted'
    ) {
        return;
    }
    return { gameId: match.id, rulesVersion: match.version, playerCount: group.maxMembers };
}
