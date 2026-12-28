import { adjacentCell, computeVolume } from '../drawing/extrusion.ts';
import type { Drawing } from '../layers/drawing-layers.ts';
import { lockedDrawingBlocks } from '../layers/locked-drawing-blocks.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { paintFaces } from './face-paint.ts';

interface Band {
    readonly block: number;
    readonly ink: number;
    readonly width: number;
}
export function wrapScarf(item: WorldObject, source: Drawing | undefined, { block, ink, width }: Band) {
    const { cells } = computeVolume(item.sketch);
    const locked = lockedDrawingBlocks(source, item, cells);
    const part = item.parts?.find((p) => p.blocks.includes(block));
    if (part?.hidden || part?.locked) {
        return 'Choose an unlocked part.';
    }
    const excluded = new Set(item.parts?.filter((p) => p !== part).flatMap((p) => p.blocks));
    const owned = part && new Set(part.blocks);
    const hits = [];
    let start = block;
    for (let row = 0; row < width && cells[start]; row++) {
        const ring = new Set([start]);
        for (const current of ring) {
            if (locked(current) || excluded.has(current) || (owned && !owned.has(current))) {
                return 'Choose a band on one unlocked part.';
            }
            for (const face of [0, 1, 4, 5]) {
                const neighbour = adjacentCell(current, face);
                if (cells[neighbour]) {
                    ring.add(neighbour);
                }
                else if (item.sketch.faceInks?.[current * 6 + face] === undefined) {
                    hits.push({ block: current, face });
                }
            }
        }
        start = -1;
        for (const current of ring) {
            const below = adjacentCell(current, 3);
            if (cells[below] && !excluded.has(below) && (!owned || owned.has(below))) {
                start = below;
                break;
            }
        }
    }
    const sketch = paintFaces(item.sketch, cells, { hits, ink });
    return sketch === item.sketch ? 'Try a different colour or an unpainted spot.' : { ...item, sketch };
}
