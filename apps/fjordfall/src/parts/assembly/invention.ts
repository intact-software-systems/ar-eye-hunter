import { computeLooseMounts, isExposedFace } from '../../drawing/block-mount.ts';
import {
    AREA,
    computeVolume,
    GRID_SIZE,
    MAX_DEPTH,
    type Volume
} from '../../drawing/extrusion.ts';
import { visibleSurface } from '../../drawing/sculpt/block-stroke.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { createPart, type ObjectPart } from '../part-selection.ts';
import { fitAttachment } from './attachment-fit.ts';
import { attachmentPivot } from './attachment-pivot.ts';
import { joinPaint } from './join-paint.ts';
import type { KitChoice } from './workshop-kit.ts';

export const sides = ['Top', 'Bottom', 'Left', 'Right', 'Front'] as const;
export interface Assembly {
    readonly base: WorldObject;
    readonly donor: WorldObject;
    readonly side: typeof sides[number];
    readonly divisor: 1 | 2 | 4;
    readonly id: string;
    readonly offset?: readonly [number, number];
    readonly pivot?: 'Fixed' | 'Hinge' | 'Centre';
    readonly kit?: KitChoice['kind'];
    readonly orientation?: readonly [number, number, number];
}

export function sampleDrawing(donor: WorldObject, divisor: number) {
    const original = computeVolume(donor.sketch);
    const visible = visibleSurface(original, donor.parts ?? []);
    const { cells, minX, minRow, minZ } = visible === original ? original : computeVolume(visible);
    const samples = new Map<number, number>();
    cells.forEach((ink, source) => {
        if (!ink) {
            return;
        }
        const x = Math.floor((source % GRID_SIZE - minX) / divisor);
        const y = Math.floor((Math.floor(source % AREA / GRID_SIZE) - minRow) / divisor);
        const z = Math.floor((Math.floor(source / AREA) - minZ) / divisor);
        samples.set(x + y * GRID_SIZE + z * AREA, source);
    });
    return { samples, cells };
}

// Each signed axis picks one input coordinate. Reverse around the sampled
// bounds so a turn cannot move the pivot by adding empty padding.
function rotateKit(samples: Map<number, number>, axes: NonNullable<Assembly['orientation']>) {
    const limits = [0, 0, 0];
    for (const key of samples.keys()) {
        limits[0] = Math.max(limits[0], key % GRID_SIZE);
        limits[1] = Math.max(limits[1], Math.floor(key % AREA / GRID_SIZE));
        limits[2] = Math.max(limits[2], Math.floor(key / AREA));
    }
    const turned = new Map<number, number>();
    for (const [block, source] of samples) {
        const point = [block % GRID_SIZE, Math.floor(block % AREA / GRID_SIZE), Math.floor(block / AREA)];
        const [x, y, z] = axes.map((axis) => {
            const index = Math.abs(axis) - 1;
            return axis > 0 ? point[index] : limits[index] - point[index];
        });
        turned.set(x + GRID_SIZE * y + AREA * z, source);
    }
    return turned;
}

function partName(name: string, parts: readonly ObjectPart[] = []) {
    const letters = Array.from(name.trim());
    const names = new Set(parts.map((part) => part.name));
    let candidate = letters.slice(0, 48).join('');
    for (let n = 2; names.has(candidate); n++) {
        const suffix = ' (' + n + ')';
        candidate = letters.slice(0, 48 - suffix.length).join('') + suffix;
    }
    return candidate;
}

function isFrontFull({ cells, maxZ }: Volume) {
    const front = (MAX_DEPTH - 1) * AREA;
    return maxZ === MAX_DEPTH - 1 && cells.every((ink, block) => !ink || cells[front + block % AREA]);
}

export function assemble(request: Assembly): WorldObject | string {
    const { base, donor, divisor, id } = request;
    const volume = computeVolume(base.sketch);
    if (base.parts?.some((part) => part.hidden)) {
        return 'Show hidden parts on this drawing before combining.';
    }
    if (base.parts?.some((part) => part.id === id)) {
        return 'Reopen Combine to create a new part.';
    }
    if (volume.hidden) {
        return 'Restore hidden depth edits before combining.';
    }
    if ((base.parts?.length ?? 0) >= 32) {
        return 'This drawing already has 32 parts.';
    }
    const copy = sampleDrawing(donor, divisor);
    if (!copy.samples.size) {
        return 'Choose a drawing with visible blocks.';
    }
    if (request.kit && request.orientation) {
        copy.samples = rotateKit(copy.samples, request.orientation);
    }
    const start = fitAttachment(volume, copy.samples, request);
    if (start === undefined) {
        if (request.side === 'Front' && isFrontFull(volume)) {
            return 'No room in front. Try less depth or choose another piece.';
        }
        return 'This does not fit here. Move the copy, reset or try a smaller size.';
    }
    const sketch = joinPaint(request, copy, start);
    const cells = computeVolume(sketch).cells;
    const mounts = computeLooseMounts(base, cells);
    if (mounts.needsFace || mounts.needsFin) {
        return 'This would cover a face or fin. Try another side.';
    }
    for (const marks of [base.sketch.faceInks, base.sketch.faceFinishes]) {
        for (const key of Object.keys(marks ?? {})) {
            if (isExposedFace(Number(key), volume.cells) && !isExposedFace(Number(key), cells)) {
                return 'This would cover painted detail. Move the copy or try another side.';
            }
        }
    }
    const blocks = Array.from(copy.samples.keys(), (block) => start + block);
    const part = createPart({ id, name: partName(donor.name, base.parts), blocks, light: donor.light });
    const mounted = attachmentPivot(part, volume, request);
    if (typeof mounted === 'string') {
        return mounted;
    }
    return { ...base, sketch, parts: [...base.parts ?? [], mounted] };
}
