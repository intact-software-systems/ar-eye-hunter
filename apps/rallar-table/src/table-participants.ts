import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toGroupDirectoryListing } from '../../../packages/shared/api/group-directory/group-directory-listing.ts';
import { readActiveGroupSessionRole } from '../../../packages/shared/api/group-spectating.ts';

import * as classicGames from './games.ts';
import * as partyGames from './party/games.ts';

const titles = [...Object.values(classicGames), ...Object.values(partyGames)].filter((game) => 'id' in game);

export function privateTableName(game: { readonly id: string; readonly version: number; }) {
    return 'Table · ' + game.id + ' v' + game.version;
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
