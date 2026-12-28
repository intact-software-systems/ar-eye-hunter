import { IDBFactory } from 'fake-indexeddb';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { requestStorageLock } from '@shared-web/browser/data/request-storage-lock.ts';

afterEach(() => vi.unstubAllGlobals());

it('serializes competing updates without Web Locks and releases after a failed write', async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('indexedDB', new IDBFactory());

    const started = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let revision = 0;
    const failed = requestStorageLock('worlds', async () => {
        started.resolve();
        await release.promise;
        throw new Error('write failed');
    });
    await started.promise;

    const saves = Array.from({ length: 4 }, () =>
        requestStorageLock('worlds', async () => {
            const previous = revision;
            await requestStorageLock('other-store', async () => previous);
            revision = previous + 1;
            return revision;
        }));
    await expect(requestStorageLock('album', async () => 'saved')).resolves.toBe('saved');
    expect(revision).toBe(0);
    release.resolve();
    await expect(failed).rejects.toThrow('write failed');
    await expect(Promise.all(saves)).resolves.toEqual([1, 2, 3, 4]);
});
