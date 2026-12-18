import * as FakeIndexedDb from 'fake-indexeddb';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { openIndexedDbWithUpgrade } from '@shared/persistence/open-indexed-db-with-upgrade.ts';
import { openIndexedDbWithValidatedStores } from '@shared/persistence/open-indexed-db.ts';
import { rebuildIndexedDbWithValidatedStores } from '@shared/persistence/rebuild-indexed-db-with-validated-stores.ts';

import { startWebKitClosingConnectionBlocks } from './webkit-closing-connection-blocks.ts';

const STORES = [
    { name: 'entries', keyPath: 'key', indexes: [{ name: 'expireAtTimestamp', keyPath: 'expireAtTimestamp' }] },
    { name: 'work', keyPath: 'id' }
];

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it.each([
    {
        opener: 'the validated open',
        open: async (dbName: string) => await openIndexedDbWithValidatedStores(dbName, STORES)
    },
    {
        opener: 'the rebuild',
        open: async (dbName: string) => await rebuildIndexedDbWithValidatedStores(dbName, 1, STORES)
    }
])('returns from $opener with its schema read finished, so closing its handle does not block the next version', async ({ open }) => {
    vi.stubGlobal('indexedDB', new FakeIndexedDb.IDBFactory());
    const dbName = `closed-before-version-change-${crypto.randomUUID()}`;
    (await openIndexedDbWithValidatedStores(dbName, STORES)).db.close();
    startWebKitClosingConnectionBlocks();

    const opened = await open(dbName);
    opened.db.close();
    const next = await openIndexedDbWithUpgrade(dbName, opened.db.version + 1, () => 'upgraded');

    expect(opened.schemaIssues).toEqual([]);
    expect(next.upgrade).toBe('upgraded');
    next.db.close();
});
