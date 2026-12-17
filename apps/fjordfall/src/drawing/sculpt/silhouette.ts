import type { WorldObject } from '../../world/fjord-world.ts';
import { computeLooseMounts, isExposedFace } from '../block-mount.ts';
import { computeStroke } from '../board/stroke.ts';
import { AREA, computeVolume, GRID_SIZE } from '../extrusion.ts';
import { applySculpt } from './apply-sculpt.ts';
import { visibleSurface } from './block-stroke.ts';
import { extendSilhouette } from './silhouette-path.ts';
import { warpSilhouette } from './silhouette-warp.ts';

export const silhouetteTools = ['Pinch', 'Stretch', 'Bend', 'Cut', 'Punch', 'Join'] as const;
export interface SilhouetteEdit {
    readonly tool: typeof silhouetteTools[number];
    readonly points: readonly number[];
    readonly size: number;
}

export interface Silhouette {
    readonly original: Uint8Array;
    readonly cells: Uint8Array;
    readonly next: Uint8Array;
    readonly edit: SilhouetteEdit;
}

export function computeSilhouette(item: WorldObject, edit: SilhouetteEdit): WorldObject | string {
    const { points, size } = edit;
    if (!points.length) {
        return item;
    }
    if (
        !Number.isInteger(size) || size < 1 || size > GRID_SIZE ||
        points.some((i) => !Number.isInteger(i) || i < 0 || i >= AREA)
    ) {
        return 'Stay inside the drawing grid.';
    }
    const volume = computeVolume(item.sketch);
    const cells = volume.cells;
    const next = cells.slice();
    const visible = visibleSurface(volume, item.parts ?? []);
    const issue = reshape({ original: cells, cells: visible.cells, next, edit });
    if (issue) {
        return issue;
    }
    const edits = new Map<number, number>();
    for (let i = 0; i < cells.length; i++) {
        if (next[i] !== cells[i]) {
            edits.set(i, next[i]);
        }
    }
    if (!edits.size) {
        return item;
    }
    const blocked = protectedIssue(item, cells, next);
    if (blocked) {
        return blocked;
    }
    const sketch = applySculpt({ sketch: item.sketch, volume, edits, before: 0, after: 0, symmetric: false });
    return typeof sketch === 'string' ? sketch : { ...item, sketch };
}

function reshape(input: Silhouette) {
    const { edit, next } = input;
    const { tool, size, points } = edit;
    if (tool === 'Stretch' || tool === 'Join') {
        return extendSilhouette(input);
    }
    if (tool === 'Pinch' || tool === 'Bend') {
        return warpSilhouette(input);
    }
    const path = tool === 'Punch' ? [points[points.length - 1]] : points;
    const mask = computeStroke(Array(AREA).fill(0), { tool: 'Brush', points: path, size, round: true, ink: 1 });
    for (let block = 0; block < next.length; block++) {
        if (mask[block % AREA]) {
            next[block] = 0;
        }
    }
}

function protectedIssue(item: WorldObject, cells: Uint8Array, next: Uint8Array) {
    if (item.camera && cells[item.camera.block] !== next[item.camera.block]) {
        return 'Choose a different spot to keep the camera.';
    }
    for (const part of item.parts ?? []) {
        if (part.blocks.some((block) => cells[block] !== next[block]) || cells[part.pivot] !== next[part.pivot]) {
            return 'Choose a different spot to keep ' + part.name + ' in place.';
        }
    }
    const { needsFace, needsFin } = computeLooseMounts(item, next);
    if (needsFace || needsFin) {
        return 'Choose a different spot to keep the face and fins attached.';
    }
    for (const marks of [item.sketch.faceInks, item.sketch.faceFinishes]) {
        for (const key of Object.keys(marks ?? {})) {
            const address = Number(key);
            const block = Math.floor(address / 6);
            if (next[block] !== cells[block] || (isExposedFace(address, cells) && !isExposedFace(address, next))) {
                return 'Choose a different spot to keep your face paint and finishes.';
            }
        }
    }
}
