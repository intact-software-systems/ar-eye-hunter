import type { Wearable } from '../controls/explorer/wearable.ts';
import { colours } from '../drawing/palette.ts';
import type { LandscapeBlocks } from './landscape/landscape-blocks.ts';

interface Stamp {
    readonly facing: number;
    readonly z: number;
    readonly step: number;
    readonly depth: number;
    readonly hinge?: number;
    readonly top?: number;
}

export function stampDrawing(
    blocks: LandscapeBlocks,
    art: Wearable,
    { facing, z, step, depth, hinge = 0, top = 0 }: Stamp
) {
    for (const [i, colour] of art.inks.entries()) {
        if (!colour) {
            continue;
        }
        const x = facing * (i % art.width + .5 - art.width / 2 + hinge) * step;
        const y = (art.height / 2 - Math.floor(i / art.width) - .5 - top) * step;
        const paint = Number.parseInt(colours[colour - 1].slice(1), 16);
        blocks.add([x, y, z], [step, step, depth], paint);
    }
}
