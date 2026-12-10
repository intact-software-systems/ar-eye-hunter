import * as FakeIndexedDb from 'fake-indexeddb';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { readIndexedDbRequest } from '@shared/persistence/indexed-db-request.ts';
import { openIndexedDbWithUpgrade } from '@shared/persistence/open-indexed-db-with-upgrade.ts';

afterEach(() => {
    vi.unstubAllGlobals();
});

it('aborts an upgrade whose result rejects, so the database keeps its version and stores and no handle stays open', async () => {
    const factory = new FakeIndexedDb.IDBFactory();
    vi.stubGlobal('indexedDB', factory);
    const seeded = await openIndexedDbWithUpgrade('upgrade-rejects', 1, (transaction) => {
        transaction.db.createObjectStore('kept').put('row', 'key');
    });
    seeded.db.close();

    const failed = await openIndexedDbWithUpgrade('upgrade-rejects', 2, (transaction) =>
        new Promise<never>((_, reject) => {
            transaction.db.createObjectStore('added');
            transaction.objectStore('kept').count().onsuccess = () => reject(new Error('upgrade refused'));
        })).catch((error: Error) => error);

    expect(failed).toEqual(new Error('upgrade refused'));
    const reopened = await readIndexedDbRequest(factory.open('upgrade-rejects'));
    expect({ version: reopened.version, stores: [...reopened.objectStoreNames] }).toEqual({ version: 1, stores: ['kept'] });
    reopened.close();
    const deletion = factory.deleteDatabase('upgrade-rejects');
    const deleted = await new Promise<string>((resolve) => {
        deletion.onblocked = () => resolve('blocked by an open handle');
        deletion.onsuccess = () => resolve('deleted');
    });
    expect(deleted).toBe('deleted');
});
