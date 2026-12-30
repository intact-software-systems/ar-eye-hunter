import { computeLooseMounts, isExposedFace, remapMounts } from '../../drawing/block-mount.ts';
import { AREA, computeVolume, GRID_SIZE } from '../../drawing/extrusion.ts';
import type { Drawing } from '../../layers/drawing-layers.ts';
import { lockedDrawingBlocks, lockedDrawingNotice } from '../../layers/locked-drawing-blocks.ts';
import { moveFacePaint } from '../../materials/face-paint.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { PairSide } from './part-pairs.ts';

function destinations(item: WorldObject, sides: readonly PairSide[], cells: Uint8Array) {
    const owned = new Set(item.parts?.flatMap((part) => part.blocks));
    const moved = new Map<number, number>();
    const used = new Set<number>();
    for (const { blocks, dx, dy } of sides) {
        if (!Number.isInteger(dx) || !Number.isInteger(dy)) {
            return 'Move in whole blocks.';
        }
        for (const block of blocks) {
            if (!cells[block] || owned.has(block) || moved.has(block)) {
                return 'Pick blocks not already in a part.';
            }
            const x = block % GRID_SIZE + dx;
            const y = Math.floor(block % AREA / GRID_SIZE) + dy;
            if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) {
                return 'Keep both parts inside the grid.';
            }
            const target = block + dx + dy * GRID_SIZE;
            if (used.has(target)) {
                return 'These parts overlap. Move them apart.';
            }
            used.add(target);
            moved.set(block, target);
        }
    }
    for (const target of used) {
        if (cells[target] && !moved.has(target)) {
            return 'There is already a block there.';
        }
    }
    return moved;
}

export function movePair(item: WorldObject, sides: readonly PairSide[], drawing?: Drawing): WorldObject | string {
    const { sketch, camera } = item;
    const { cells } = computeVolume(sketch);
    const targets = destinations(item, sides, cells);
    if (typeof targets === 'string') {
        return targets;
    }
    if (sides.every((side) => !side.dx && !side.dy)) {
        return item;
    }
    const locked = lockedDrawingBlocks(drawing, item, cells);
    if (sides.some((side) => (side.dx || side.dy) && side.blocks.some(locked))) {
        return lockedDrawingNotice;
    }
    const move = (i: number) => targets.get(i) ?? i;
    const overrides = { ...sketch.overrides };
    const next = cells.slice();
    for (const source of targets.keys()) {
        next[source] = 0;
    }
    for (const [source, target] of targets) {
        next[target] = cells[source];
    }
    for (let i = 0; i < cells.length; i++) {
        if (next[i] !== cells[i]) {
            overrides[i] = next[i];
        }
    }
    for (const marks of [sketch.faceInks, sketch.faceFinishes]) {
        for (const key of Object.keys(marks ?? {})) {
            const face = Number(key);
            const target = move(Math.floor(face / 6)) * 6 + face % 6;
            if (isExposedFace(face, cells) && !isExposedFace(target, next)) {
                return 'Leave space for the painted face.';
            }
        }
    }
    const updated = {
        ...item,
        sketch: moveFacePaint({ ...sketch, overrides }, next, move),
        ...remapMounts(item, item, move),
        ...(camera ? { camera: { ...camera, block: move(camera.block) } } : {})
    };
    const { needsFace, needsFin } = computeLooseMounts(updated, next);
    return needsFace || needsFin ? 'Leave space for the face or fin.' : updated;
}
