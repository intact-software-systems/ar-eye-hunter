import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';

import { deviceAlbum } from '../../../../../apps/fjordfall/src/controls/album/device-album.ts';

it('keeps the original PNG bytes across reopen and removes only the selected postcard', async () => {
    const png = new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], { type: 'image/png' });
    const first = await deviceAlbum({ save: png });
    expect(first.left).toBeUndefined();
    const second = await deviceAlbum({ save: png });
    const saved = (await deviceAlbum()).right;
    expect(saved).toHaveLength(2);
    expect(saved?.[0].png).toEqual(await png.arrayBuffer());
    expect(saved?.[0].id).toBe(second.right?.[0].id);
    await deviceAlbum({ remove: saved![0].id });
    expect((await deviceAlbum()).right?.map((card) => card.id)).toEqual([first.right?.[0].id]);
    await deviceAlbum({ remove: saved![1].id });
    expect((await deviceAlbum()).right).toEqual([]);
});

it('refuses overflow without evicting any postcard, including concurrent saves', async () => {
    const png = new Blob(['photo'], { type: 'image/png' });
    const results = await Promise.all(Array.from({ length: 9 }, () => deviceAlbum({ save: png })));
    expect(results.filter((result) => result.left)).toHaveLength(1);
    const saved = (await deviceAlbum()).right;
    expect(saved).toHaveLength(8);
    for (const card of saved ?? []) {
        await deviceAlbum({ remove: card.id });
    }
});

it('rejects empty, non-PNG and oversized captures before they reach the album', async () => {
    for (
        const save of [
            new Blob([], { type: 'image/png' }),
            new Blob(['photo'], { type: 'image/jpeg' }),
            new Blob([new Uint8Array(24 * 1024 * 1024 + 1)], { type: 'image/png' })
        ]
    ) {
        expect((await deviceAlbum({ save })).left).toBeTruthy();
    }
    expect((await deviceAlbum()).right).toEqual([]);
});
