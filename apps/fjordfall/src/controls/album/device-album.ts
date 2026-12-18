import { requestStorageLock } from '@shared-web/browser/data/request-storage-lock.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import { Either } from '@shared/resilience/Either.ts';

export interface Postcard {
    readonly id: string;
    readonly png: ArrayBuffer;
    readonly page?: { readonly caption: string; readonly order: number; };
}

export interface StoryChange {
    readonly id: string;
    readonly expected: Postcard['page'];
    readonly action: 'Earlier' | 'Later' | 'Remove' | { readonly caption: string; };
}

export type AlbumEdit = StoryChange | { readonly remove: string; readonly expected: Postcard['page']; };
export type AlbumChange = { readonly save: Blob; } | AlbumEdit;

export function storyPages(cards: readonly Postcard[]) {
    return cards.filter((card): card is Postcard & { readonly page: NonNullable<Postcard['page']>; } =>
        !!card.page
    ).sort((a, b) => a.page.order - b.page.order);
}

const capacity = 8;
const maximumBytes = 24 * 1024 * 1024;
const maximumCaption = 100;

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
        if (!validAlbum(cards)) {
            return Either.ofLeft('Cannot read these postcards. The album was left unchanged.');
        }
        if (!change) {
            return Either.ofRight(cards);
        }
        const next = await changedAlbum(cards, change);
        if (typeof next === 'string') {
            return Either.ofLeft(next);
        }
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

function validAlbum(cards: readonly Postcard[]) {
    if (!Array.isArray(cards) || cards.length > capacity || !cards.every(isPostcard)) {
        return false;
    }
    return new Set(cards.map((card) => card.id)).size === cards.length &&
        storyPages(cards).every(({ page }, index) => page.order === index);
}

function isPostcard(card: Postcard) {
    return typeof card?.id === 'string' && card.png instanceof ArrayBuffer && card.png.byteLength > 0 &&
        (card.page === undefined ||
            (typeof card.page?.caption === 'string' && card.page.caption.length <= maximumCaption));
}

async function changedAlbum(cards: readonly Postcard[], change: AlbumChange) {
    if ('save' in change) {
        if (change.save.type !== 'image/png' || !change.save.size) {
            return 'Cannot save this frame as a PNG.';
        }
        return [{ id: crypto.randomUUID(), png: await change.save.arrayBuffer() }, ...cards];
    }
    const id = 'remove' in change ? change.remove : change.id;
    const current = cards.find((card) => card.id === id);
    if (!current || !jsonEquals(current.page, change.expected)) {
        return 'Story changed. Reopen the album and try again.';
    }
    if ('remove' in change) {
        return removePage(cards, current.page).filter((card) => card.id !== id);
    }
    const { action } = change;
    if (typeof action === 'object') {
        const caption = action.caption.trim();
        if (caption.length > maximumCaption) {
            return 'Use up to 100 characters for a caption.';
        }
        const page = { caption, order: current.page?.order ?? storyPages(cards).length };
        return cards.map((card) => card === current ? { ...card, page } : card);
    }
    if (!current.page) {
        return 'Add this postcard to the story first.';
    }
    if (action === 'Remove') {
        return removePage(cards, current.page);
    }
    const { order } = current.page;
    const destination = order + (action === 'Earlier' ? -1 : 1);
    if (!storyPages(cards)[destination]) {
        return 'There is no page in that direction.';
    }
    return cards.map((card) => {
        const page = card.page;
        if (!page || (page.order !== order && page.order !== destination)) {
            return card;
        }
        return { ...card, page: { ...page, order: page.order === order ? destination : order } };
    });
}

function removePage(cards: readonly Postcard[], removed: Postcard['page']): Postcard[] {
    return cards.map((card) => {
        const { page, ...photo } = card;
        if (!removed || !page || page.order < removed.order) {
            return card;
        }
        return page.order === removed.order ? photo : { ...photo, page: { ...page, order: page.order - 1 } };
    });
}
