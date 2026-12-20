import type { Drawing } from '../../layers/drawing-layers.ts';
import { computeProjectionHits, type BlockProjection } from '../../layers/projection/block-projections.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { applyFinish } from '../finishes/apply-finish.ts';
import { computeFinishArea } from '../finishes/finish-area.ts';

export const textures = ['Fur', 'Feathers', 'Scales', 'Polished', 'Metal'] as const;
export const directions = ['Down', 'Right', 'Up', 'Left'] as const;
type Direction = typeof directions[number];
export interface TextureBrush {
    readonly style: typeof textures[number];
    readonly direction: Direction;
}

interface TextureStroke extends TextureBrush {
    readonly points: readonly number[];
    readonly source?: Drawing;
}

// The shader lays grain on Z/Y, X/Z or X/Y. Only the top and bottom grids rotate with the front.
export function grainAxes(face: number, forward: number) {
    if (face === 2 || face === 3) {
        const right = 3 - forward;
        const down = right + (face === 2 ? 1 : 3);
        return {
            Down: directions[down % 4],
            Right: directions[right],
            Up: directions[(down + 2) % 4],
            Left: directions[(right + 2) % 4]
        };
    }
    const flip = face === 1 || face === 4;
    return { Down: 'Down', Right: flip ? 'Left' : 'Right', Up: 'Up', Left: flip ? 'Right' : 'Left' } as const;
}

function strokeDirection({ points, direction }: TextureStroke, width: number): Direction {
    const start = points[0], end = points[points.length - 1];
    if (start === end) {
        return direction;
    }
    const dx = end % width - start % width;
    const dy = Math.floor(end / width) - Math.floor(start / width);
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'Right' : 'Left') : (dy > 0 ? 'Down' : 'Up');
}

export function brushTexture(item: WorldObject, view: BlockProjection, stroke: TextureStroke): WorldObject | string {
    const hits = computeProjectionHits(view, stroke.points);
    if (!hits.length) {
        return 'Brush across a visible block.';
    }
    const area = computeFinishArea({
        item,
        view,
        source: stroke.source,
        scope: 'Brush',
        point: view.blocks.indexOf(hits[0].block),
        addresses: hits.map(({ block, face }) => block * 6 + face)
    });
    if (area.issue) {
        return area.issue;
    }
    const grain = grainAxes(view.face, item.forward)[strokeDirection(stroke, view.width)];
    const sketch = applyFinish(area, { style: stroke.style, grain: grain === 'Down' ? undefined : grain });
    return sketch === item.sketch ? 'Already brushed this way.' : { ...item, sketch };
}
