import { rallar } from '@shared-web/browser/rallar.ts';
import { readActionLabel, type ActionLabel } from '../../play/action-label.ts';

export async function savedActionLabel(key: string, change?: ActionLabel | null) {
    const store = await rallar.data.open<ActionLabel>('labels', {
        dbName: 'fjordfall-action-labels',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        if (change === null) {
            await store.delete(key);
            return;
        }
        if (change) {
            await store.set(key, change);
            return change;
        }
        return readActionLabel(await store.get(key));
    }
    finally {
        await store.close();
    }
}
