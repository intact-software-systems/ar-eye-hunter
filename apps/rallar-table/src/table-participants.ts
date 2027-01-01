import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toGroupDirectoryListing } from '../../../packages/shared/api/group-directory/group-directory-listing.ts';
import { readActiveGroupSessionRole } from '../../../packages/shared/api/group-spectating.ts';

import { festivalFacesMetadata } from './festival-faces/festival-faces-metadata.ts';
import * as classicGames from './games.ts';
import { harborTilesMetadata } from './harbor-tiles/harbor-tiles-metadata.ts';
import { lanternCaseMetadata } from './lantern-case/lantern-case-metadata.ts';
import { mistPatrolMetadata } from './mist-patrol/mist-patrol-metadata.ts';
import { nightMarketMetadata } from './night-market/night-market-metadata.ts';
import * as partyGames from './party/games.ts';
import { ridgeLinesMetadata } from './ridge-lines/ridge-lines-metadata.ts';
import { signalRunsMetadata } from './signal-runs/signal-runs-metadata.ts';
import { waypointsMetadata } from './waypoints/waypoints-metadata.ts';
import { wordFerriesMetadata } from './word-ferries/word-ferries-metadata.ts';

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

export const scope = { applicationId: 'rallar-table', workspaceId: 'default' };

export interface TableParticipant {
    readonly principalId: string;
    readonly sessionId: string;
    readonly generationId: string;
}

export function readTableParticipants(snapshot: GroupSnapshot | undefined, now: number): TableParticipant[] {
    if (!snapshot) {
        return [];
    }
    return snapshot.activeSessions.flatMap(({ principalId, sessionId, generationId }) => {
        const role = readActiveGroupSessionRole(snapshot, sessionId, now);
        return role && role !== 'spectator' ? [{ principalId, sessionId, generationId }] : [];
    });
}
