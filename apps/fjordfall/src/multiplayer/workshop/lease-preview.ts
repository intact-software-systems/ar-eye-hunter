import { AREA, computeVolume, GRID_SIZE } from '../../drawing/extrusion.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { LeasePreview } from '../channels/room-protocol.ts';

export function leasePreview(item: WorldObject): LeasePreview {
    const { sketch } = item;
    const { cells } = computeVolume(sketch);
    const pixels = Array<string>(256).fill('000000');
    for (let i = 0; i < cells.length; i++) {
        const ink = cells[i];
        if (ink) {
            const x = i % GRID_SIZE, y = Math.floor(i % AREA / GRID_SIZE);
            pixels[Math.floor(y / 4) * 16 + Math.floor(x / 4)] = sketch.palette[ink - 1].colour.slice(1);
        }
    }
    return { name: item.name, depth: sketch.depth, pixels: pixels.join('') };
}
