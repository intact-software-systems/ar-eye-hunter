import { expect, it } from 'vitest';

import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { privateTableName, tableRules } from '../../src/private/private-table-rules.ts';

function privateRoom(displayName: string) {
    const { group } = createGroupSnapshotFixture({
        applicationId: 'rallar-table',
        workspaceId: 'default',
        groupId: 'table',
        sessionIds: ['creator']
    });
    return {
        ...group,
        displayName,
        metadata: { rallarDirectoryListing: 'unlisted' },
        joinMode: 'invite-only' as const,
        temporaryPlayerRoom: true as const,
        maxMembers: 2
    };
}

it('shows the game title as the private room name and reads the same game back from it', () => {
    for (const game of catalogue) {
        const name = privateTableName(game);
        expect(name).toBe(game.version === 1 ? game.name : game.name + ' v' + game.version);
        expect(tableRules(privateRoom(name))).toEqual({
            gameId: game.id,
            rulesVersion: game.version,
            playerCount: 2
        });
    }
});

it('refuses a private room hosted under other rules', () => {
    const [game] = catalogue;
    expect(tableRules(privateRoom(privateTableName({ ...game, version: game.version + 1 })))).toBeUndefined();
});
