import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import {
    readAccountSharedEdits,
    removeNameFromSharedEdits
} from '@shared-server/rallar-system/account-removal/account-shared-edits.ts';
import { PSqlCrdtLogRepository } from '@shared-server/rallar-system/crdt/persistence/psql-crdt-log-repository.ts';

import { createRemovalTestWorld, REMOVAL_TEST_NOW } from './create-removal-test-world.ts';
import {
    createSharedDocument,
    FRIEND,
    PLAYER,
    readEditAuthors,
    seedEdits,
    SHARED_DOCUMENT,
    UPDATES_PER_MINUTE
} from './shared-document-test-edits.ts';

const NAMED = { actor_id: 'client-player', principal_id: 'Player' };
const NAMELESS = { actor_id: 'removed account', principal_id: 'removed account' };
/** Two full pages and one more edit. */
const EDIT_COUNT = 1_001;

describe('the edits of a removed account in documents shared with others', { timeout: 60_000 }, () => {
    let world: Awaited<ReturnType<typeof createRemovalTestWorld>>;

    beforeEach(async () => {
        world = await createRemovalTestWorld();
    }, 30_000);

    afterEach(async () => {
        await world.close();
    });

    it('stay whole without the name, and the document goes on for the others', async () => {
        const document = createSharedDocument(world.database);
        const log = new PSqlCrdtLogRepository(world.database);
        await document.edit(PLAYER, 'of-the-player', REMOVAL_TEST_NOW);
        await document.edit(FRIEND, 'of-the-friend', REMOVAL_TEST_NOW);
        await document.compact(REMOVAL_TEST_NOW);
        const before = await log.exportBackupBundle(SHARED_DOCUMENT, { exportedAtEpochMs: 1 });

        expect((await world.remove()).right?.clientId).toBe('client-player');

        const after = await log.exportBackupBundle(SHARED_DOCUMENT, { exportedAtEpochMs: 1 });
        expect(after?.records.map(({ append }) => [append.actorId, append.principalId])).toEqual([
            ['removed account', 'removed account'],
            ['client-friend', 'Friend']
        ]);
        expect(after?.records.map(({ update, append }) => [update, append.acceptedUpdateHash])).toEqual(
            before?.records.map(({ update, append }) => [update, append.acceptedUpdateHash])
        );
        expect([after?.metadata, after?.snapshot]).toEqual([before?.metadata, before?.snapshot]);
        expect(await log.verifyIntegrity(SHARED_DOCUMENT)).toMatchObject({ valid: true, issues: [] });
        expect((await log.listAfter({ document: SHARED_DOCUMENT, afterSequence: 0 })).records).toHaveLength(2);
        expect((await document.compact(REMOVAL_TEST_NOW + 1)).status).toBe('accepted');
    });

    it('are still recognised when they are repeated, and count for nobody else\'s limit', async () => {
        const document = createSharedDocument(world.database);
        for (let index = 0; index < UPDATES_PER_MINUTE; index++) {
            await document.edit(PLAYER, `of-the-player-${index}`, REMOVAL_TEST_NOW);
        }

        await world.remove();

        expect((await document.edit(FRIEND, 'of-the-player-0', REMOVAL_TEST_NOW)).status).toBe('replay');
        for (let index = 0; index < UPDATES_PER_MINUTE; index++) {
            expect((await document.edit(FRIEND, `of-the-friend-${index}`, REMOVAL_TEST_NOW)).status).toBe('accepted');
        }
        expect((await document.edit(FRIEND, 'one-too-many', REMOVAL_TEST_NOW)).code).toBe('rate-limited');
    });

    it('lose the name a page at a time, once nobody can sign in to the account any more', async () => {
        await seedEdits(world.database, PLAYER, { documentId: 'large', count: EDIT_COUNT });
        const seen: object[] = [];
        world.observePages(async ({ scope, page }) => {
            if (scope === 'shared-edits') {
                seen.push({
                    page,
                    account: (await world.users.findByClientId('client-player'))?.status,
                    session: await world.sessions.findByAccessToken('player-token')
                });
            }
        });

        await world.remove();

        expect(seen).toEqual([0, 1, 2].map((page) => ({ page, account: 'disabled', session: undefined })));
        expect(await readEditAuthors(world.database)).toEqual([NAMELESS]);
    });

    it('lose the name in full when the removal was interrupted between two pages and is repeated', async () => {
        await seedEdits(world.database, PLAYER, { documentId: 'large', count: EDIT_COUNT });
        world.refuseNextPage(({ scope, page }) => scope === 'shared-edits' && page === 1);

        expect((await world.remove()).left?.status).toBe(503);
        expect(await readEditAuthors(world.database)).toEqual([NAMED, NAMELESS]);
        const finished = await world.remove();

        expect(finished.right?.keptRooms).toHaveLength(1);
        expect(await readEditAuthors(world.database)).toEqual([NAMELESS]);
        expect((await world.remove()).right).toEqual(finished.right);
    });

    it('are told apart by the account id, so another account with the same name keeps its own', async () => {
        const namesake = { actorId: 'client-namesake', principalId: 'Player' };
        await seedEdits(world.database, PLAYER, { documentId: 'of-the-player', count: 1 });
        await seedEdits(world.database, namesake, { documentId: 'of-the-namesake', count: 1 });

        await world.remove();

        expect(await readEditAuthors(world.database)).toEqual([
            { actor_id: 'client-namesake', principal_id: 'Player' },
            NAMELESS
        ]);
    });

    it('leave the name of a friend alone whose edit took the same place after the page was read', async () => {
        await seedEdits(world.database, PLAYER, { documentId: 'made-anew', count: 1 });
        const page = await readAccountSharedEdits(world.database, 'client-player', 1);
        await world.database`delete from crdt_documents`;
        await seedEdits(world.database, FRIEND, { documentId: 'made-anew', count: 1 });

        await removeNameFromSharedEdits(world.database, page);

        expect(await readEditAuthors(world.database)).toEqual([{ actor_id: 'client-friend', principal_id: 'Friend' }]);
    });
});
