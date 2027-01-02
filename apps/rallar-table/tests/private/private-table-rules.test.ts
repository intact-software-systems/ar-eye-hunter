import { expect, it } from 'vitest';

import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { resolvePrivateGame } from '../../src/private/open-private-table.ts';
import { isPrivateTableName, privateTableName, tableRules } from '../../src/private/private-table-rules.ts';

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
        maxMembers: 2,
        maxSessionsPerMember: 1
    };
}

it('shows the game title as the private room name and reads the same game back from it', () => {
    for (const game of catalogue) {
        expect(privateTableName(game)).toBe(game.name);
        expect(tableRules(privateRoom(game.name))).toEqual({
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

it('tells a private table from a party, whose name no game has', () => {
    const table = privateRoom('Checkers');
    expect(resolvePrivateGame(table)).toMatchObject({ game: { id: 'checkers' }, count: 2 });
    expect(resolvePrivateGame({ ...table, displayName: 'Blue house', maxMembers: 6 })).toBeUndefined();
    expect(resolvePrivateGame({ ...table, maxMembers: 6 })).toBeUndefined();
    expect(isPrivateTableName('Chinese Checkers')).toBe(true);
    expect(isPrivateTableName('Checkers v2')).toBe(true);
    expect(isPrivateTableName('Checkers v10')).toBe(true);
    expect(isPrivateTableName('Checkers vikings')).toBe(false);
    expect(isPrivateTableName('Blue house')).toBe(false);
});
