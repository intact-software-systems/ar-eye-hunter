import { requestStorageLock } from '@shared-web/browser/data/request-storage-lock.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

import {
    editPins,
    readPins,
    type MapPin,
    type PinChange
} from '../../play/map-pins.ts';
import type { FjordWorld } from '../fjord-world.ts';

export async function savedPins(world: FjordWorld, change?: PinChange) {
    const terrain = world.terrain;
    const key = JSON.stringify([world.id, terrain?.landscape, terrain?.size, terrain?.seed]);
    return requestStorageLock('fjordfall-pins', () => readAndUpdatePins(world, key, change));
}

async function readAndUpdatePins(world: FjordWorld, key: string, change: PinChange | undefined) {
    const store = await rallar.data.open<readonly MapPin[]>('pins', {
        dbName: 'fjordfall-pins',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        const pins = readPins(world, await store.get(key));
        if (!change) {
            return pins;
        }
        const next = editPins(pins, change);
        if (typeof next === 'string') {
            return next;
        }
        const checked = readPins(world, next);
        await store.set(key, checked);
        return checked;
    }
    finally {
        await store.close();
    }
}
