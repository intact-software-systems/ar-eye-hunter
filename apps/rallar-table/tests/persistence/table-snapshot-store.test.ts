import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { openTableSnapshots } from '../../server/persistence/open-table-snapshots.ts';

it('restores a single winning bracket after restart and rejects stale or expired saves', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'table-snapshot-'));
    const closesAt = Date.now() + 60000;
    const bracket = '{"title":"Friday"}';
    const contenders = ['{"winner":1}', '{"winner":2}'];
    let store = await openTableSnapshots(directory);
    try {
        expect(await store.read('lobby', closesAt)).toBeUndefined();
        expect(await store.save({ lobbyId: 'lobby', closesAt, expectedRevision: 0, value: bracket })).toBe(true);
        const results = await Promise.all(contenders.map((value) => store.save({ lobbyId: 'lobby', closesAt, expectedRevision: 1, value })));
        expect(results.filter(Boolean)).toHaveLength(1);
        const winner = contenders[results.indexOf(true)];
        await store.close();
        store = await openTableSnapshots(directory);
        expect(await store.save({ lobbyId: 'lobby', closesAt, expectedRevision: 1, value: winner })).toBe(true);
        expect(await store.save({ lobbyId: 'lobby', closesAt, expectedRevision: 1, value: bracket })).toBe(false);
        expect(await store.read('other', closesAt)).toBeUndefined();
        expect(await store.read('lobby', closesAt + 1)).toBeUndefined();
        expect(await store.read('lobby', closesAt)).toEqual({ revision: 2, value: winner });
        expect(await store.save({ lobbyId: 'lobby', closesAt: Date.now() - 1, expectedRevision: 0, value: bracket })).toBe(false);
    }
    finally {
        await store.close();
        await rm(directory, { recursive: true, force: true });
    }
}, 20000);
