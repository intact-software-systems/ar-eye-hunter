import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';

import { deviceAlbum, storyPages } from '../../../../../apps/fjordfall/src/controls/album/device-album.ts';

it('keeps the original PNG bytes across reopen and removes only the selected postcard', async () => {
    const png = new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], { type: 'image/png' });
    const first = await deviceAlbum({ save: png });
    expect(first.left).toBeUndefined();
    const second = await deviceAlbum({ save: png });
    const saved = (await deviceAlbum()).right;
    expect(saved).toHaveLength(2);
    expect(saved?.[0].png).toEqual(await png.arrayBuffer());
    expect(saved?.[0].id).toBe(second.right?.[0].id);
    await deviceAlbum({ remove: saved![0].id, expected: saved![0].page });
    expect((await deviceAlbum()).right?.map((card) => card.id)).toEqual([first.right?.[0].id]);
    await deviceAlbum({ remove: saved![1].id, expected: saved![1].page });
    expect((await deviceAlbum()).right).toEqual([]);
});

it('refuses overflow without evicting any postcard, including concurrent saves', async () => {
    const png = new Blob(['photo'], { type: 'image/png' });
    const results = await Promise.all(Array.from({ length: 9 }, () => deviceAlbum({ save: png })));
    expect(results.filter((result) => result.left)).toHaveLength(1);
    const saved = (await deviceAlbum()).right;
    expect(saved).toHaveLength(8);
    for (const card of saved ?? []) {
        await deviceAlbum({ remove: card.id, expected: card.page });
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

async function savePhoto(label: string) {
    const result = await deviceAlbum({ save: new Blob([label], { type: 'image/png' }) });
    return result.right![0];
}

it('orders story pages separately, retaining the original gallery and PNG bytes through edits', async () => {
    const first = await savePhoto('first');
    const second = await savePhoto('second');
    const third = await savePhoto('third');
    for (const [card, caption] of [[second, '  Sea  '], [first, ' '], [third, 'Sky']] as const) {
        const saved = await deviceAlbum({ id: card.id, expected: undefined, action: { caption } });
        expect(saved.left).toBeUndefined();
    }
    const pages = storyPages((await deviceAlbum()).right!);
    expect(pages.map((card) => card.page.caption)).toEqual(['Sea', '', 'Sky']);
    const earlier = await deviceAlbum({ id: first.id, expected: pages[1].page, action: 'Earlier' });
    expect(storyPages(earlier.right!).map((card) => card.id)).toEqual([first.id, second.id, third.id]);
    const stale = await deviceAlbum({ id: second.id, expected: pages[0].page, action: 'Remove' });
    expect(stale.left).toContain('Story changed');
    const later = await deviceAlbum({ id: second.id, expected: { caption: 'Sea', order: 1 }, action: 'Later' });
    expect(storyPages(later.right!).map((card) => card.id)).toEqual([first.id, third.id, second.id]);
    const title = 'a'.repeat(100);
    await deviceAlbum({ id: third.id, expected: { caption: 'Sky', order: 1 }, action: { caption: ' ' + title } });
    const gallery = (await deviceAlbum()).right!;
    expect(gallery.map(({ id, png }) => ({ id, png }))).toEqual([third, second, first]);
    expect(gallery[0].page).toEqual({ caption: title, order: 1 });
    const removed = await deviceAlbum({ id: third.id, expected: gallery[0].page, action: 'Remove' });
    expect(removed.right![0]).toEqual(third);
    expect(removed.right![1].page).toEqual({ caption: 'Sea', order: 1 });
    await deviceAlbum({ remove: first.id, expected: removed.right![2].page });
    expect(storyPages((await deviceAlbum()).right!)).toEqual([{ ...second, page: { caption: 'Sea', order: 0 } }]);
    await deviceAlbum({ remove: second.id, expected: { caption: 'Sea', order: 0 } });
    await deviceAlbum({ remove: third.id, expected: undefined });
});

it('rejects stale pages, invalid moves and long captions without overwriting the latest story', async () => {
    const card = await savePhoto('portrait');
    const add = { id: card.id, expected: undefined, action: { caption: 'Hello' } };
    const results = await Promise.all([deviceAlbum(add), deviceAlbum(add)]);
    expect(results.filter((result) => result.left)).toHaveLength(1);
    const current = (await deviceAlbum()).right!;
    const target = { id: card.id, expected: current[0].page };
    for (const action of ['Earlier', 'Later', { caption: 'x'.repeat(101) }] as const) {
        expect((await deviceAlbum({ ...target, action })).left).toBeTruthy();
    }
    const edits = await Promise.all(['One', 'Two'].map((caption) => deviceAlbum({ ...target, action: { caption } })));
    expect(edits.filter((result) => result.left)).toHaveLength(1);
    expect((await deviceAlbum({ ...target, action: 'Remove' })).left).toBeTruthy();
    expect((await deviceAlbum()).right).toEqual(edits.find((result) => result.right)!.right);
    await deviceAlbum({ remove: card.id, expected: (await deviceAlbum()).right![0].page });
    expect((await deviceAlbum(add)).left).toBeTruthy();
    expect((await deviceAlbum()).right).toEqual([]);
});

it('refuses deleting a postcard that joined the story after confirmation opened', async () => {
    const photo = await savePhoto('boat');
    const added = await deviceAlbum({ id: photo.id, expected: undefined, action: { caption: 'Sail' } });
    const stale = await deviceAlbum({ remove: photo.id, expected: photo.page });
    expect(stale.left).toContain('Story changed');
    expect((await deviceAlbum()).right).toEqual(added.right);
    await deviceAlbum({ remove: photo.id, expected: added.right![0].page });
    expect((await deviceAlbum()).right).toEqual([]);
});
