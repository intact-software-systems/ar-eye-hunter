import type { Drawing } from '../living-clay/creation.ts';
import type { Spot } from './shore.ts';
import type { Pages } from './sketch/sketchbook.ts';

export interface SavedOuting {
    version: 1;
    book?: Pages;
    shore: readonly Spot[] | null;
    position: Spot;
    friend: Drawing | null;
    awake: boolean;
    wakeAt: number;
    islandAt: number;
}

export function validRecord(save: SavedOuting) {
    if (!save || save.version !== 1 || !save.position || !Number.isInteger(save.wakeAt) || save.wakeAt < -1) {
        return false;
    }
    if (
        save.shore !== null &&
        (!Array.isArray(save.shore) || save.shore.length > 512 || save.shore.some((point) => !point))
    ) {
        return false;
    }
    if ((save.wakeAt >= 0) !== save.awake || save.wakeAt > (save.friend?.edits?.length ?? -1)) {
        return false;
    }
    const { x, z } = save.position;
    return Number.isFinite(x) && Number.isFinite(z) && Number.isInteger(save.islandAt) && save.islandAt >= -1 &&
        (save.islandAt >= 0) === (save.shore !== null);
}
