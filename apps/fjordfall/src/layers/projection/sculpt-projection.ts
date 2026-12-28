import { adjacentCell, computeVolume } from '../../drawing/extrusion.ts';
import { checkShapeProtection } from '../../drawing/sculpt/apply-shape.ts';
import { remapPull, type BlockStroke } from '../../drawing/sculpt/block-stroke.ts';
import { computeBrushAmounts } from '../../drawing/sculpt/brush-footprint.ts';
import { sculptSurface } from '../../drawing/sculpt/sculpt-surface.ts';
import { faceProjection } from '../../drawing/sculpt/stroke-targets.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { BlockProjection } from './block-projections.ts';

export function sculptProjection(item: WorldObject, view: BlockProjection, stroke: BlockStroke) {
    const { volume, visible } = view;
    const soft = stroke.shape === 'Puff' || stroke.shape === 'Carve';
    const columns = soft
        ? computeProjectedBrush(view, stroke)
        : new Map(stroke.hits.map((hit) => [hit.block, stroke.tool === 'Add' ? 1 : -1]));
    const sketch = sculptSurface({ sketch: item.sketch, volume, visible, columns, stroke });
    if (typeof sketch === 'string') {
        return sketch;
    }
    if (sketch === item.sketch) {
        return stroke.shape === 'Carve' ? 'This spot can’t get thinner. Try a thicker part.' : item;
    }
    const result = sketch.depth === item.sketch.depth ? { ...item, sketch } : remapPull(item, sketch, stroke);
    if (soft) {
        const next = computeVolume(sketch).cells;
        const cells = volume.cells;
        const shift = view.face === 4 ? next.length - cells.length : 0;
        // Pulling toward -Z prepends layers. Compare the original in the same coordinates as the new mounts.
        const before = shift ? new Uint8Array(next.length) : cells;
        if (shift) {
            before.set(cells, shift);
        }
        const issue = checkShapeProtection({ item: shift ? result : item, cells: before, next, blocked: new Set() });
        if (issue) {
            return issue;
        }
    }
    return result;
}

function computeProjectedBrush(view: BlockProjection, stroke: BlockStroke) {
    const project = faceProjection(view.face);
    const top = new Map<number, number>();
    for (const block of view.blocks) {
        if (block >= 0) {
            top.set(project(block), block);
        }
    }
    const points = stroke.hits.map(({ block }) => project(block));
    const columns = computeBrushAmounts(stroke, points, top);
    if (stroke.shape === 'Carve') {
        // Leave the last block of each colour intact. Remove remains available for cutting holes.
        for (const [block, amount] of columns) {
            let cell = block;
            let depth = 0;
            while (depth < amount) {
                const inner = adjacentCell(cell, view.face ^ 1);
                if (view.visible.cells[inner] !== view.visible.cells[block]) {
                    break;
                }
                cell = inner;
                depth++;
            }
            columns.set(block, -depth);
        }
    }
    return columns;
}
