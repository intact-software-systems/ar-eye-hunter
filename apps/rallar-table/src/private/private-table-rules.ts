import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toGroupDirectoryListing } from '../../../../packages/shared/api/group-directory/group-directory-listing.ts';

import { festivalFacesMetadata } from '../festival-faces/festival-faces-metadata.ts';
import * as classicGames from '../games.ts';
import { harborTilesMetadata } from '../harbor-tiles/harbor-tiles-metadata.ts';
import { lanternCaseMetadata } from '../lantern-case/lantern-case-metadata.ts';
import { mistPatrolMetadata } from '../mist-patrol/mist-patrol-metadata.ts';
import { nightMarketMetadata } from '../night-market/night-market-metadata.ts';
import * as partyGames from '../party/games.ts';
import { ridgeLinesMetadata } from '../ridge-lines/ridge-lines-metadata.ts';
import { signalRunsMetadata } from '../signal-runs/signal-runs-metadata.ts';
import { waypointsMetadata } from '../waypoints/waypoints-metadata.ts';
import { wordFerriesMetadata } from '../word-ferries/word-ferries-metadata.ts';

const titles = [
    ...Object.values(classicGames),
    ...Object.values(partyGames).flat(),
    festivalFacesMetadata,
    harborTilesMetadata,
    lanternCaseMetadata,
    mistPatrolMetadata,
    nightMarketMetadata,
    ridgeLinesMetadata,
    signalRunsMetadata,
    waypointsMetadata,
    wordFerriesMetadata
];

/** Players read this name in the invitation, and `tableRules` reads the game and its rules version back from it. */
export function privateTableName(game: { readonly name: string; readonly version: number; }) {
    return game.version === 1 ? game.name : game.name + ' v' + game.version;
}

/**
 * True for a name that `privateTableName` gives a game, also one of another page with other rules. A temporary room that
 * is no table, such as a party, must not take such a name.
 */
export function isPrivateTableName(name: string): boolean {
    const title = name.replace(/ v\d+$/, '');
    return titles.some((game) => game.name === title);
}

/** The pages at one table were built with different rules for its game. */
export const rulesChangedNotice = 'The rules have changed. Update both browsers and create a new table.';

// Temporary rooms carry a title and a seat limit. Account tables carry explicit rules metadata.
export function tableRules(group: GroupSnapshot['group']) {
    if (!group.temporaryPlayerRoom) {
        return group.metadata;
    }
    const match = titles.find((game) => privateTableName(game) === group.displayName);
    if (
        !match || group.eventRoom || group.joinMode !== 'invite-only' ||
        toGroupDirectoryListing(group.metadata) !== 'unlisted'
    ) {
        return;
    }
    return { gameId: match.id, rulesVersion: match.version, playerCount: group.maxMembers };
}
