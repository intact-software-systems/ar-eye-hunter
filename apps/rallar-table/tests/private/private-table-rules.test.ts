import { expect, it } from 'vitest';

import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import {
    privateTableName,
    tableMetadata,
    tableRules
} from '../../src/private/private-table-rules.ts';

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
        expect(privateTableName(game)).toBe(game.name);
        expect(tableRules(privateRoom(game.name))).toEqual({
            gameId: game.id,
            authority: 'counts' in game ? 'server' : 'host',
            rulesVersion: game.version,
            playerCount: 2
        });
    }
});

it('refuses a private room hosted under other rules', () => {
    const [game] = catalogue;
    expect(tableRules(privateRoom(privateTableName({ ...game, version: game.version + 1 })))).toBeUndefined();
});

it('distinguishes both classic referee choices in account invitations and temporary room names', () => {
    const account = { ...privateRoom('Checkers'), temporaryPlayerRoom: undefined };
    for (const game of catalogue) {
        if ('counts' in game) {
            continue;
        }
        const server = { gameId: game.id, rulesVersion: game.version, playerCount: 2, authority: 'server' };
        const metadata = tableMetadata(game, 2, 'server');
        expect(metadata.rulesVersion).not.toEqual(game.version);
        expect(tableRules({ ...account, metadata })).toEqual(server);
        const name = privateTableName(game, 'server');
        expect(name).toBe(game.name + ' · Server');
        expect(tableRules(privateRoom(name))).toEqual(server);
        expect(tableRules({ ...privateRoom(name), maxMembers: 3 })).toBeUndefined();
        expect(tableRules({ ...account, metadata: { ...metadata, rulesVersion: 'server-v2' } })).toBeUndefined();
        const hosted = tableMetadata(game, 2, 'host');
        expect(hosted).toEqual({ gameId: game.id, rulesVersion: 1, playerCount: 2 });
        expect(tableRules({ ...account, metadata: hosted })).toEqual({ ...server, authority: 'host' });
    }
    expect(tableRules(privateRoom('Ludo · Server'))).toBeUndefined();
});
