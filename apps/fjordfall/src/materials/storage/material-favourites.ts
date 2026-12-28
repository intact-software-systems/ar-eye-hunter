import { rallar } from '@shared-web/browser/rallar.ts';

import { favouriteInks } from '../picker/material-sample.ts';

export async function materialFavourites(change?: { ink: number; saved: boolean; }) {
    const store = await rallar.data.open<boolean>('favourites', {
        dbName: 'fjordfall-materials',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'eager',
        sync: false
    });
    try {
        if (change) {
            await store.set(String(change.ink), change.saved);
        }
        return favouriteInks(await store.getEntries());
    }
    finally {
        await store.close();
    }
}
