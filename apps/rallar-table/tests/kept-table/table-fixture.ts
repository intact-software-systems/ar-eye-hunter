import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import type { TableRoom } from '../../src/table-room.ts';

export const [checkers] = catalogue;
export const chess = catalogue.find(({ id }) => id === 'chess')!;
export const scope = { applicationId: 'rallar-table', workspaceId: 'default' };

interface Seats {
    readonly groupId?: string;
    readonly game?: Pick<TableRoom['game'], 'id'> & { readonly version: number; };
    readonly sessionIds?: readonly string[];
    readonly createdAtEpochMs?: number;
}

/** The first player owns the room. */
export function tableOf(
    { groupId = 'table', game = checkers, sessionIds = ['ada', 'ben'], createdAtEpochMs = 1 }: Seats = {}
): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...scope, groupId, sessionIds });
    return {
        ...snapshot,
        group: {
            ...snapshot.group,
            created: { ...snapshot.group.created, atEpochMs: createdAtEpochMs },
            maxMembers: 2,
            metadata: { gameId: game.id, rulesVersion: game.version, playerCount: 2 }
        }
    };
}

export function withStatus(snapshot: GroupSnapshot, principalId: string, status: 'left' | 'removed'): GroupSnapshot {
    const members = snapshot.members.map((member) =>
        member.principalId === principalId ? { ...member, status } as GroupMember : member
    );
    return { ...snapshot, members };
}
