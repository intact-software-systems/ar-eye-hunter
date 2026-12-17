import { requestStorageLock } from '@shared-web/browser/data/request-storage-lock.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { Either } from '@shared/resilience/Either.ts';

export interface Postcard {
    readonly id: string;
    readonly png: ArrayBuffer;
}
export type AlbumChange = { readonly save: Blob; } | { readonly remove: string; };

const capacity = 8;
const maximumBytes = 24 * 1024 * 1024;

export async function deviceAlbum(change?: AlbumChange): Promise<Either<string, readonly Postcard[]>> {
    try {
        return await requestStorageLock('fjordfall-album', () => readAndUpdateAlbum(change));
    }
    catch {
        return Either.ofLeft('Cannot access this album. Check browser storage and available space.');
    }
}

async function readAndUpdateAlbum(change: AlbumChange | undefined): Promise<Either<string, readonly Postcard[]>> {
    const store = await rallar.data.open<readonly Postcard[]>('postcards', {
        dbName: 'fjordfall-album',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        const cards = await store.get('album') ?? [];
        if (!Array.isArray(cards) || cards.length > capacity || !cards.every(isPostcard)) {
            return Either.ofLeft('Cannot read these postcards. The album was left unchanged.');
        }
        if (!change) {
            return Either.ofRight(cards);
        }
        if ('save' in change && (change.save.type !== 'image/png' || !change.save.size)) {
            return Either.ofLeft('Cannot save this frame as a PNG.');
        }
        const next = 'remove' in change
            ? cards.filter((card) => card.id !== change.remove)
            : [{ id: crypto.randomUUID(), png: await change.save.arrayBuffer() }, ...cards];
        if (next.length > capacity || next.reduce((bytes, card) => bytes + card.png.byteLength, 0) > maximumBytes) {
            return Either.ofLeft('Album limit reached (8 postcards or 24 MiB). Delete a postcard or use Save PNG.');
        }
        await store.set('album', next);
        return Either.ofRight(next);
    }
    finally {
        await store.close();
    }
}

function isPostcard(card: Postcard) {
    return typeof card?.id === 'string' && card.png instanceof ArrayBuffer &&
        card.png.byteLength > 0;
}
