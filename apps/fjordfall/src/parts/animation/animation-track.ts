import {
    AREA,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import type { ObjectPart } from '../part-selection.ts';

export function wholeCreation(item: WorldObject): ObjectPart {
    const volume = computeVolume(item.sketch);
    const x = Math.floor((volume.minX + volume.maxX) / 2);
    const row = Math.floor((volume.minRow + volume.maxRow) / 2);
    const layer = Math.floor((volume.minZ + volume.maxZ) / 2);
    return {
        whole: true,
        id: '',
        name: 'Whole creation',
        blocks: [],
        pivot: layer * AREA + row * GRID_SIZE + x,
        axis: 'y',
        travel: 3,
        light: item.light,
        ability: 'Manual',
        hidden: false,
        locked: false
    };
}

export function saveAnimation(
    { studio, item }: { studio: Studio; item: WorldObject; },
    next: ObjectPart,
    sketch = item.sketch
) {
    if (studio.selection !== item) {
        return false;
    }
    const tracks = item.parts ?? [];
    if (next.whole && !next.clip) {
        const parts = tracks.filter((track) => !track.whole);
        const { parts: removed, ...rest } = item;
        return studio.update(parts.length ? { ...rest, parts } : rest);
    }
    if (!next.id && tracks.length >= 32) {
        studio.message('Free a part slot before adding whole creation motion.');
        return false;
    }
    const parts = next.id
        ? tracks.map((track) => track.id === next.id ? next : track)
        : [...tracks, { ...next, id: studio.nextId() }];
    return studio.update({ ...item, sketch, parts });
}
